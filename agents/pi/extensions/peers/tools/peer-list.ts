import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters } from "@earendil-works/pi-tui";
import { Type } from "typebox";

import { listClaudeSessions } from "../lib/claude.ts";
import { listPiSessions } from "../lib/registry.ts";

export function registerPeerList(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "peer_list",
    label: "Peer List",
    description: "List the other pi and Claude Code sessions that are open on this machine: id, name, status and directory.",
    promptSnippet: "List the other agent sessions open on this machine",
    parameters: Type.Object({}),
    async execute() {
      const peers = [...listPiSessions(), ...listClaudeSessions()];
      const rows = peers.map((p) => replaceControlCharacters(`${p.id} - ${p.name ?? "(no name)"} - ${p.status} - ${p.cwd}`));
      return { content: [{ type: "text", text: rows.join("\n") || "No other session is open" }], details: { peers } };
    },
  });
}
