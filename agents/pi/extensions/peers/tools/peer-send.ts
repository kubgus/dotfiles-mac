import { basename } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters } from "@earendil-works/pi-tui";
import { Type } from "typebox";

import { PREVIEW_CHARS } from "../config.ts";
import { encodeMessage, listClaudeSessions } from "../lib/claude.ts";
import { post } from "../lib/inbox.ts";
import { findPeer } from "../lib/peer.ts";
import { listPiSessions, ownAddress } from "../lib/registry.ts";

function preview(message: string): string {
  const shown = message.slice(0, PREVIEW_CHARS).split("\n").map(replaceControlCharacters).join("\n");
  const hidden = message.length - PREVIEW_CHARS;
  return hidden > 0 ? `${shown}\n... and ${hidden} more characters` : shown;
}

export function registerPeerSend(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "peer_send",
    label: "Peer Send",
    description:
      "Send a message to another pi or Claude Code session on this machine. The user confirms each one. " +
      "It sees only the message, nothing of this chat. An answer arrives later as a message of its own: do not wait or poll for it.",
    promptSnippet: "Send a message to another agent session on this machine",
    // Two calls at once would stack their dialogs.
    executionMode: "sequential",
    parameters: Type.Object({
      to: Type.String({ minLength: 1, description: "An id or a name from peer_list, or the address in a message that arrived" }),
      message: Type.String({ minLength: 1 }),
    }),
    async execute(_toolCallId, { to, message }, signal, _onUpdate, ctx) {
      const peer = findPeer([...listPiSessions(), ...listClaudeSessions()], to);
      if (!ctx.hasUI) {
        throw new Error("A message to another session needs the user's approval, and no one can be asked here");
      }
      const target = replaceControlCharacters(`${peer.name ?? "unnamed"} (${peer.id}, ${peer.cwd})`);
      if (!(await ctx.ui.confirm(`Send this to ${target}?`, preview(message), { signal }))) {
        throw new Error("The user did not allow this message. Do not try again unless asked to");
      }
      const fromName = pi.getSessionName() ?? `pi in ${basename(ctx.cwd)}`;
      await post(peer.address, encodeMessage({ from: ownAddress(), fromName, text: message }));
      return { content: [{ type: "text", text: `Delivered to ${target}` }], details: {} };
    },
  });
}
