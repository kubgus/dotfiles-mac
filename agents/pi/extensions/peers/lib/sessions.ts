import { listClaudeSessions } from "./claude.ts";
import { isListening, type Peer } from "./peer.ts";
import { listPiSessions } from "./registry.ts";

/** What the files say. One that was killed can be among them. */
export function listSessions(): Peer[] {
  return [...listPiSessions(), ...listClaudeSessions()];
}

export async function listOpenSessions(): Promise<Peer[]> {
  const peers = listSessions();
  const isOpen = await Promise.all(peers.map(isListening));
  return peers.filter((_peer, i) => isOpen[i]);
}
