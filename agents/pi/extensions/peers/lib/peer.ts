import { readFileSync } from "node:fs";
import { connect } from "node:net";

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

/** A process can have the pid of a session that was killed, so only the socket tells for sure. */
export function isListening({ address }: Peer): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(address.replace(/^uds:/, ""));
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

/** What a session says about itself. Undefined if it just ended, or writes its file right now. */
export function readSessionFile<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (err) {
    if (err instanceof SyntaxError || (err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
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
