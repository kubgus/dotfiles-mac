import type { ExtensionContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Focusable,
  Input,
  matchesKey,
  truncateToWidth,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";

import type { Team } from "../lib/team.ts";
import type { Member } from "../lib/types.ts";
import { formatAge, formatContext, STATE_LOOK, toLine } from "./format.ts";
import { Transcript } from "./transcript.ts";

const KEYS = "enter send · tab next · ↑↓ scroll · ^o details · ^x interrupt · ^q stop · esc back";

const NO_ITEMS = "Nothing since this pi started. What it did before is in its session, and it remembers it.";

function describeSetup({ spec, contextTokens }: Member): string[] {
  const context = contextTokens ? `${contextTokens.toLocaleString("en")} tokens` : "context unknown";
  if (spec.kind === "adopted") {
    return [`${spec.peerId} · ${spec.cwd}`, "Your own session: its transcript and its dialogs are in its terminal."];
  }
  return [
    `${spec.provider} · ${spec.model} · ${spec.effort} effort · ${spec.access} · ${context}`,
    `${spec.cwd} · session ${spec.sessionId}`,
  ];
}

class MemberScreen implements Component, Focusable {
  private readonly input = new Input({ placeholder: "Write to this member" });
  private readonly transcript: Transcript;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly keybindings: KeybindingsManager;
  private readonly team: Team;
  private readonly close: () => void;
  private member: Member;
  private isExpanded = false;
  /** Lines between the end of the transcript and the bottom of the view. */
  private scroll = 0;
  private lineCount = 0;
  private note = "";

  constructor(tui: TUI, theme: Theme, keybindings: KeybindingsManager, team: Team, member: Member, close: () => void) {
    this.tui = tui;
    this.theme = theme;
    this.keybindings = keybindings;
    this.team = team;
    this.member = member;
    this.close = close;
    this.transcript = new Transcript(theme);
    this.input.onSubmit = (text) => this.submit(text);
  }

  get focused(): boolean {
    return this.input.focused;
  }

  set focused(value: boolean) {
    this.input.focused = value;
  }

  invalidate(): void {
    this.input.invalidate();
  }

  handleInput(data: string): void {
    if (this.keybindings.matches(data, "tui.select.cancel")) {
      this.close();
      return;
    }
    if (matchesKey(data, "tab")) this.switchMember(1);
    else if (matchesKey(data, "shift+tab")) this.switchMember(-1);
    else if (matchesKey(data, "up")) this.scroll += 1;
    else if (matchesKey(data, "down")) this.scroll -= 1;
    else if (matchesKey(data, "pageUp")) this.scroll += this.getPage();
    else if (matchesKey(data, "pageDown")) this.scroll -= this.getPage();
    else if (matchesKey(data, "ctrl+o")) this.isExpanded = !this.isExpanded;
    else if (matchesKey(data, "ctrl+x")) this.interrupt();
    else if (matchesKey(data, "ctrl+q")) this.run(this.team.stop(this.member.spec.name, false));
    else this.input.handleInput(data);
    this.tui.requestRender();
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type !== "wheel") return undefined;
    this.scroll -= event.wheelDelta ?? 0;
    return { handled: true, render: true };
  }

  render(width: number): string[] {
    const header = this.renderHeader(width);
    const footer = [
      this.theme.fg("borderMuted", "─".repeat(width)),
      ...this.input.render(width),
      truncateToWidth(this.note ? this.theme.fg("warning", toLine(this.note)) : this.theme.fg("dim", KEYS), width, "…"),
    ];
    const height = Math.max(1, this.tui.terminal.rows - header.length - footer.length);
    const lines = this.member.items.length
      ? this.transcript.render(this.member.items, width, this.isExpanded)
      : ["", this.theme.fg("dim", truncateToWidth(NO_ITEMS, width, "…"))];
    // Someone who scrolled up keeps the same lines in view while new ones arrive.
    if (this.scroll > 0) this.scroll += lines.length - this.lineCount;
    this.lineCount = lines.length;
    this.scroll = Math.min(Math.max(0, this.scroll), Math.max(0, lines.length - height));
    const end = lines.length - this.scroll;
    const visible = lines.slice(Math.max(0, end - height), end);
    return [...header, ...visible, ...Array<string>(height - visible.length).fill(""), ...footer];
  }

  private renderHeader(width: number): string[] {
    const { member, theme, team } = this;
    const { icon, label, color } = STATE_LOOK[member.state];
    const position = `${team.members.indexOf(member) + 1}/${team.members.length}`;
    const title = [
      theme.fg(color, `${icon} `) + theme.bold(toLine(`${member.spec.name}, ${member.spec.role}`)),
      theme.fg(color, `${label} ${formatAge(member.since)}`),
      formatContext(member, theme).trimEnd(),
      theme.fg("dim", position),
    ].join("  ");
    return [
      title,
      toLine(member.spec.goal),
      ...describeSetup(member).map((line) => theme.fg("dim", toLine(line))),
      theme.fg("borderMuted", "─".repeat(width)),
    ].map((line) => truncateToWidth(line, width, "…"));
  }

  private getPage(): number {
    return Math.max(1, Math.floor(this.tui.terminal.rows / 2));
  }

  private switchMember(step: number): void {
    const { members } = this.team;
    if (members.length === 0) return;
    const index = members.indexOf(this.member);
    this.member = members[(index + step + members.length) % members.length];
    this.scroll = 0;
    this.lineCount = 0;
    this.note = "";
  }

  private interrupt(): void {
    if (this.member.state !== "working" && this.member.state !== "asking") return;
    this.run((async () => this.member.runner?.interrupt())());
  }

  private submit(text: string): void {
    if (!text.trim()) return;
    this.input.setValue("");
    this.scroll = 0;
    this.run(this.team.send(this.member.spec.name, "User", text));
  }

  private run(action: Promise<unknown>): void {
    this.note = "";
    action
      .catch((err: Error) => {
        this.note = err.message;
      })
      .finally(() => this.tui.requestRender());
  }
}

export async function openMemberScreen(ctx: ExtensionContext, team: Team, name?: string): Promise<void> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("/team needs interactive mode", "error");
    return;
  }
  // The one that waits for the user first, then one that works.
  const member = name
    ? team.find(name)
    : (team.members.find((m) => m.state === "asking") ?? team.members.find((m) => m.state === "working") ?? team.members[0]);
  if (!member) {
    ctx.ui.notify("There is no team yet. Ask for a subagent", "info");
    return;
  }
  await ctx.ui.custom<void>(
    (tui, theme, keybindings, done) => new MemberScreen(tui, theme, keybindings, team, member, () => done()),
    { overlay: true, overlayOptions: { anchor: "top-left", width: "100%", maxHeight: "100%" } },
  );
}
