import { readFileSync } from "node:fs";

export interface Peer {
  /** Unique on this machine, unlike the name: "pi-<pid>" or "claude-<pid>". */
  id: string;
  name?: string;
  cwd: string;
  status: string;
  /** "uds:" and the path of the session's socket. */
  address: string;
  /** What resumes it. A pi session that is not saved has none. */
  sessionId?: string;
  /** "provider/id", for a pi session. */
  model?: string;
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** What a session says about itself. Undefined if it ended after its file was listed. */
export function readSessionFile<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

export function findPeer(peers: Peer[], to: string): Peer {
  const matches = peers.filter((p) => p.id === to || p.address === to || p.name === to);
  if (matches.length === 1) return matches[0];
  if (matches.length === 0) {
    throw new Error(`No open session is called "${to}". See peer_list`);
  }
  throw new Error(`${matches.length} sessions are called "${to}". Use an id: ${matches.map((p) => p.id).join(", ")}`);
}
