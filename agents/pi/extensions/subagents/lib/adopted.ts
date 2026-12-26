// A member that the user started in a terminal of its own. Only messages reach it: its
// transcript, its permission dialogs and its end stay with the user.
import { encodeMessage, listClaudeSessions } from "../../peers/lib/claude.ts";
import { post } from "../../peers/lib/inbox.ts";
import type { Peer } from "../../peers/lib/peer.ts";
import { listPiSessions, ownAddress } from "../../peers/lib/registry.ts";
import { ADOPTED_POLL_MS } from "../config.ts";
import type { AdoptedSpec, Emit, Runner } from "./types.ts";

export function listSessions(): Peer[] {
  return [...listPiSessions(), ...listClaudeSessions()];
}

export function attach(spec: AdoptedSpec, leadName: string, emit: Emit): Runner {
  const peer = listSessions().find((p) => p.id === spec.peerId);
  if (!peer) throw new Error(`The session of ${spec.name}, ${spec.peerId}, is closed`);
  let isIdle = true;

  const timer = setInterval(() => {
    const status = listSessions().find((p) => p.id === spec.peerId)?.status;
    if (status === undefined) {
      clearInterval(timer);
      emit({ type: "exit", reason: "its session was closed" });
      return;
    }
    if (isIdle === (status === "idle")) return;
    isIdle = !isIdle;
    // It reports with a message, not with the end of a turn.
    emit(isIdle ? { type: "idle", outcome: "done", text: "" } : { type: "working" });
  }, ADOPTED_POLL_MS);

  return {
    address: Promise.resolve(peer.address),
    send: (text) => post(peer.address, encodeMessage({ from: ownAddress(), fromName: leadName, text })),
    interrupt: () => {
      throw new Error(`${spec.name} can only be interrupted in its own terminal`);
    },
    stop: async () => clearInterval(timer),
  };
}
