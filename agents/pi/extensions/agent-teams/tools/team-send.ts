import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { sendToMember } from "../lib/teams.ts";

export function registerTeamSend(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "team_send",
    label: "Team Send",
    description: "Send a message to one team member. Fails while the member waits for the user to answer a dialog.",
    promptSnippet: "Send a message to a team member",
    parameters: Type.Object({
      member: Type.String({ description: "The member's name" }),
      message: Type.String({ minLength: 1 }),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      await sendToMember(ctx.cwd, params.member, params.message, signal);
      return { content: [{ type: "text", text: `Sent to ${params.member}` }], details: {} };
    },
  });
}
