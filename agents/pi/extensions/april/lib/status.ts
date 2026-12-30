// The line of April at the bottom of every session.
import type { Theme } from "@earendil-works/pi-coding-agent";

import type { Status } from "./types.ts";

const LOOKS = {
  starting: ["muted", "wakes up"],
  idle: ["muted", ""],
  listening: ["success", "listens"],
  thinking: ["warning", "thinks"],
  speaking: ["accent", "speaks"],
  waiting: ["success", "waits for you"],
} as const;
const MAX_CHARS = 90;

/** What is said now is at the end of the user's words, and at the beginning of hers. */
function cut(text: string, mode: Status["mode"]): string {
  if (text.length <= MAX_CHARS) return text;
  return mode === "speaking" ? `${text.slice(0, MAX_CHARS)}...` : `...${text.slice(-MAX_CHARS)}`;
}

export function renderStatus({ mode, text = "" }: Status, theme: Pick<Theme, "fg">): string {
  const [color, label] = LOOKS[mode];
  // One line, whatever was dictated.
  const words = cut(text.replace(/\s+/g, " ").trim(), mode);
  return [theme.fg(color, `\u25cf April${label ? ` ${label}` : ""}`), ...(words ? [theme.fg(mode === "speaking" ? "muted" : "text", words)] : [])].join("  ");
}
