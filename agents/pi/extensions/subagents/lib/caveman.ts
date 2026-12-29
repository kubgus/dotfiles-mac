// The caveman voice for a member that the user wants it for. Members run without caveman's
// plugin, and pi never had the skill. In the system prompt, because a member that only read
// the file as part of its task went on in normal prose, and compaction keeps the prompt.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// From the real file: ~/.pi/agent/extensions is a link into the repo, and the skill is not under it.
const SKILL = resolve(
  dirname(realpathSync(fileURLToPath(import.meta.url))),
  "../../../../vendor/caveman/skills/ultracave/SKILL.md",
);

/** False without the submodule. */
export const hasCaveman = existsSync(SKILL);

export function cavemanVoice(): string {
  const body = readFileSync(SKILL, "utf8").replace(/^---\n.*?\n---\n/s, "").trim();
  return `The user wants you as a caveman. Write every report and message in this voice, from the first one:\n\n${body}`;
}
