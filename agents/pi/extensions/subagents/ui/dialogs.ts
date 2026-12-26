import {
  DynamicBorder,
  type ExtensionContext,
  getSelectListTheme,
  type KeybindingsManager,
  type Theme,
} from "@earendil-works/pi-coding-agent";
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
// pi's footer, and the panel, which is one line while a question is open.
const LINES_BELOW = 4;
const MIN_DETAIL_LINES = 3;
const ANSWER_KEYS = ["tui.select.up", "tui.select.down", "tui.select.confirm", "tui.select.cancel"] as const;

class QuestionDialog implements Component, Focusable {
  focused = false;
  private readonly list: SelectList;
  private readonly reason = new Input({ placeholder: "Why not?" });
  private readonly border: DynamicBorder;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly question: Question;
  private readonly keybindings: KeybindingsManager;
  private isAskingReason = false;
  /** The last sign that the user is writing something else. No answer counts for a moment after it. */
  private busyAt = Date.now();
  private isAllShown = true;
  private firstLine = 0;
  private pageLines = 0;
  private lineCount = 0;

  constructor(tui: TUI, theme: Theme, keybindings: KeybindingsManager, question: Question, done: (choice: Choice) => void) {
    this.tui = tui;
    this.theme = theme;
    this.keybindings = keybindings;
    this.question = question;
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
    if (this.isAskingReason) {
      this.reason.handleInput(data);
    } else if (this.isStray(data)) {
      this.busyAt = Date.now();
    } else if (data === " ") {
      const next = this.firstLine + this.pageLines;
      this.firstLine = next < this.lineCount ? next : 0;
    } else {
      this.list.handleInput(data);
    }
    this.tui.requestRender();
  }

  /** A key that answers nothing was meant for the prompt, and so is an enter right after it. */
  private isStray(data: string): boolean {
    const isAnswer = data === " " || ANSWER_KEYS.some((key) => this.keybindings.matches(data, key));
    return !isAnswer || Date.now() - this.busyAt < DIALOG_GUARD_MS;
  }

  /** Cuts the detail to what fits. A quick enter must not approve what is not on the screen. */
  private cutDetail(width: number, choiceLines: number): string[] {
    const room = this.tui.terminal.rows - LINES_BELOW - FRAME_LINES - choiceLines;
    const lines = toLines(this.question.detail).flatMap((line) => wrapTextWithAnsi(line, width));
    const pageLines = Math.max(MIN_DETAIL_LINES, room);
    if (pageLines !== this.pageLines || lines.length !== this.lineCount) this.firstLine = 0;
    this.pageLines = pageLines;
    this.lineCount = lines.length;
    const isAllShown = lines.length <= room;
    if (this.isAllShown && !isAllShown) {
      this.list.setSelectedIndex(this.question.options.indexOf(this.question.safeOption ?? ""));
    }
    this.isAllShown = isAllShown;
    return lines.slice(this.firstLine, this.firstLine + pageLines);
  }

  render(width: number): string[] {
    this.reason.focused = this.focused && this.isAskingReason;
    const choiceLines = this.isAskingReason ? this.reason.render(width).length : this.question.options.length;
    const shown = this.cutDetail(width, choiceLines);
    const last = this.firstLine + shown.length;
    const hint = `lines ${this.firstLine + 1} to ${last} of ${this.lineCount}, space shows the next`;
    return [
      ...this.border.render(width),
      truncateToWidth(this.theme.bold(toLine(this.question.title)), width, "…"),
      "",
      ...shown,
      shown.length < this.lineCount ? truncateToWidth(this.theme.fg("warning", hint), width, "…") : "",
      ...(this.isAskingReason ? this.reason.render(width) : this.list.render(width)),
      ...this.border.render(width),
    ];
  }
}

/** Everything that needs the terminal, one after another. */
export class Dialogs {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly ctx: ExtensionContext;
  private hasQuestion = false;

  constructor(ctx: ExtensionContext) {
    this.ctx = ctx;
  }

  get isOpen(): boolean {
    return this.hasQuestion;
  }

  /** Undefined if signal took the question back. */
  ask(question: Question, signal?: AbortSignal): Promise<Choice | undefined> {
    return this.runAlone(async () => {
      if (signal?.aborted) return undefined;
      this.hasQuestion = true;
      try {
        const choice = await this.show(question, signal);
        return signal?.aborted ? undefined : choice;
      } finally {
        this.hasQuestion = false;
      }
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
      (tui, theme, keybindings, done) => {
        signal?.addEventListener("abort", () => done({}), { once: true });
        return new QuestionDialog(tui, theme, keybindings, question, done);
      },
      { blocked: { kind: "permission", message: toLine(question.title) } },
    );
  }
}
