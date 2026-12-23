import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { EFFORT_LEVELS, MAX_MEMBERS } from "../config.ts";
import { findProvider } from "../lib/providers.ts";
import { createTeam } from "../lib/teams.ts";

// model and effort are required with no default, so the orchestrating model has to decide
// both for each member, from that member's goal.
export function registerTeamCreate(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "team_create",
    label: "Team Create",
    description:
      "Start a team of coding agents, each in its own terminal tab in the current directory. " +
      "Every member gets the task, the roster and how to communicate, and starts to work at once. " +
      "You set each member's model and effort; neither has a default.",
    promptSnippet: "Start a team of coding agents on a task",
    promptGuidelines: [
      "In team_create, choose each member's model and effort from that member's goal, not one setting for the whole team. " +
        "Where the user names a model or an effort, use theirs.",
      "A member keeps the model and effort team_create gave it. To change them, close it with team_stop and start a new one with team_create.",
    ],
    parameters: Type.Object({
      task: Type.String({ minLength: 1, description: "The user's request, complete: members see nothing else of this chat" }),
      members: Type.Array(
        Type.Object({
          name: Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9_-]*$", description: "Unique, one word: the member's address" }),
          role: Type.String({ description: "A short job title, for example Developer. The tab is titled 'Bob the Developer'" }),
          goal: Type.String({ description: "The part of the task this member owns" }),
          model: Type.String({
            minLength: 1,
            description:
              "The model this member runs. For claude: haiku (search, mechanical edits), sonnet (most coding), " +
              "opus (design, review, hard bugs), fable (the hardest work, the costliest), or a full model name. " +
              "For antigravity: a name from `agy models`",
          }),
          effort: StringEnum(EFFORT_LEVELS, {
            description:
              "How long this member reasons: low for lookups and mechanical work, medium or high for normal work, " +
              "xhigh or max only for the hardest problems. Higher is slower and uses more of the account's limit",
          }),
        }),
        { minItems: 1, maxItems: MAX_MEMBERS },
      ),
      provider: Type.Optional(Type.String({ description: "claude (default) or antigravity" })),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const team = await createTeam({ ...params, provider: params.provider ?? "claude", cwd: ctx.cwd }, signal);
      const text = [
        `Started ${team.id} in ${team.cwd}. Every member has the task.`,
        ...team.members.map((m) => `- ${m.name}: ${m.model}, ${m.effort} effort, ${m.windowId}, ${m.blockId}`),
        findProvider(team.provider).nativeMessaging
          ? "Members message each other directly. Check on them with team_status."
          : "Members cannot message each other. Read team_status and relay with team_send.",
      ].join("\n");
      return { content: [{ type: "text", text }], details: { team } };
    },
  });
}
