import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters } from "@earendil-works/pi-tui";

import { CONTEXT_HIGH_PERCENT, CONTEXT_WARN_PERCENT } from "../config.ts";
import type { Member, MemberState } from "../lib/types.ts";

export const STATE_LOOK: Record<MemberState, { icon: string; label: string; color: ThemeColor }> = {
  starting: { icon: "◌", label: "starting", color: "muted" },
  working: { icon: "●", label: "working", color: "accent" },
  asking: { icon: "?", label: "asks you", color: "warning" },
  idle: { icon: "○", label: "idle", color: "text" },
  stopped: { icon: "-", label: "stopped", color: "dim" },
  failed: { icon: "x", label: "failed", color: "error" },
};

// What members write can carry escape codes, and the terminal would obey them.
export function toLine(text: string): string {
  return replaceControlCharacters(text.replace(/\s+/g, " ").trim());
}

export function toLines(text: string): string[] {
  return text.replace(/\t/g, "  ").split(/\r?\n/).map(replaceControlCharacters);
}

export function formatAge(since: number): string {
  const seconds = Math.floor((Date.now() - since) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`;
}

export function getContextPercent({ contextTokens, contextWindow }: Member): number | undefined {
  return contextTokens && contextWindow ? Math.round((contextTokens / contextWindow) * 100) : undefined;
}

export function formatContext(member: Member, theme: Theme): string {
  const percent = getContextPercent(member);
  if (percent === undefined) return theme.fg("dim", "ctx -".padEnd(8));
  const isWarn = percent >= CONTEXT_WARN_PERCENT;
  const color = percent >= CONTEXT_HIGH_PERCENT ? "error" : isWarn ? "warning" : "muted";
  return theme.fg(color, `ctx ${percent}%`.padEnd(8));
}
