// The one line under the open prompt: how many wait behind it, that the agent is about to go on,
// or that it already did. Empty most of the time.
import type { ThemeColor } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { toLine } from "../../peers/lib/text.ts";
import type { PromptQueue } from "../lib/queue.ts";

interface Line {
  color: ThemeColor;
  long: string;
  short: string;
}

function describeHead({ head, behind, secondsLeft }: PromptQueue): Line | undefined {
  if (!head || head.prompt.kind === "screen") return undefined;
  const { waitingMember, pass } = head.prompt;
  const count = behind > 0 ? ` · ${behind} more` : "";
  const long = count && `${count} behind this one`;
  if (waitingMember && head.isOverdue) {
    const text = `${toLine(waitingMember)} still waits for this`;
    return { color: "accent", long: text + long, short: text + count };
  }
  if (head.isReturned && pass) {
    // Quoted, because it is the option of that name: another one can allow more.
    const text = `${pass.tool}: "Yes" allows`;
    return { color: "warning", long: `${text} exactly this once more${long}`, short: `${text} this once more` };
  }
  if (head.isReturned) {
    return { color: "accent", long: `The agent went on without this answer${long}`, short: `The agent went on${count}` };
  }
  if (secondsLeft !== undefined && !waitingMember) {
    return {
      color: "warning",
      long: `The agent goes on without an answer in ${secondsLeft} s · any key restarts the 5 min`,
      short: `Agent goes on in ${secondsLeft} s · any key resets`,
    };
  }
  const text = `${behind} more behind this one`;
  return behind > 0 ? { color: "accent", long: text, short: text } : undefined;
}

export function renderLine(
  queue: PromptQueue,
  theme: { fg(color: ThemeColor, text: string): string },
  width: number,
): string[] {
  const line = describeHead(queue);
  if (!line) return [];
  const text = visibleWidth(line.long) <= width ? line.long : line.short;
  return [theme.fg(line.color, truncateToWidth(text, width, "…"))];
}
