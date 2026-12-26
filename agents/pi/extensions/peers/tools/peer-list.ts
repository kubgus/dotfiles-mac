import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { listOpenSessions } from "../lib/sessions.ts";
import { toLine } from "../lib/text.ts";

export function registerPeerList(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "peer_list",
    label: "Peer List",
    description: "List the other pi and Claude Code sessions that are open on this machine: id, name, status and directory.",
    promptSnippet: "List the other agent sessions open on this machine",
    parameters: Type.Object({}),
    async execute() {
      const peers = await listOpenSessions();
      const rows = peers.map((p) => toLine(`${p.id} - ${p.name ?? "(no name)"} - ${p.status} - ${p.cwd}`));
      return { content: [{ type: "text", text: rows.join("\n") || "No other session is open" }], details: { peers } };
    },
  });
}
