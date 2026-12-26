import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, type TUI } from "@earendil-works/pi-tui";

import { toLine } from "../../peers/lib/text.ts";
import { PANEL_TICK_MS } from "../config.ts";
import type { Team } from "../lib/team.ts";
import type { Member } from "../lib/types.ts";
import type { Dialogs } from "./dialogs.ts";
import { formatAge, formatContext, formatModel, STATE_LOOK } from "./format.ts";

const NAME_WIDTH = 10;
const ROLE_WIDTH = 14;
const MODEL_WIDTH = 12;
const EFFORT_WIDTH = 6;
const STATE_WIDTH = 8;
const CONTEXT_WIDTH = 8;
const AGE_WIDTH = 4;
const GAP = "  ";
// Under these widths a column goes, so that the activity keeps some room.
const MIN_WIDTH_FOR_MODEL = 100;
const MIN_WIDTH_FOR_AGE = 80;
const MIN_WIDTH_FOR_ROLE = 64;

function renderRow(member: Member, theme: Theme, width: number): string {
  const { icon, label, color } = STATE_LOOK[member.state];
  const hasRole = width >= MIN_WIDTH_FOR_ROLE;
  const hasModel = width >= MIN_WIDTH_FOR_MODEL;
  const hasAge = width >= MIN_WIDTH_FOR_AGE;
  const fixed = [
    2 + NAME_WIDTH,
    ...(hasRole ? [ROLE_WIDTH] : []),
    ...(hasModel ? [MODEL_WIDTH, EFFORT_WIDTH] : []),
    STATE_WIDTH,
    CONTEXT_WIDTH,
    ...(hasAge ? [AGE_WIDTH] : []),
  ];
  const activityWidth = Math.max(0, width - fixed.reduce((sum, w) => sum + w, 0) - GAP.length * fixed.length);
  const cells = [
    theme.fg(color, `${icon} `) + truncateToWidth(toLine(member.spec.name), NAME_WIDTH, "…", true),
    ...(hasRole ? [theme.fg("muted", truncateToWidth(toLine(member.spec.role), ROLE_WIDTH, "…", true))] : []),
    ...(hasModel
      ? [
          theme.fg("muted", truncateToWidth(formatModel(member.spec), MODEL_WIDTH, "…", true)),
          theme.fg("muted", (member.spec.effort ?? "-").padEnd(EFFORT_WIDTH)),
        ]
      : []),
    theme.fg(color, label.padEnd(STATE_WIDTH)),
    truncateToWidth(toLine(member.activity), activityWidth, "…", true),
    formatContext(member, theme),
    ...(hasAge ? [theme.fg("dim", formatAge(member.since).padStart(AGE_WIDTH))] : []),
  ];
  return truncateToWidth(cells.join(GAP), width);
}

export function renderPanel(team: Team, theme: Theme, width: number): string[] {
  const { members, messageCount } = team;
  if (members.length === 0) return [];
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  const title = `Team · ${count(members.length, "member")} · ${count(messageCount, "message")} · /team opens one`;
  return [truncateToWidth(theme.fg("dim", title), width), ...members.map((member) => renderRow(member, theme, width))];
}

export function showPanel(ctx: ExtensionContext, team: Team, dialogs: Dialogs, onScreen: (tui: TUI) => void): void {
  ctx.ui.setWidget(
    "subagents",
    (tui, theme) => {
      onScreen(tui);
      const timer = setInterval(() => {
        if (team.members.length > 0) tui.requestRender();
      }, PANEL_TICK_MS);
      return {
        // Only the title while a question is open, which needs the room.
        render: (width) => renderPanel(team, theme, width).slice(0, dialogs.isOpen ? 1 : undefined),
        invalidate() {},
        dispose: () => clearInterval(timer),
      };
    },
    { placement: "belowEditor" },
  );
}
