// A member that runs in a terminal of the user, because it was adopted or because the user
// resumed it there. Only messages reach it: its transcript, its permission dialogs and its
// end stay with the user. Once that terminal is closed, it can go on in the background.
import { encodeMessage, listClaudeSessions } from "../../peers/lib/claude.ts";
import { post } from "../../peers/lib/inbox.ts";
import type { Peer } from "../../peers/lib/peer.ts";
import { listPiSessions, ownAddress } from "../../peers/lib/registry.ts";
import { ATTACHED_POLL_MS } from "../config.ts";
import type { Emit, MemberSpec, Runner } from "./types.ts";

export function listSessions(): Peer[] {
  return [...listPiSessions(), ...listClaudeSessions()];
}

/** For a poll: undefined if a session writes its file right now, and the next round will do. */
export function tryList(list: () => Peer[]): Peer[] | undefined {
  try {
    return list();
  } catch (err) {
    if (err instanceof SyntaxError) return undefined;
    throw err;
  }
}

export function findOpen(sessionId: string): Peer | undefined {
  return listSessions().find((peer) => peer.sessionId === sessionId);
}

export function attach(spec: MemberSpec, peer: Peer, leadName: string, emit: Emit): Runner {
  let isIdle = true;

  const timer = setInterval(() => {
    const sessions = tryList(listSessions);
    if (!sessions) return;
    const now = sessions.find((p) => p.id === peer.id);
    if (!now) {
      clearInterval(timer);
      emit({ type: "exit", reason: "its terminal was closed" });
      return;
    }
    // The same process goes on with another session after /clear, /new or /resume.
    const { sessionId = spec.sessionId, model = spec.model, cwd } = now;
    if (sessionId !== spec.sessionId || model !== spec.model) {
      Object.assign(spec, { sessionId, model, cwd });
      emit({ type: "session_changed" });
    }
    if (isIdle === (now.status === "idle")) return;
    isIdle = !isIdle;
    // It reports with a message, not with the end of a turn.
    emit(isIdle ? { type: "idle", outcome: "done", text: "" } : { type: "working" });
  }, ATTACHED_POLL_MS);

  return {
    address: Promise.resolve(peer.address),
    send: async (text) => {
      await post(peer.address, encodeMessage({ from: ownAddress(), fromName: leadName, text }));
      // A short turn can start and end between two polls.
      isIdle = false;
    },
    stop: async () => clearInterval(timer),
  };
}
