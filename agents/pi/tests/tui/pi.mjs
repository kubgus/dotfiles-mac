// Starts the installed pi in a terminal, with these extensions and these settings, and a model that
// answers from a script. Nothing of the user is read, and no request leaves the machine.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { extensions, load, sleep, until } from "../setup.mjs";

const { encodeMessage } = await load("peers/lib/claude.ts");
const here = dirname(fileURLToPath(import.meta.url));
const ROWS = 45;
const COLUMNS = 100;
// A dialog takes no key right after it opened.
const GUARD_MS = 800;

// The setup of the tests puts a fake pi first.
const PATH = process.env.PATH.split(":").filter((path) => path !== join(here, "../fake")).join(":");
const hasProgram = (name) => spawnSync(name, ["--version"], { env: { ...process.env, PATH }, stdio: "ignore" }).status === 0;
/** For the skip option of a test. */
export const missing = ["pi", "uv"].filter((name) => !hasProgram(name)).map((name) => `${name} is not installed`)[0] ?? false;

export const KEY = { enter: "\r", escape: "\x1b", up: "\x1b[A", down: "\x1b[B" };

// Without the variables of a pi or Rex around this test, and without anything that logs in.
function makeEnv(dir, answers, clockMs) {
  const kept = Object.entries(process.env).filter(([name]) => !/^(REX|PI|CLAUDE)_|_(API_KEY|TOKEN)$/.test(name));
  return {
    ...Object.fromEntries(kept),
    PATH: `${join(dir, "bin")}:${PATH}`,
    PI_CODING_AGENT_DIR: join(dir, "agent"),
    CLAUDE_CONFIG_DIR: join(dir, "claude"),
    PI_OFFLINE: "1",
    PI_SKIP_VERSION_CHECK: "1",
    TERM: "xterm-256color",
    TUI_DIR: dir,
    TUI_ANSWERS: JSON.stringify(answers),
    ...(clockMs ? { PROMPT_QUEUE_CLOCK_MS: String(clockMs) } : {}),
  };
}

function makeHome() {
  // Short, because a socket in it cannot have a long path.
  const dir = realpathSync(mkdtempSync("/tmp/pi-tui-"));
  ["agent", "work", "claude/sessions", "bin"].forEach((name) => mkdirSync(join(dir, name), { recursive: true }));
  symlinkSync(extensions, join(dir, "agent/extensions"));
  symlinkSync(join(here, "../fake/claude"), join(dir, "bin/claude"));
  copyFileSync(join(extensions, "../settings.json"), join(dir, "agent/settings.json"));
  return dir;
}

/** A session of Claude Code called "other", which takes messages until the server closes. */
function openSession(dir) {
  const messagingSocketPath = join(dir, "other.sock");
  const session = { pid: process.pid, sessionId: "00000000-0000-4000-8000-000000000000", cwd: dir, name: "other", status: "idle", messagingSocketPath };
  writeFileSync(join(dir, `claude/sessions/${process.pid}.json`), JSON.stringify(session));
  return createServer((socket) => socket.resume()).listen(messagingSocketPath);
}

const readLines = (path) => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);

function toText({ content }) {
  return typeof content === "string" ? content : content.map((part) => part.text ?? "").join("\n");
}

const readCalls = (dir) =>
  readLines(join(dir, "calls.jsonl")).map((messages) => messages.map((m) => ({ role: m.role, isError: m.isError, text: toText(m) })));

/** Runs pi -p, where nobody can answer. Gives what the model was called with. */
export function runOnce(answers) {
  const dir = makeHome();
  try {
    const args = ["-p", "go", "-e", join(here, "model.ts"), "--model", "faux/faux-1", "--no-session"];
    spawnSync("pi", args, { cwd: join(dir, "work"), env: makeEnv(dir, answers), stdio: ["ignore", "ignore", "inherit"], timeout: 30_000 });
    return readCalls(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * What the test can do with the pi: press keys, read the screen, and see what the model got. Each
 * call of the model has the messages that are new in it.
 */
export async function startPi(answers, { clockMs, args = [], say = "go" } = {}) {
  const dir = makeHome();
  const other = openSession(dir);
  const command = ["pi", "-e", join(here, "model.ts"), "--model", "faux/faux-1", ...args];
  const bridge = spawn("uv", ["run", "--no-project", "python", join(here, "bridge.py"), String(ROWS), String(COLUMNS), ...command], {
    cwd: join(dir, "work"),
    env: makeEnv(dir, answers, clockMs),
    stdio: ["pipe", "pipe", "inherit"],
  });
  let output = "";
  bridge.stdout.setEncoding("latin1").on("data", (chunk) => (output = (output + chunk).slice(-20_000)));
  const closed = new Promise((resolve) => bridge.on("close", resolve));

  const screen = () => (existsSync(join(dir, "screen")) ? readFileSync(join(dir, "screen"), "utf8") : "");
  const calls = () => readCalls(dir);
  let isAlive = true;
  void closed.then(() => (isAlive = false));
  const pi = {
    isAlive: () => isAlive,
    dir,
    screen,
    calls,
    /** Resolves when pi has ended. */
    closed,
    ran: () => readLines(join(dir, "ran.jsonl")),
    type: (keys) => bridge.stdin.write(keys),
    /** Waits until the dialog takes keys. */
    press: async (...keys) => {
      await sleep(GUARD_MS);
      for (const key of keys) {
        bridge.stdin.write(key);
        await sleep(60);
      }
    },
    see: (text, ms = 10_000) =>
      until(() => screen().includes(text), `"${text}" on the screen`, ms).catch((err) => {
        throw new Error(`${err.message}\n${screen() || output}`);
      }),
    call: async (count, ms = 10_000) => {
      await until(() => calls().length >= count, `call ${count} of the model`, ms).catch((err) => {
        throw new Error(`${err.message}\n${screen()}\n${JSON.stringify(calls(), null, 1)}`);
      });
      return calls()[count - 1];
    },
    /** As another session does it. */
    message: async (text) => {
      const socket = readdirSync(join(dir, "agent/peers")).find((name) => name.endsWith(".sock"));
      await new Promise((resolve, reject) => {
        const connection = connect(join(dir, "agent/peers", socket), () => connection.end(encodeMessage({ fromName: "Ana", text })));
        connection.on("close", resolve).on("error", reject);
      });
    },
    stop: async () => {
      bridge.stdin.end();
      await closed;
      other.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  try {
    await until(() => screen() !== "", "the UI of pi", 20_000).catch((err) => {
      throw new Error(`${err.message}\n${output}`);
    });
    if (say) {
      pi.type(say);
      await sleep(100);
      pi.type(KEY.enter);
    }
  } catch (err) {
    await pi.stop();
    throw err;
  }
  return pi;
}
