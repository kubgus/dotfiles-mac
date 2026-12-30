// The terminal: what the user calls a session there, which is mostly a better name than its folder,
// and new sessions with an agent in them. All of it does nothing in another terminal than Rex.
//
// Trust boundary: a new agent starts in a folder, with a first message of April. Folder, name and
// message go to rex as single arguments, never through a shell, and the user has agreed before:
// see leader.ts.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { getAgentDir } from "@earendil-works/pi-coding-agent";

const run = promisify(execFile);
const TIMEOUT_MS = 3_000;
const MAX_FOLDERS = 25;

interface RexSession {
  session_id: string;
  label: string;
}

async function askRex<T>(...args: string[]): Promise<T> {
  const { stdout } = await run("rex", [...args, "--json"], { timeout: TIMEOUT_MS });
  return JSON.parse(stdout) as T;
}

export async function listTerminals(): Promise<RexSession[]> {
  if (!process.env.REX_BLOCK) return [];
  return (await askRex<{ sessions: RexSession[] }>("ls")).sessions;
}

export async function readOwnName(): Promise<string | undefined> {
  if (!process.env.REX_BLOCK) return undefined;
  try {
    const [{ session_id }, sessions] = await Promise.all([askRex<{ session_id?: string }>("whoami"), listTerminals()]);
    return sessions.find((session) => session.session_id === session_id)?.label;
  } catch {
    // Without a name the folder has to do.
    return undefined;
  }
}

/** Where an agent has worked before, the latest first. */
export function listFolders(root = join(getAgentDir(), "sessions")): string[] {
  if (!existsSync(root)) return [];
  const latest = readdirSync(root).flatMap((name) => {
    const files = readdirSync(join(root, name)).filter((file) => file.endsWith(".jsonl")).sort();
    const last = files.at(-1);
    return last ? [{ path: join(root, name, last), at: statSync(join(root, name, last)).mtimeMs }] : [];
  });
  const folders = latest
    .sort((a, b) => b.at - a.at)
    .map(({ path }) => (JSON.parse(readFileSync(path, "utf8").split("\n", 1)[0]) as { cwd?: string }).cwd ?? "")
    .filter((folder) => folder.startsWith(homedir()) && existsSync(folder));
  return [...new Set(folders)].slice(0, MAX_FOLDERS).map((folder) => folder.replace(homedir(), "~"));
}

export interface Opening {
  folder: string;
  name: string;
  /** The label of a session that gets a new tab. Without it there is a new session. */
  inside?: string;
  message?: string;
}

/** Undefined if it is no folder. */
export function findFolder(folder: string): string | undefined {
  const path = resolve(homedir(), folder.replace(/^~\/?/, ""));
  return existsSync(path) && statSync(path).isDirectory() ? path : undefined;
}

export async function openSession({ folder, name, inside, message }: Opening): Promise<void> {
  const path = findFolder(folder);
  if (!path) throw new Error(`there is no folder ${folder}`);
  const command = ["-c", path, "--json", "--", "pi", ...(message ? [message] : [])];
  if (!inside) {
    await run("rex", ["new", name, ...command], { timeout: TIMEOUT_MS });
    return;
  }
  const session = (await listTerminals()).find(({ label }) => label.toLowerCase() === inside.toLowerCase());
  if (!session) throw new Error(`there is no terminal session ${inside}`);
  await run("rex", ["window", "new", name, "-s", session.session_id, "--focus=false", ...command], { timeout: TIMEOUT_MS });
}
