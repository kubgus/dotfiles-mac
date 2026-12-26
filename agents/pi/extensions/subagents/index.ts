// Subagents: Claude Code and pi processes in the background, which the main session starts,
// names and leads as a team. They message each other and the lead through the peers
// extension, report at the end of each turn, and come back with their memory when the
// lead writes to a stopped one. The user watches them in the panel under the prompt, and
// /team hands this terminal to one, in the real UI of its provider, until the user quits it.
//
// The roster is saved in the lead's session, the memory of a member in a session of its
// own. When the lead ends or reloads, its members stop, and a message brings them back.
//
// Trust boundary: the lead writes the instructions, and a page it read can have planted
// the text. Nothing asks before a member starts, so what one may do is up to its provider:
// Claude Code keeps the user's permission mode, and what it has to ask appears here as a
// dialog; pi asks before nothing, so the lead is told to use it for reading, where it gets
// no bash. Claude Code without a terminal does not ask whether it may trust a directory.
// What members write is untrusted too: reports say who wrote them, and the panel strips
// control characters.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { ownAddress } from "../peers/lib/registry.ts";
import { Team } from "./lib/team.ts";
import type { MemberSpec } from "./lib/types.ts";
import { registerAdopt } from "./tools/adopt.ts";
import { registerCreate } from "./tools/create.ts";
import { registerManage } from "./tools/manage.ts";
import { AskQueue } from "./ui/ask-dialog.ts";
import { openMember } from "./ui/open.ts";
import { showPanel } from "./ui/panel.ts";
import { TeamStatus } from "./ui/program-status.ts";

const ROSTER = "subagents-roster";

function readRoster(ctx: ExtensionContext): MemberSpec[] {
  const entry = ctx.sessionManager.getBranch().findLast((e) => e.type === "custom" && e.customType === ROSTER);
  return entry?.type === "custom" ? (entry.data as { members: MemberSpec[] }).members : [];
}

export default function (pi: ExtensionAPI) {
  let team: Team | undefined;
  let status: TeamStatus | undefined;

  const getTeam = (): Team => {
    if (!team) throw new Error("Subagents need an interactive session: this one ends before they could report");
    return team;
  };

  pi.on("session_start", (event, ctx) => {
    if (!ctx.hasUI) return;
    const asks = new AskQueue();
    let refresh = () => {};
    team = new Team(
      {
        leadAddress: ownAddress(),
        leadName: () => pi.getSessionName() ?? "lead",
        report: (text) =>
          pi.sendMessage(
            { customType: "subagent-report", content: text, display: true },
            { triggerTurn: true, deliverAs: "steer" },
          ),
        note: (text) =>
          pi.sendMessage({ customType: "subagent-report", content: text, display: true }, { triggerTurn: false }),
        ask: (member, ask) => asks.add(ctx, member, ask),
        cancelAsk: (id) => asks.cancel(id),
        save: (members) => pi.appendEntry(ROSTER, { members }),
        refresh: () => refresh(),
      },
      // Two leads must not write to the same members, so a fork starts without any.
      event.reason === "fork" ? [] : readRoster(ctx),
    );
    if (ctx.mode !== "tui") return;
    const current = team;
    showPanel(ctx, current, (tui) => {
      status?.dispose();
      status = new TeamStatus(ctx, current, tui.terminal);
      refresh = () => {
        tui.requestRender();
        status?.onTeamChange();
      };
    });
  });

  pi.on("before_agent_start", (event) => status?.onRunStart(event.messageType === "user"));
  pi.on("input", (event) => {
    if (event.source !== "extension") status?.onUserInput();
  });

  pi.on("session_shutdown", async () => {
    status?.dispose();
    status = undefined;
    await team?.shutdown();
    team = undefined;
  });

  registerCreate(pi, getTeam);
  registerAdopt(pi, getTeam);
  registerManage(pi, getTeam);

  pi.registerCommand("team", {
    description: "Open a subagent in its own UI: /team, or /team <name>",
    handler: async (args, ctx) => openMember(ctx, getTeam(), args.trim() || undefined),
  });
}
