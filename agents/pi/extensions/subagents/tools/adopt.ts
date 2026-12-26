import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { findPeer } from "../../peers/lib/peer.ts";
import { listOpenSessions } from "../../peers/lib/sessions.ts";
import { toDenial } from "../../shared/question-dialog.ts";
import type { Team } from "../lib/team.ts";
import type { Dialogs } from "../ui/dialogs.ts";

const YES = "Yes";
const NO = "No";

export function registerAdopt(pi: ExtensionAPI, getCurrent: () => { team: Team; dialogs: Dialogs }): void {
  pi.registerTool({
    name: "subagent_adopt",
    label: "Subagent Adopt",
    description:
      "Pull a session that the user started into your team, for what it already knows. The user confirms it. It stays in its " +
      "own terminal, and answers with messages instead of reports. Once the user has closed that, subagent_send brings it " +
      "back in the background.",
    promptSnippet: "Pull an open session of the user into your team",
    parameters: Type.Object({
      session: Type.String({ minLength: 1, description: "An id or a name from peer_list" }),
      name: Type.String({ pattern: "^[A-Za-z][A-Za-z0-9_-]*$", description: "A human first name, unique in the team" }),
      role: Type.String({ minLength: 1, description: "A short job title" }),
      goal: Type.String({ minLength: 1, description: "One line that tells the teammates what this member is responsible for" }),
      message: Type.String({ minLength: 1, description: "What you need from it" }),
    }),
    async execute(_toolCallId, { session, message, ...params }, signal) {
      const { team, dialogs } = getCurrent();
      const { id, name, cwd, sessionId, model } = findPeer(await listOpenSessions(), session);
      if (!sessionId) throw new Error(`${id} is not saved, so it has no session to adopt`);
      team.requireNew({ name: params.name, sessionId });
      const question = {
        title: `Pull a session into the team as ${params.name}?`,
        detail: `session: ${name ?? "unnamed"}\nid: ${id}\ndirectory: ${cwd}\n\nIt gets this message:\n${message}`,
        options: [YES, NO],
        safeOption: NO,
        tool: "subagent_adopt",
      };
      const choice = await dialogs.ask(question, signal);
      if (choice?.option !== YES) {
        throw toDenial(question);
      }
      const provider = id.startsWith("pi-") ? "pi" : "claude";
      await team.add({ ...params, cwd, provider, model, access: "write", sessionId }, message);
      const how = team.find(params.name).isAttached
        ? "Its answer arrives as a message"
        : "Its terminal was closed meanwhile, so it works in the background and reports";
      return { content: [{ type: "text", text: `${params.name} joined the team. ${how}` }], details: {} };
    },
  });
}
