import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { EFFORT_LEVELS, LOCAL_PROVIDERS } from "../config.ts";
import type { Team } from "../lib/team.ts";
import type { Access, ProviderId } from "../lib/types.ts";
import { createWorktree, removeWorktree } from "../lib/worktree.ts";

// From the real file: ~/.pi/agent/extensions is a link into the repo, and the skill is not under it.
const CAVEMAN_SKILL = resolve(
  dirname(realpathSync(fileURLToPath(import.meta.url))),
  "../../../../vendor/caveman/skills/ultracave/SKILL.md",
);
// An instruction and not a parameter: the lead needs it only when the user asks. Members run
// without caveman's plugin, so the file is all they get of it.
const CAVEMAN_GUIDELINES = existsSync(CAVEMAN_SKILL)
  ? [`If the user asks for a caveman member, put in its instructions: read ${CAVEMAN_SKILL} and follow it in your reports.`]
  : [];

// Not StringEnum: inside an object its type is lost. Same schema.
function oneOf<T extends string>(values: readonly T[], description: string) {
  return Type.Unsafe<T>({ type: "string", enum: values, description });
}

function requireModel(provider: ProviderId, model: string, ctx: ExtensionContext): void {
  if (provider !== "pi") return;
  const usable = ctx.modelRegistry.getAvailable().filter((m) => !LOCAL_PROVIDERS.includes(m.provider));
  const ids = usable.map((m) => `${m.provider}/${m.id}`);
  if (!ids.includes(model)) {
    throw new Error(`A pi member cannot run ${model}. Local models are not for members. Usable: ${ids.join(", ")}`);
  }
}

export function registerCreate(pi: ExtensionAPI, getTeam: () => Team): void {
  pi.registerTool({
    name: "subagent_create",
    label: "Subagent Create",
    description:
      "Start a subagent: another agent with its own context, which joins your team and works in the background. It sees " +
      "nothing of this chat. It gets the contacts of the whole team, and the others hear that it joined. Returns as soon " +
      "as it works. Its report arrives later as a message of its own: do not wait or poll for it.",
    promptSnippet: "Start a subagent that works in the background as a member of your team",
    promptGuidelines: [
      "Treat subagents as a team that stays. When a new task builds on what a member already knows, use subagent_send, also " +
        "for a stopped one: it comes back with its memory. Create a new one when the task is unrelated, or when that member's " +
        "context is over 70% full; then ask it for a handoff first and put that in the new one's instructions.",
      "The user answers what a member asks permission for. You do not see that, so do not doubt a report that mentions it.",
      "In subagent_create, choose the model and the effort from that member's task. Where the user names one, use theirs.",
      ...CAVEMAN_GUIDELINES,
    ],
    parameters: Type.Object({
      name: Type.String({ pattern: "^[A-Za-z][A-Za-z0-9_-]*$", description: "A human first name, unique in the team" }),
      role: Type.String({ minLength: 1, description: "A short job title, for example Reviewer" }),
      goal: Type.String({ minLength: 1, description: "One line that tells the teammates what this member is responsible for" }),
      instructions: Type.String({
        minLength: 1,
        description: "The task, complete: what the user wants, the paths, the decisions so far, what to leave alone",
      }),
      deliverable: Type.String({ minLength: 1, description: "What to report back, and what counts as done" }),
      provider: oneOf<ProviderId>(
        ["claude", "pi"],
        "claude (Claude Code) for a member that edits files or runs commands. pi for one that only reads: searching " +
          "code, reading docs, research on the web. pi with write access only if the user asks for it, because it runs " +
          "every command unchecked",
      ),
      model: Type.String({
        minLength: 1,
        description:
          "For claude: haiku (search, mechanical edits), sonnet (most coding), opus (design, review, hard bugs), fable (the " +
          "hardest work, the costliest), or a full model name. For pi: provider/id, for example anthropic/claude-haiku-5-5",
      }),
      effort: oneOf(
        EFFORT_LEVELS,
        "How long it reasons: low for lookups and mechanical work, medium or high for normal work, xhigh or max only for " +
          "the hardest problems",
      ),
      access: oneOf<Access>(
        ["read", "write"],
        "read takes the edit tools away, and from pi bash too. write for a member that has to change something",
      ),
      cwd: Type.Optional(
        Type.String({ description: "Its directory, if not yours" }),
      ),
      worktree: Type.Optional(
        Type.Boolean({
          description:
            "Give it a git worktree and a branch of its own, made from HEAD. For a member that edits a repository while " +
            "you or another member may edit it too. You merge the branch, then dismiss the member, which removes both",
        }),
      ),
    }),
    async execute(_toolCallId, { instructions, deliverable, cwd, worktree, ...params }, _signal, _onUpdate, ctx) {
      requireModel(params.provider, params.model, ctx);
      const directory = resolve(ctx.cwd, (cwd ?? ".").replace(/^~(?=\/|$)/, homedir()));
      const copy = worktree ? await createWorktree(directory, params.name) : undefined;
      const task = `${instructions}\n\nReport back: ${deliverable}`;
      const spec = {
        ...params,
        cwd: copy?.cwd ?? directory,
        worktree: copy?.worktree,
        sessionId: randomUUID(),
        pending: task,
      };
      try {
        await getTeam().add(spec, task);
      } catch (err) {
        if (copy) await removeWorktree(copy.worktree);
        throw err;
      }
      const text = [
        `${params.name} joined the team and works on it`,
        ...(copy ? [`Its worktree is ${copy.worktree.path}, on the branch ${copy.worktree.branch}`] : []),
        ...(copy?.uncommitted ? [`${copy.uncommitted} files with uncommitted changes in your directory are not in it as they are now`] : []),
      ].join(". ");
      return { content: [{ type: "text", text }], details: {} };
    },
  });
}
