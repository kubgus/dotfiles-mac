// Every question of one ask call in a single dialog. ctx.ui.select and ctx.ui.input take
// no arrow keys, so moving between questions needs a component of its own.
//
// Questions are answered in order: `answers` has no gaps, and its length is the first
// question still open, which is as far as the right arrow goes.
import {
  DynamicBorder,
  type ExtensionContext,
  keyHint,
  rawKeyHint,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  type Focusable,
  getKeybindings,
  Input,
  Key,
  matchesKey,
  Text,
} from "@earendil-works/pi-tui";

import { OWN_ANSWER, type Question, toLine } from "./dialog.ts";

const MAX_VISIBLE = 10;

type Answer = { kind: "option"; row: number; text: string } | { kind: "typed"; text: string } | { kind: "skipped" };

export class QuestionForm implements Component, Focusable {
  focused = false;
  private readonly questions: Question[];
  private readonly theme: Theme;
  private readonly onDone: (answers: Answer[]) => void;
  private readonly answers: Answer[] = [];
  private readonly border = new DynamicBorder();
  private index = 0;
  private row = 0;
  private input: Input | undefined;
  private isSkipArmed = false;

  constructor(questions: Question[], theme: Theme, onDone: (answers: Answer[]) => void) {
    this.questions = questions;
    this.theme = theme;
    this.onDone = onDone;
    this.open(0);
  }

  invalidate(): void {}

  handleInput(data: string): void {
    const kb = getKeybindings();
    const wasSkipArmed = this.isSkipArmed;
    this.isSkipArmed = false;

    if (kb.matches(data, "tui.select.cancel")) {
      this.cancel(wasSkipArmed);
    } else if (matchesKey(data, Key.left) && this.canLeaveText()) {
      this.open(Math.max(0, this.index - 1));
    } else if (matchesKey(data, Key.right) && this.canLeaveText()) {
      this.open(Math.min(this.answers.length, this.index + 1, this.questions.length - 1));
    } else if (kb.matches(data, "tui.select.confirm") || data === "\n") {
      this.confirm();
    } else if (this.input) {
      this.input.handleInput(data);
    } else if (kb.matches(data, "tui.select.up") || data === "k") {
      this.row = Math.max(0, this.row - 1);
    } else if (kb.matches(data, "tui.select.down") || data === "j") {
      this.row = Math.min(this.options.length, this.row + 1);
    }
  }

  render(width: number): string[] {
    const { theme } = this;
    const progress = this.questions.length > 1 ? `(${this.index + 1}/${this.questions.length}) ` : "";
    const title = theme.fg("accent", theme.bold(progress + toLine(this.questions[this.index].question)));
    const footer = this.isSkipArmed
      ? theme.fg("error", theme.bold("Press again to skip this question. The agent will decide it."))
      : this.hints();
    return [
      ...this.border.render(width),
      "",
      ...new Text(title, 1, 0).render(width),
      "",
      ...(this.input ? this.renderInput(this.input, width) : this.renderRows(width)),
      "",
      ...new Text(footer, 1, 0).render(width),
      "",
      ...this.border.render(width),
    ];
  }

  private get options(): string[] {
    return this.questions[this.index].options ?? [];
  }

  private get typedText(): string {
    const answer = this.answers[this.index];
    return answer?.kind === "typed" ? answer.text : "";
  }

  private open(index: number): void {
    this.index = index;
    this.input = undefined;
    this.row = 0;
    if (this.options.length === 0) {
      this.startTyping();
      return;
    }
    const answer = this.answers[index];
    if (answer?.kind === "option") {
      this.row = answer.row;
    } else if (answer?.kind === "typed") {
      this.row = this.options.length;
    }
  }

  private startTyping(): void {
    this.input = new Input();
    this.input.setValue(this.typedText);
  }

  // The arrows move the text cursor once the text differs from the saved answer.
  private canLeaveText(): boolean {
    return !this.input || this.input.getValue() === this.typedText;
  }

  private cancel(isConfirmed: boolean): void {
    if (this.input && this.options.length > 0) {
      this.input = undefined;
    } else if (isConfirmed) {
      this.save({ kind: "skipped" });
    } else {
      this.isSkipArmed = true;
    }
  }

  private confirm(): void {
    if (this.input) {
      const text = this.input.getValue().trim();
      if (text) {
        this.save({ kind: "typed", text });
      }
    } else if (this.row === this.options.length) {
      this.startTyping();
    } else {
      this.save({ kind: "option", row: this.row, text: this.options[this.row] });
    }
  }

  private save(answer: Answer): void {
    this.answers[this.index] = answer;
    if (this.answers.length === this.questions.length) {
      this.onDone(this.answers);
      return;
    }
    this.open(this.index + 1);
  }

  private renderInput(input: Input, width: number): string[] {
    input.focused = this.focused;
    return input.render(width);
  }

  private renderRows(width: number): string[] {
    const { theme } = this;
    const own = this.typedText ? `Something else: ${this.typedText}` : OWN_ANSWER;
    const rows = [...this.options, own];
    const start = Math.max(0, Math.min(this.row - MAX_VISIBLE / 2, rows.length - MAX_VISIBLE));
    const lines = rows.slice(start, start + MAX_VISIBLE).flatMap((option, i) => {
      const row = start + i;
      const text = `${row + 1}. ${toLine(option)}`;
      const line = row === this.row ? theme.fg("accent", `→ ${text}`) : `  ${theme.fg("text", text)}`;
      return new Text(line, 1, 0).render(width);
    });
    if (rows.length > MAX_VISIBLE) {
      lines.push(...new Text(theme.fg("muted", `  (${this.row + 1}/${rows.length})`), 0, 0).render(width));
    }
    return lines;
  }

  private hints(): string {
    const hints = this.input ? [] : [rawKeyHint("↑↓", "navigate")];
    if (this.index > 0 && this.canLeaveText()) {
      hints.push(rawKeyHint("←", "previous"));
    }
    if (this.index < this.answers.length && this.canLeaveText()) {
      hints.push(rawKeyHint("→", "next"));
    }
    hints.push(keyHint("tui.select.confirm", this.input ? "submit" : "select"));
    hints.push(keyHint("tui.select.cancel", this.input && this.options.length > 0 ? "options" : "skip"));
    return hints.join("  ");
  }
}

// One entry per question, undefined where the user skipped it.
export async function askInForm(
  questions: Question[],
  ctx: ExtensionContext,
  signal?: AbortSignal,
): Promise<(string | undefined)[]> {
  signal?.throwIfAborted();
  let close = () => {};
  try {
    const answers = await ctx.ui.custom<Answer[]>((_tui, theme, _keybindings, done) => {
      close = () => done([]);
      signal?.addEventListener("abort", close, { once: true });
      return new QuestionForm(questions, theme, done);
    });
    signal?.throwIfAborted();
    return answers.map((answer) => (answer.kind === "skipped" ? undefined : answer.text));
  } finally {
    signal?.removeEventListener("abort", close);
  }
}
