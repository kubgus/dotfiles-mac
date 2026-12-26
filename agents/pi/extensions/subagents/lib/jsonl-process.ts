import { spawn } from "node:child_process";

import { STOP_GRACE_MS } from "../config.ts";

const STDERR_TAIL_CHARS = 1_000;
const LAST_OUTPUT_MS = 200;

export interface JsonlProcess {
  pid: number | undefined;
  write(record: unknown): void;
  stop(): Promise<void>;
}

export interface JsonlHandlers {
  onRecord(record: unknown): void;
  onExit(reason: string): void;
}

// pi warns about each new session, which would read like the reason of its end.
function findErrors(stderr: string): string {
  return stderr.split("\n").filter((line) => line.trim() && !line.startsWith("Warning:")).join("\n");
}

// A hook or a library can print something else in between. That must not end the lead.
function tryParse(line: string): object | undefined {
  try {
    const record: unknown = JSON.parse(line);
    return typeof record === "object" && record !== null ? record : undefined;
  } catch {
    return undefined;
  }
}

// A child that talks in lines of JSON. When pi dies, its stdin closes and it ends too.
export function startJsonl(command: string, args: string[], cwd: string, handlers: JsonlHandlers): JsonlProcess {
  const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "";
  let stderr = "";

  function keepForExit(text: string): void {
    stderr = (stderr + text).slice(-STDERR_TAIL_CHARS);
  }

  function readLine(line: string): void {
    const record = tryParse(line);
    if (record) {
      handlers.onRecord(record);
    } else {
      keepForExit(`${line}\n`);
    }
  }

  // Not readline: it also splits on U+2028, which is valid inside a JSON string.
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop() ?? "";
    lines.filter(Boolean).forEach(readLine);
  });
  child.stderr.setEncoding("utf8").on("data", keepForExit);
  // A write to a child that just ended. Its exit says why.
  child.stdin.on("error", () => {});

  const ended = new Promise<void>((resolve) => {
    let hasEnded = false;
    const end = (reason: string) => {
      // A process that cannot start sends an error, and then a close as well.
      if (hasEnded) return;
      hasEnded = true;
      handlers.onExit(reason);
      resolve();
    };
    const describe = (code: number | null, signal: string | null) =>
      [`${command} ended with ${signal ?? `code ${code}`}`, findErrors(stderr)].filter(Boolean).join(": ");
    child.once("error", (err) => end(err.message));
    // "close" comes once the last output is read. But it also waits for whoever inherited the
    // output, such as a server the member started, so not for long.
    child.once("close", (code, signal) => end(describe(code, signal)));
    child.once("exit", (code, signal) => setTimeout(() => end(describe(code, signal)), LAST_OUTPUT_MS));
  });

  return {
    pid: child.pid,
    write: (record) => child.stdin.write(`${JSON.stringify(record)}\n`),
    stop: async () => {
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE_MS);
      await ended;
      clearTimeout(timer);
    },
  };
}
