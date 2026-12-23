import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { stopMembers } from "../lib/teams.ts";

export function registerTeamStop(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "team_stop",
    label: "Team Stop",
    description: "Close the tab of one team member, or of every member when no name is given. Work in progress stops.",
    promptSnippet: "Close team members",
    parameters: Type.Object({
      member: Type.Optional(Type.String({ description: "The member's name; leave it out to close all" })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const names = await stopMembers(ctx.cwd, params.member);
      const text = names.length > 0 ? `Closed ${names.join(", ")}` : `No team was started in ${ctx.cwd}`;
      return { content: [{ type: "text", text }], details: {} };
    },
  });
}
