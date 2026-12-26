import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";

import { cleanText, toLine } from "../../peers/lib/text.ts";
import { CONTEXT_HIGH_PERCENT, CONTEXT_WARN_PERCENT } from "../config.ts";
import { getContextPercent } from "../lib/team.ts";
import type { Member, MemberSpec, MemberState } from "../lib/types.ts";

export const STATE_LOOK: Record<MemberState, { icon: string; label: string; color: ThemeColor }> = {
  starting: { icon: "◌", label: "starting", color: "muted" },
  working: { icon: "●", label: "working", color: "accent" },
  asking: { icon: "?", label: "asks you", color: "warning" },
  idle: { icon: "○", label: "idle", color: "text" },
  open: { icon: "◉", label: "with you", color: "text" },
  stopped: { icon: "-", label: "stopped", color: "dim" },
  failed: { icon: "x", label: "failed", color: "error" },
};

export function toLines(text: string): string[] {
  return cleanText(text).replaceAll("\t", "  ").split("\n");
}

export function formatAge(since: number): string {
  const seconds = Math.floor((Date.now() - since) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`;
}

/** "opus-5-5" for "anthropic/claude-opus-5-5": the column is narrow. */
export function formatModel({ model }: MemberSpec): string {
  return toLine(model ?? "-").replace(/^.*\//, "").replace(/^claude-/, "");
}

export function formatContext(member: Member, theme: Theme): string {
  const percent = getContextPercent(member);
  if (percent === undefined) return theme.fg("dim", "ctx -".padEnd(8));
  const isWarn = percent >= CONTEXT_WARN_PERCENT;
  const color = percent >= CONTEXT_HIGH_PERCENT ? "error" : isWarn ? "warning" : "muted";
  return theme.fg(color, `ctx ${percent}%`.padEnd(8));
}
