// Subagents: Claude Code and pi processes in the background, which the main session starts,
// names and leads as a team. They message each other and the lead through the peers
// extension, report at the end of each turn, and come back with their memory when the
// lead writes to a stopped one. The user watches them in the panel under the prompt, and
// /team hands this terminal to one, in the real UI of its provider, until the user quits it.
// A session takes one process at a time, so that ends the one in the background, and the
// member is told to go on: at worst it repeats a step.
//
// The roster is saved in the lead's session, the memory of a member in a session of its
// own. When the lead ends or reloads, its members stop, and a message brings them back. The
// lead is told whose report it still waited for.
//
// Trust boundary: the lead writes the instructions, and a page it read can have planted
// the text. Nothing asks before a member starts, so what one may do is up to its provider:
// Claude Code keeps the user's permission mode, and what it has to ask appears here as a
// dialog; pi asks before nothing, so the lead is told to use it for reading, where it gets
// no bash. Claude Code without a terminal does not ask whether it may trust a directory.
// What members write is untrusted too: reports say who wrote them, and control characters
// are replaced before anything reaches the screen.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { type Contact, CONTACTS_EVENT } from "../peers/lib/contacts.ts";
import { createMessenger } from "../peers/lib/messenger.ts";
import { ownAddress } from "../peers/lib/registry.ts";
import { cleanText } from "../peers/lib/text.ts";
import { Team } from "./lib/team.ts";
import type { Ask, Member, MemberSpec } from "./lib/types.ts";
import { registerAdopt } from "./tools/adopt.ts";
import { registerCreate } from "./tools/create.ts";
import { registerManage } from "./tools/manage.ts";
import { Dialogs } from "./ui/dialogs.ts";
import { openMember } from "./ui/open.ts";
import { showPanel } from "./ui/panel.ts";
import { TeamStatus } from "./ui/program-status.ts";

const ROSTER = "subagents-roster";

/** So that a message from a member does not look like one from a stranger. */
function listAddresses({ members }: Team): Contact[] {
  return members.flatMap(({ address, spec }) => (address ? [{ address, label: `${spec.name}, the ${spec.role}` }] : []));
}

interface Roster {
  /** The session of the lead. A fork has the entries of its parent, and two leads must not write to one member. */
  leadId: string;
  members: MemberSpec[];
}

// All entries and not only the branch: going back in the tree does not undo who was hired since.
function readRoster(ctx: ExtensionContext): MemberSpec[] {
  const entry = ctx.sessionManager.getEntries().findLast((e) => e.type === "custom" && e.customType === ROSTER);
  if (entry?.type !== "custom") return [];
  const { leadId, members } = entry.data as Roster;
  return leadId === ctx.sessionManager.getSessionId() ? members : [];
}

/** Returns what takes the question back. */
function askUser(dialogs: Dialogs, { spec }: Member, ask: Ask, note: (text: string) => void): () => void {
  const closing = new AbortController();
  const question = { ...ask, title: `${spec.name}, the ${spec.role}, asks: ${ask.title}` };
  const waiting = {
    waitingMember: spec.name,
    onUnanswered: () =>
      note(
        `${spec.name} is waiting for the user's permission: ${ask.title}\nThis is not a no. The question stays open, and ` +
          `${spec.name} goes on by itself once the user answers. Do not do this step in its place.`,
      ),
  };
  dialogs.ask(question, closing.signal, waiting).then(
    (choice) => choice && ask.answer(choice.option, choice.reason),
    (err: Error) => ask.answer(undefined, `pi could not show the question: ${err.message}`),
  );
  return () => closing.abort();
}

export default function (pi: ExtensionAPI) {
  let current: { team: Team; dialogs: Dialogs } | undefined;
  let status: TeamStatus | undefined;
  let isPromptOpen = false;
  const sendMessage = createMessenger(pi);

  const getCurrent = () => {
    if (!current) throw new Error("Subagents need an interactive session: this one ends before they could report");
    return current;
  };
  const getTeam = () => getCurrent().team;

  pi.on("session_start", (_event, ctx) => {
    if (!ctx.hasUI) return;
    let refresh = () => {};
    isPromptOpen = false;
    const send = (text: string, triggerTurn: boolean) =>
      sendMessage(
        { customType: "subagent-report", content: cleanText(text), display: true },
        { triggerTurn, deliverAs: "steer" },
      );
    const dialogs = new Dialogs(ctx);
    const team: Team = new Team(
      {
        leadAddress: ownAddress(),
        leadName: () => pi.getSessionName() ?? "lead",
        report: (text) => send(text, true),
        note: (text) => send(text, false),
        ask: (member, ask) => askUser(dialogs, member, ask, (text) => send(text, true)),
        save: (members) =>
          pi.appendEntry<Roster>(ROSTER, { leadId: ctx.sessionManager.getSessionId(), members }),
        refresh: () => {
          pi.events.emit(CONTACTS_EVENT, listAddresses(team));
          refresh();
        },
      },
      readRoster(ctx),
    );
    current = { team, dialogs };
    team.tellCutOff();
    if (ctx.mode !== "tui") return;
    showPanel(ctx, team, () => isPromptOpen, (tui) => {
      status?.dispose();
      status = new TeamStatus(ctx, team, tui.terminal);
      refresh = () => {
        tui.requestRender();
        status?.onTeamChange();
      };
    });
  });

  pi.on("ui_prompt_start", () => {
    isPromptOpen = true;
  });
  pi.on("ui_prompt_end", () => {
    isPromptOpen = false;
  });
  pi.on("before_agent_start", (event) => status?.onRunStart(event.messageType === "user"));
  pi.on("input", (event) => {
    if (event.source !== "extension") status?.onUserInput();
  });

  pi.on("session_shutdown", async () => {
    status?.dispose();
    status = undefined;
    const ending = current;
    current = undefined;
    await ending?.team.shutdown();
  });

  registerCreate(pi, getTeam);
  registerAdopt(pi, getCurrent);
  registerManage(pi, getTeam);

  pi.registerCommand("team", {
    description: "Open a subagent in its own UI: /team, or /team <name>",
    handler: async (args, ctx) => {
      const { team, dialogs } = getCurrent();
      await openMember(ctx, team, dialogs, args.trim() || undefined);
    },
  });
}
