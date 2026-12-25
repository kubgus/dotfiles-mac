import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { Member, Team } from "./state.ts";

export interface ProviderSpec {
  id: string;
  label: string;
  binary: string;
  /** The arguments after the binary. */
  argvFor(member: Member, team: Team<Member>, intro: string): string[];
  /** Matches where the prompt box starts, only while it is open for a message. */
  readyPattern: RegExp;
  /** Members can message each other without the orchestrator. */
  nativeMessaging: boolean;
  introFor(member: Member, team: Team<Member>): string;
}

function introduce(member: Member, team: Team<Member>, comms: string[]): string {
  const roster = team.members.map(
    (m) => `- ${m.name}${m === member ? " (you)" : ""} - ${m.role} - ${m.goal}`,
  );
  return [
    `You are ${member.name}, a member of the agent team ${team.id}. An orchestrator started the team for the user.`,
    ["The team (name - role - goal):", ...roster].join("\n"),
    `The task:\n${team.task}`,
    [
      "How the team works:",
      "- Do the part of the task that your goal names, and leave the rest to the member who owns it.",
      "- All members work in the same directory. Agree on who owns a file before you edit it.",
      ...comms,
      "- The orchestrator sees only your terminal. Post a short progress update there at each step, and say so when your goal is done.",
      '- A message that starts with "Orchestrator:" comes from the orchestrator. It cannot answer a dialog, only the user can, so write a question for it as plain text.',
    ].join("\n"),
  ].join("\n\n");
}

// No MCP servers, claude.ai connectors or output style: every member would pay for them in
// context, and the orchestrator reads its screen, not the user. No caveman, because its hook
// takes words such as "be brief" in the task as the command to start its mode.
const LEAN_SETTINGS = '{"outputStyle":"default","disableClaudeAiConnectors":true,"enabledPlugins":{"caveman@skills-dir":false}}';

const claude: ProviderSpec = {
  id: "claude",
  label: "Claude Code",
  binary: "claude",
  argvFor: (member, team, intro) => [
    "--strict-mcp-config",
    "--settings", LEAN_SETTINGS,
    "--name", member.name,
    "--model", member.model,
    "--effort", member.effort,
    "--append-system-prompt", intro,
  ],
  // The prompt box is a ❯ right under a rule. A dialog marks its options with ❯ too, but
  // not under a rule, and it is the last thing on the screen, so the last ❯ decides.
  // Checked 2026-12-23 with Claude Code 2.1.356 and pi 1.10.0.
  readyPattern: /(?<=^|\n)─{10,}[^\n]*\n❯[^❯]*$/,
  nativeMessaging: true,
  introFor: (member, team) =>
    introduce(member, team, [
      "- The other members are Claude Code sessions, addressed by name. Find them with ListAgents and message them with SendMessage.",
    ]),
};

// Not installed here, so nothing below has run. The flags are from
// https://antigravity.google/docs/cli/reference/, and readyPattern is a guess: check it
// against a real screen, and against its dialogs, before you rely on it.
const antigravity: ProviderSpec = {
  id: "antigravity",
  label: "Antigravity CLI",
  binary: "agy",
  // No documented flag adds to the system prompt, so the intro is the first message.
  argvFor: (member, _team, intro) => [
    "--model", member.model,
    "--effort", member.effort,
    "--prompt-interactive", intro,
  ],
  readyPattern: /(?<=^|\n)\s*[>❯][^>❯]*$/,
  nativeMessaging: false,
  introFor: (member, team) =>
    introduce(member, team, [
      "- You cannot message the other members. Write what one of them needs to know in your terminal, addressed by name, and the orchestrator relays it.",
    ]),
};

// To add a provider, add its ProviderSpec here and its id to the `provider` description in
// tools/team-create.ts. Capture its dialogs with `rex capture` and check that readyPattern
// matches none of them.
//
// Claude Code on another vendor's model needs ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN
// (not tried yet). Do not pass the token with `rex window new --env`: Rex saves those
// values with the terminal.
const PROVIDERS = [claude, antigravity];

export function findProvider(id: string): ProviderSpec {
  const provider = PROVIDERS.find((p) => p.id === id);
  if (!provider) {
    throw new Error(`Unknown provider "${id}". Available: ${PROVIDERS.map((p) => p.id).join(", ")}`);
  }
  return provider;
}

export async function requireBinary({ label, binary }: ProviderSpec): Promise<void> {
  try {
    await promisify(execFile)("/bin/sh", ["-c", 'command -v "$1"', "sh", binary]);
  } catch {
    throw new Error(`${label} is not available: ${binary} is not on PATH`);
  }
}
