import { DynamicBorder, type ExtensionContext, getSelectListTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, type Focusable, Input, SelectList, truncateToWidth, type TUI, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import { toLine } from "../../peers/lib/text.ts";
import { DIALOG_GUARD_MS } from "../config.ts";
import type { Question } from "../lib/types.ts";
import { toLines } from "./format.ts";

export interface Choice {
  /** None if the user dismissed the question. */
  option?: string;
  reason?: string;
}

// Two borders, the title, and an empty line on each side of the detail.
const FRAME_LINES = 5;
const FOOTER_LINES = 3;
const MIN_DETAIL_LINES = 3;

class QuestionDialog implements Component, Focusable {
  focused = false;
  private readonly list: SelectList;
  private readonly reason = new Input({ placeholder: "Why not?" });
  private readonly border: DynamicBorder;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly question: Question;
  private readonly countRowsBelow: () => number;
  private isAskingReason = false;
  /** When the last key came that was meant for something else. Undefined once the user paused. */
  private guardedSince: number | undefined = Date.now();
  private firstLine: number | undefined;
  private pageLines = 0;
  private lineCount = 0;

  constructor(tui: TUI, theme: Theme, question: Question, countRowsBelow: () => number, done: (choice: Choice) => void) {
    this.tui = tui;
    this.theme = theme;
    this.question = question;
    this.countRowsBelow = countRowsBelow;
    this.border = new DynamicBorder((text: string) => theme.fg("warning", text));
    this.list = new SelectList(question.options.map((option) => ({ value: option, label: option })), 10, getSelectListTheme());
    this.list.onCancel = () => done({});
    this.list.onSelect = ({ value }) => {
      if (value === question.reasonOption) {
        this.isAskingReason = true;
      } else {
        done({ option: value });
      }
    };
    this.reason.onSubmit = (reason) => done({ option: question.reasonOption, reason });
    this.reason.onEscape = () => {
      this.isAskingReason = false;
    };
  }

  invalidate(): void {
    this.list.invalidate();
  }

  handleInput(data: string): void {
    if (this.guardedSince !== undefined) {
      const isTyping = Date.now() - this.guardedSince < DIALOG_GUARD_MS;
      this.guardedSince = isTyping ? Date.now() : undefined;
      if (isTyping) return;
    }
    if (this.isAskingReason) {
      this.reason.handleInput(data);
    } else if (data === " ") {
      const next = (this.firstLine ?? 0) + this.pageLines;
      this.firstLine = next < this.lineCount ? next : 0;
    } else {
      this.list.handleInput(data);
    }
    this.tui.requestRender();
  }

  render(width: number): string[] {
    this.reason.focused = this.focused && this.isAskingReason;
    const choices = this.isAskingReason ? this.reason.render(width) : this.list.render(width);
    const room = this.tui.terminal.rows - this.countRowsBelow() - FOOTER_LINES - FRAME_LINES - choices.length;
    const lines = toLines(this.question.detail).flatMap((line) => wrapTextWithAnsi(line, width));
    this.pageLines = Math.max(MIN_DETAIL_LINES, room);
    this.lineCount = lines.length;
    const isCut = lines.length > this.pageLines;
    if (this.firstLine === undefined) {
      this.firstLine = 0;
      // A quick enter must not approve what the user has not seen.
      if (isCut) this.list.setSelectedIndex(this.question.options.indexOf(this.question.safeOption ?? ""));
    }
    const shown = lines.slice(this.firstLine, this.firstLine + this.pageLines);
    const hint = `lines ${this.firstLine + 1} to ${this.firstLine + shown.length} of ${lines.length}, space shows the next`;
    return [
      ...this.border.render(width),
      truncateToWidth(this.theme.bold(toLine(this.question.title)), width, "…"),
      "",
      ...shown,
      isCut ? truncateToWidth(this.theme.fg("warning", hint), width, "…") : "",
      ...(this.isAskingReason ? this.reason.render(width) : this.list.render(width)),
      ...this.border.render(width),
    ];
  }
}

/** Everything that needs the terminal, one after another. */
export class Dialogs {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly ctx: ExtensionContext;
  private readonly countRowsBelow: () => number;

  constructor(ctx: ExtensionContext, countRowsBelow: () => number) {
    this.ctx = ctx;
    this.countRowsBelow = countRowsBelow;
  }

  /** Undefined if signal took the question back. */
  ask(question: Question, signal?: AbortSignal): Promise<Choice | undefined> {
    return this.runAlone(async () => {
      if (signal?.aborted) return undefined;
      const choice = await this.show(question, signal);
      return signal?.aborted ? undefined : choice;
    });
  }

  /** Also for something else that takes the terminal: a question that comes meanwhile waits. */
  runAlone<T>(act: () => Promise<T>): Promise<T> {
    const result = this.queue.then(act);
    this.queue = result.catch(() => {});
    return result;
  }

  private async show(question: Question, signal?: AbortSignal): Promise<Choice> {
    const { ui, mode } = this.ctx;
    if (mode !== "tui") {
      return { option: await ui.select(`${question.title}\n${question.detail}`, question.options, { signal }) };
    }
    return ui.custom<Choice>(
      (tui, theme, _keybindings, done) => {
        signal?.addEventListener("abort", () => done({}), { once: true });
        return new QuestionDialog(tui, theme, question, this.countRowsBelow, done);
      },
      { blocked: { kind: "permission", message: toLine(question.title) } },
    );
  }
}
