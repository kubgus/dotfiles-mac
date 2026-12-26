// A member that runs in a terminal of the user, because it was adopted or because the user
// resumed it there. Only messages reach it: its transcript, its permission dialogs and its
// end stay with the user. Once that terminal is closed, it can go on in the background.
import { encodeMessage } from "../../peers/lib/claude.ts";
import { post } from "../../peers/lib/inbox.ts";
import { isAlive, type Peer } from "../../peers/lib/peer.ts";
import { ownAddress } from "../../peers/lib/registry.ts";
import { listOpenSessions, listSessions } from "../../peers/lib/sessions.ts";
import { ATTACHED_POLL_MS } from "../config.ts";
import type { Emit, MemberSpec, Runner } from "./types.ts";

export async function findOpen(sessionId: string): Promise<Peer | undefined> {
  return (await listOpenSessions()).find((peer) => peer.sessionId === sessionId);
}

/** The same process goes on with another session after /clear, /new or /resume. */
export function follow(spec: MemberSpec, { sessionId, model, cwd }: Peer): boolean {
  const next = { sessionId: sessionId ?? spec.sessionId, model: model ?? spec.model };
  if (next.sessionId === spec.sessionId && next.model === spec.model) return false;
  Object.assign(spec, next, { cwd });
  return true;
}

export function attach(spec: MemberSpec, peer: Peer, leadName: string, emit: Emit): Runner {
  const pid = Number(peer.id.split("-")[1]);
  let isIdle = true;

  const timer = setInterval(() => {
    const now = listSessions().find((p) => p.id === peer.id);
    if (!now) {
      // It can be writing its file right now.
      if (isAlive(pid)) return;
      clearInterval(timer);
      emit({ type: "exit", reason: "its terminal was closed" });
      return;
    }
    if (follow(spec, now)) emit({ type: "session_changed" });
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
