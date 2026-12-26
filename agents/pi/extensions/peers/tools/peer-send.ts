import { basename } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters } from "@earendil-works/pi-tui";
import { Type } from "typebox";

import { MAX_UNATTENDED_SENDS } from "../config.ts";
import { encodeMessage, listClaudeSessions } from "../lib/claude.ts";
import { post } from "../lib/inbox.ts";
import { findPeer } from "../lib/peer.ts";
import { listPiSessions, ownAddress } from "../lib/registry.ts";

export function registerPeerSend(pi: ExtensionAPI): void {
  let unattendedSends = 0;
  pi.on("input", (event) => {
    if (event.source !== "extension") unattendedSends = 0;
  });

  pi.registerTool({
    name: "peer_send",
    label: "Peer Send",
    description:
      "Send a message to another pi or Claude Code session on this machine. " +
      "It sees only the message, nothing of this chat. An answer arrives later as a message of its own: do not wait or poll for it.",
    promptSnippet: "Send a message to another agent session on this machine",
    parameters: Type.Object({
      to: Type.String({ minLength: 1, description: "An id or a name from peer_list, or the address in a message that arrived" }),
      message: Type.String({ minLength: 1 }),
    }),
    async execute(_toolCallId, { to, message }, _signal, _onUpdate, ctx) {
      const peer = findPeer([...listPiSessions(), ...listClaudeSessions()], to);
      if (!ctx.hasUI) {
        throw new Error("A one-shot session has no inbox, so an answer could not reach it");
      }
      if (unattendedSends >= MAX_UNATTENDED_SENDS) {
        throw new Error(`${unattendedSends} messages were sent since the user last wrote. Stop, and tell the user where things stand`);
      }
      const target = replaceControlCharacters(`${peer.name ?? "unnamed"} (${peer.id}, ${peer.cwd})`);
      const fromName = pi.getSessionName() ?? `pi in ${basename(ctx.cwd)}`;
      unattendedSends += 1;
      await post(peer.address, encodeMessage({ from: ownAddress(), fromName, text: message }));
      return { content: [{ type: "text", text: `Delivered to ${target}` }], details: {} };
    },
  });
}
