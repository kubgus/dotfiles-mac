import { setTimeout as sleep } from "node:timers/promises";

import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters, truncateToWidth } from "@earendil-works/pi-tui";

import { DASHBOARD_POLL_MS } from "../config.ts";
import type { Team } from "../lib/state.ts";
import { inspectTeams, type MemberStatus } from "../lib/teams.ts";

function lastLine(member: MemberStatus): string {
  if (member.state === "closed") return "tab closed";
  if (member.state === "dialog") return "waits for you in its tab";
  // Claude Code right-aligns its hints above the prompt box; they are not activity.
  return member.activity.findLast((line) => !/^\s{20}/.test(line)) ?? "";
}

function formatRow(cells: string[], width: number): string {
  const [name, role, model, effort, goal, activity] = cells.map((cell) =>
    replaceControlCharacters(cell.replace(/\s+/g, " ").trim()),
  );
  // The fixed columns and the gaps take 52; the goal and the activity share the rest.
  const goalWidth = Math.max(10, Math.floor((width - 52) / 2));
  const columns = [
    truncateToWidth(name, 12, "…", true),
    truncateToWidth(role, 14, "…", true),
    // Without the prefix, a full name such as claude-sonnet-5-6 fits.
    truncateToWidth(model.replace(/^claude-/, ""), 10, "…", true),
    truncateToWidth(effort, 6, "…", true),
    truncateToWidth(goal, goalWidth, "…", true),
    activity,
  ];
  return truncateToWidth(columns.join("  "), width, "…");
}

function renderTeam(team: Team<MemberStatus>, theme: Theme, width: number): string[] {
  const color = { open: "text", dialog: "warning", closed: "dim" } as const;
  return [
    theme.fg("accent", truncateToWidth(`${team.id}  ${team.task.replace(/\s+/g, " ")}`, width, "…")),
    theme.fg("muted", formatRow(["name", "role", "model", "effort", "goal", "last activity"], width)),
    ...team.members.map((m) =>
      theme.fg(color[m.state], formatRow([m.name, m.role, m.model ?? "-", m.effort ?? "-", m.goal, lastLine(m)], width)),
    ),
    "",
  ];
}

export function registerTeamsCommand(pi: ExtensionAPI): void {
  pi.registerCommand("teams", {
    description: "Watch the agent teams started in this directory",
    handler: async (_args, ctx) => {
      if (ctx.mode !== "tui") {
        ctx.ui.notify("/teams needs interactive mode", "error");
        return;
      }
      await ctx.ui.custom<void>((tui, theme, keybindings, done) => {
        const closing = new AbortController();
        let teams: Team<MemberStatus>[] = [];
        let note = "Loading...";

        const poll = async () => {
          while (!closing.signal.aborted) {
            try {
              teams = await inspectTeams(ctx.cwd, closing.signal);
              note = teams.length > 0 ? "" : `No team was started in ${ctx.cwd}`;
            } catch (err) {
              note = (err as Error).message;
            }
            tui.requestRender();
            await sleep(DASHBOARD_POLL_MS, undefined, { signal: closing.signal }).catch(() => {});
          }
        };
        void poll();

        return {
          render: (width) => [
            ...teams.flatMap((team) => renderTeam(team, theme, width)),
            ...(note ? [truncateToWidth(replaceControlCharacters(note), width)] : []),
            theme.fg("dim", truncateToWidth("escape closes", width)),
          ],
          handleInput(data) {
            if (keybindings.matches(data, "tui.select.cancel")) done();
          },
          invalidate() {},
          dispose: () => closing.abort(),
        };
      });
    },
  });
}
