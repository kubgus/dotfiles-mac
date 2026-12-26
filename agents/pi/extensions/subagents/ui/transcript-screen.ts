import type { ExtensionContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  matchesKey,
  truncateToWidth,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";

import type { Team } from "../lib/team.ts";
import type { Member } from "../lib/types.ts";
import { formatAge, STATE_LOOK, toLine } from "./format.ts";
import { Transcript } from "./transcript.ts";

const HEADER_LINES = 2;

function describeEmpty({ spec }: Member): string {
  return spec.kind === "adopted" ? "Its transcript is in its own terminal." : "Nothing since this pi started.";
}

/** What one member said and did. Everything else goes through the lead. */
class TranscriptScreen implements Component {
  private readonly transcript: Transcript;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly keybindings: KeybindingsManager;
  private readonly team: Team;
  private readonly close: () => void;
  private member: Member;
  /** Lines between the end of the transcript and the bottom of the view. */
  private scroll = 0;
  private lineCount = 0;

  constructor(tui: TUI, theme: Theme, keybindings: KeybindingsManager, team: Team, member: Member, close: () => void) {
    this.tui = tui;
    this.theme = theme;
    this.keybindings = keybindings;
    this.team = team;
    this.member = member;
    this.close = close;
    this.transcript = new Transcript(theme);
  }

  invalidate(): void {}

  handleInput(data: string): void {
    if (this.keybindings.matches(data, "tui.select.cancel")) {
      this.close();
      return;
    }
    if (matchesKey(data, "tab")) this.switchMember(1);
    else if (matchesKey(data, "shift+tab")) this.switchMember(-1);
    else if (matchesKey(data, "up")) this.scroll += 1;
    else if (matchesKey(data, "down")) this.scroll -= 1;
    else if (matchesKey(data, "pageUp")) this.scroll += this.getHeight();
    else if (matchesKey(data, "pageDown")) this.scroll -= this.getHeight();
    this.tui.requestRender();
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "wheel") return undefined;
    this.scroll -= event.wheelDelta ?? 0;
    return { handled: true, render: true };
  }

  render(width: number): string[] {
    const { member, theme } = this;
    const status = ` ${member.spec.role}, ${STATE_LOOK[member.state].label} ${formatAge(member.since)}`;
    const header = theme.bold(toLine(member.spec.name)) + theme.fg("dim", `${toLine(status)}  (tab next, esc back)`);
    const lines = member.items.length ? this.transcript.render(member.items, width) : [theme.fg("dim", describeEmpty(member))];
    const height = this.getHeight();
    // Someone who scrolled up keeps the same lines in view while new ones arrive.
    if (this.scroll > 0) this.scroll += lines.length - this.lineCount;
    this.lineCount = lines.length;
    this.scroll = Math.min(Math.max(0, this.scroll), Math.max(0, lines.length - height));
    const end = lines.length - this.scroll;
    const visible = lines.slice(Math.max(0, end - height), end).map((line) => truncateToWidth(line, width, "…"));
    return [truncateToWidth(header, width, "…"), "", ...visible, ...Array<string>(height - visible.length).fill("")];
  }

  private getHeight(): number {
    return Math.max(1, this.tui.terminal.rows - HEADER_LINES);
  }

  private switchMember(step: number): void {
    const { members } = this.team;
    if (members.length === 0) return;
    this.member = members[(members.indexOf(this.member) + step + members.length) % members.length];
    this.scroll = 0;
    this.lineCount = 0;
  }
}

export async function openTranscript(ctx: ExtensionContext, team: Team, name?: string): Promise<void> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("/team needs interactive mode", "error");
    return;
  }
  const member = name ? team.find(name) : (team.members.find((m) => m.state === "working") ?? team.members[0]);
  if (!member) {
    ctx.ui.notify("There is no team yet", "info");
    return;
  }
  await ctx.ui.custom<void>(
    (tui, theme, keybindings, done) => new TranscriptScreen(tui, theme, keybindings, team, member, () => done()),
    { overlay: true, overlayOptions: { anchor: "top-left", width: "100%", maxHeight: "100%" } },
  );
}
