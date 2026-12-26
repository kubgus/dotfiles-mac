import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { findPeer } from "../../peers/lib/peer.ts";
import { listSessions } from "../lib/attached.ts";
import type { Team } from "../lib/team.ts";
import { toLine } from "../ui/format.ts";

export function registerAdopt(pi: ExtensionAPI, getTeam: () => Team): void {
  pi.registerTool({
    name: "subagent_adopt",
    label: "Subagent Adopt",
    description:
      "Pull a session that the user started into your team, for what it already knows. The user confirms it. It stays in its " +
      "own terminal, and answers with messages instead of reports. Once the user has closed that, subagent_send brings it " +
      "back in the background.",
    promptSnippet: "Pull an open session of the user into your team",
    // Two calls at once would stack their dialogs.
    executionMode: "sequential",
    parameters: Type.Object({
      session: Type.String({ minLength: 1, description: "An id or a name from peer_list" }),
      name: Type.String({ pattern: "^[A-Za-z][A-Za-z0-9_-]*$", description: "A human first name, unique in the team" }),
      role: Type.String({ minLength: 1, description: "A short job title" }),
      goal: Type.String({ minLength: 1, description: "One line that tells the teammates what this member is responsible for" }),
      message: Type.String({ minLength: 1, description: "What you need from it" }),
    }),
    async execute(_toolCallId, { session, message, ...params }, signal, _onUpdate, ctx) {
      const { id, name, cwd, sessionId, model } = findPeer(listSessions(), session);
      if (!sessionId) throw new Error(`${id} is not saved, so it has no session to adopt`);
      const target = toLine(`${name ?? "unnamed"} (${id}, ${cwd})`);
      if (!(await ctx.ui.confirm(`Pull ${target} into the team as ${params.name}?`, toLine(message), { signal }))) {
        throw new Error("The user did not allow it. Do not try again unless asked to");
      }
      const provider = id.startsWith("pi-") ? "pi" : "claude";
      await getTeam().add({ ...params, cwd, provider, model, access: "write", sessionId }, message);
      return { content: [{ type: "text", text: `${params.name} joined the team. Its answer arrives as a message` }], details: {} };
    },
  });
}
