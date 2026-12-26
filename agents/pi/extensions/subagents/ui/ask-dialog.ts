import { DynamicBorder, type ExtensionContext, getSelectListTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, type Focusable, Input, SelectList, truncateToWidth, type TUI, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import { DIALOG_GUARD_MS } from "../config.ts";
import type { Ask, Member } from "../lib/types.ts";
import { toLine, toLines } from "./format.ts";

interface Choice {
  option?: string;
  reason?: string;
}

class AskDialog implements Component, Focusable {
  focused = false;
  private readonly list: SelectList;
  private readonly reason = new Input({ placeholder: "Why not?" });
  private readonly border: DynamicBorder;
  private readonly openedAt = Date.now();
  private isAskingReason = false;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly title: string;
  private readonly ask: Ask;

  constructor(tui: TUI, theme: Theme, member: Member, ask: Ask, done: (choice: Choice) => void) {
    this.tui = tui;
    this.theme = theme;
    this.ask = ask;
    this.title = `${member.spec.name}, the ${member.spec.role}, asks: ${ask.title}`;
    this.border = new DynamicBorder((text: string) => theme.fg("warning", text));
    this.list = new SelectList(ask.options.map((option) => ({ value: option, label: option })), 10, getSelectListTheme());
    this.list.onCancel = () => done({});
    this.list.onSelect = ({ value }) => {
      if (value === ask.reasonOption) {
        this.isAskingReason = true;
      } else {
        done({ option: value });
      }
    };
    this.reason.onSubmit = (reason) => done({ option: ask.reasonOption, reason });
    this.reason.onEscape = () => {
      this.isAskingReason = false;
    };
  }

  invalidate(): void {
    this.list.invalidate();
  }

  handleInput(data: string): void {
    if (Date.now() - this.openedAt < DIALOG_GUARD_MS) return;
    (this.isAskingReason ? this.reason : this.list).handleInput(data);
    this.tui.requestRender();
  }

  render(width: number): string[] {
    this.reason.focused = this.focused && this.isAskingReason;
    const bottom = this.isAskingReason ? this.reason.render(width) : this.list.render(width);
    // Border, title, blank, the detail, blank, the choices, border.
    const room = Math.max(1, this.tui.terminal.rows - bottom.length - 6);
    const detail = toLines(this.ask.detail).flatMap((line) => wrapTextWithAnsi(line, width));
    const hidden = detail.length - room;
    const shown = hidden > 0 ? [...detail.slice(0, room - 1), this.theme.fg("warning", `... ${hidden + 1} more lines`)] : detail;
    return [
      ...this.border.render(width),
      truncateToWidth(this.theme.bold(toLine(this.title)), width, "…"),
      "",
      ...shown,
      "",
      ...bottom,
      ...this.border.render(width),
    ];
  }
}

/** Shows the questions of all members, one at a time. */
export class AskQueue {
  private queue = Promise.resolve();
  private readonly cancelled = new Set<string>();
  private readonly closers = new Map<string, () => void>();

  add(ctx: ExtensionContext, member: Member, ask: Ask): void {
    this.queue = this.queue.then(() => this.show(ctx, member, ask)).catch((err: Error) => ctx.ui.notify(err.message, "error"));
  }

  cancel(id: string): void {
    this.cancelled.add(id);
    this.closers.get(id)?.();
  }

  private async show(ctx: ExtensionContext, member: Member, ask: Ask): Promise<void> {
    if (this.cancelled.has(ask.id)) return;
    const { option, reason } = await this.open(ctx, member, ask);
    this.closers.delete(ask.id);
    if (this.cancelled.delete(ask.id)) return;
    ask.answer(option, reason);
  }

  private async open(ctx: ExtensionContext, member: Member, ask: Ask): Promise<Choice> {
    if (ctx.mode !== "tui") {
      const closing = new AbortController();
      this.closers.set(ask.id, () => closing.abort());
      const title = `${member.spec.name} asks: ${ask.title}\n${ask.detail}`;
      return { option: await ctx.ui.select(title, ask.options, { signal: closing.signal }) };
    }
    // An overlay, because the screen of a member is one too and would cover anything else.
    return ctx.ui.custom<Choice>(
      (tui, theme, _keybindings, done) => {
        this.closers.set(ask.id, () => done({}));
        return new AskDialog(tui, theme, member, ask, done);
      },
      {
        overlay: true,
        overlayOptions: { anchor: "bottom-left", width: "100%", maxHeight: "100%" },
        blocked: { kind: "permission", message: `${member.spec.name}: ${ask.title}` },
      },
    );
  }
}
