import { basename } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { encodeMessage } from "../lib/claude.ts";
import { post } from "../lib/inbox.ts";
import { findPeer } from "../lib/peer.ts";
import { ownAddress } from "../lib/registry.ts";
import { listOpenSessions } from "../lib/sessions.ts";
import { toLine } from "../lib/text.ts";

export function registerPeerSend(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "peer_send",
    label: "Peer Send",
    description:
      "Send a message to another pi or Claude Code session on this machine. " +
      "It sees only the message, nothing of this chat. An answer arrives later as a message of its own: do not wait or poll for it. " +
      "Send only what the other session needs, never just thanks or a confirmation: each message costs it a turn.",
    promptSnippet: "Send a message to another agent session on this machine",
    parameters: Type.Object({
      to: Type.String({ minLength: 1, description: "An id or a name from peer_list, or the address in a message that arrived" }),
      message: Type.String({ minLength: 1 }),
    }),
    async execute(_toolCallId, { to, message }, _signal, _onUpdate, ctx) {
      const peer = findPeer(await listOpenSessions(), to);
      if (!ctx.hasUI) {
        throw new Error("A one-shot session has no inbox, so an answer could not reach it");
      }
      const target = toLine(`${peer.name ?? "unnamed"} (${peer.id}, ${peer.cwd})`);
      const fromName = pi.getSessionName() ?? `pi in ${basename(ctx.cwd)}`;
      await post(peer.address, encodeMessage({ from: ownAddress(), fromName, text: message }));
      return { content: [{ type: "text", text: `Delivered to ${target}` }], details: {} };
    },
  });
}
