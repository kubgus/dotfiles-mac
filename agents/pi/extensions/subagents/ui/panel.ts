// The team panel under the prompt: a title, then one line per member. With every icon on:
//
// <s> <name>  <role>  <h>✎∩⌂ <model>  <effort>  <state> ⇱⇠⋯  ⎇ <activity>  ctx <N>%  <age>
//
//   <s>  state  ◌ starting  ● working  ? asks you  ○ idle  ◉ with you (/team)
//               - stopped   x failed
//   <h>  harness  π pi  ✻ Claude Code
//   ✎    may write; without it, the member only reads
//   ∩    talks like a caveman
//   ⌂    works outside the directory of the lead
//   ⇱    runs in a terminal of the user, and pi only writes to it
//   ⇠    owes the lead a report
//   ⋯    has team news that did not go out yet
//   ⎇    has a git worktree of its own
//
// <age> is the time in the current state. A narrow terminal drops <role>, <model> with
// <effort>, and <age>, but never an icon. An icon that is off leaves its cell blank.
import { relative, sep } from "node:path";

import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, type TUI } from "@earendil-works/pi-tui";

import { toLine } from "../../peers/lib/text.ts";
import { PANEL_TICK_MS } from "../config.ts";
import type { Team } from "../lib/team.ts";
import type { Member, MemberSpec } from "../lib/types.ts";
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
const MIN_WIDTH_FOR_MODEL = 110;
const MIN_WIDTH_FOR_AGE = 90;
const MIN_WIDTH_FOR_ROLE = 74;
// Each icon keeps its cell when it is off, so that the columns stay aligned.
const SETUP_WIDTH = 4;
const NEWS_WIDTH = 3;
const WORKTREE_WIDTH = 1;

const flag = (isOn: unknown, glyph: string) => (isOn ? glyph : " ");

function isInside(dir: string, parent: string): boolean {
  return relative(parent, dir).split(sep)[0] !== "..";
}

// A worktree is elsewhere by design, so what counts is the repository it was made from. The
// lead can be in a directory under its top, which is no other place either.
function isOutside({ cwd, worktree }: MemberSpec, leadCwd: string): boolean {
  if (!worktree) return !isInside(cwd, leadCwd);
  return !isInside(worktree.repo, leadCwd) && !isInside(leadCwd, worktree.repo);
}

// Harness, write access, caveman, outside the directory of the lead.
function formatSetup({ spec }: Member, leadCwd: string): string {
  return (
    (spec.provider === "pi" ? "π" : "✻") +
    flag(spec.access === "write", "✎") +
    flag(spec.caveman, "∩") +
    flag(isOutside(spec, leadCwd), "⌂")
  );
}

// In a terminal of the user, owes a report, has team news that did not go out yet.
function formatNews({ spec, isAttached, notices }: Member): string {
  return flag(isAttached, "⇱") + flag(spec.owesReport, "⇠") + flag(notices.length > 0, "⋯");
}

function renderRow(member: Member, theme: Theme, width: number, leadCwd: string): string {
  const { icon, label, color } = STATE_LOOK[member.state];
  const hasRole = width >= MIN_WIDTH_FOR_ROLE;
  const hasModel = width >= MIN_WIDTH_FOR_MODEL;
  const hasAge = width >= MIN_WIDTH_FOR_AGE;
  const fixed = [
    2 + NAME_WIDTH,
    ...(hasRole ? [ROLE_WIDTH] : []),
    ...(hasModel ? [SETUP_WIDTH + 1 + MODEL_WIDTH, EFFORT_WIDTH] : [SETUP_WIDTH]),
    STATE_WIDTH + 1 + NEWS_WIDTH,
    CONTEXT_WIDTH,
    ...(hasAge ? [AGE_WIDTH] : []),
  ];
  // The activity follows the worktree icon and a space.
  const taken = fixed.reduce((sum, w) => sum + w, 0) + GAP.length * fixed.length + WORKTREE_WIDTH + 1;
  const activityWidth = Math.max(0, width - taken);
  const setup = theme.fg("muted", formatSetup(member, leadCwd));
  const cells = [
    theme.fg(color, `${icon} `) + truncateToWidth(toLine(member.spec.name), NAME_WIDTH, "…", true),
    ...(hasRole ? [theme.fg("muted", truncateToWidth(toLine(member.spec.role), ROLE_WIDTH, "…", true))] : []),
    ...(hasModel
      ? [
          `${setup} ${theme.fg("muted", truncateToWidth(formatModel(member.spec), MODEL_WIDTH, "…", true))}`,
          theme.fg("muted", (member.spec.effort ?? "-").padEnd(EFFORT_WIDTH)),
        ]
      : [setup]),
    `${theme.fg(color, label.padEnd(STATE_WIDTH))} ${theme.fg("muted", formatNews(member))}`,
    `${theme.fg("muted", flag(member.spec.worktree, "⎇"))} ${truncateToWidth(toLine(member.activity), activityWidth, "…", true)}`,
    formatContext(member, theme),
    ...(hasAge ? [theme.fg("dim", formatAge(member.since).padStart(AGE_WIDTH))] : []),
  ];
  return truncateToWidth(cells.join(GAP), width);
}

export function renderPanel(team: Team, theme: Theme, width: number, leadCwd: string): string[] {
  const { members, messageCount } = team;
  if (members.length === 0) return [];
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  const title = `Team · ${count(members.length, "member")} · ${count(messageCount, "message")} · /team`;
  return [truncateToWidth(theme.fg("dim", title), width), ...members.map((member) => renderRow(member, theme, width, leadCwd))];
}

export function showPanel(
  ctx: ExtensionContext,
  team: Team,
  isPromptOpen: () => boolean,
  onScreen: (tui: TUI) => void,
): void {
  ctx.ui.setWidget(
    "subagents",
    (tui, theme) => {
      onScreen(tui);
      const timer = setInterval(() => {
        if (team.members.length > 0) tui.requestRender();
      }, PANEL_TICK_MS);
      return {
        // Only the title while a prompt is open, which needs the room.
        render: (width) => renderPanel(team, theme, width, ctx.cwd).slice(0, isPromptOpen() ? 1 : undefined),
        invalidate() {},
        dispose: () => clearInterval(timer),
      };
    },
    { placement: "belowEditor" },
  );
}
