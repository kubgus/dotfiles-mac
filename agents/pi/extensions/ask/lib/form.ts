// Every question of one ask call in a single dialog. ctx.ui.select and ctx.ui.input take
// no arrow keys and no markers, so this needs a component of its own.
//
// The last row of each question is the note, a text field that is live while the cursor
// is on it. What the rows show is what the agent gets: a change to an answered question
// counts at once, and a question that loses its last pick is open again.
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
  truncateToWidth,
} from "@earendil-works/pi-tui";

import { type Answer, isMultiSelect, NOTE_PLACEHOLDER, type Question, toLine } from "./question.ts";

const MAX_VISIBLE = 10;
// The space at the edge, the cursor and the marker, as in " → (•) ".
const ROW_PREFIX_WIDTH = 7;

interface QuestionState {
  title: string;
  options: string[];
  isMulti: boolean;
  // Rows, where the one behind the last option is the note.
  picked: Set<number>;
  note: Input;
  // The note when the question was opened, to tell whether it is being edited.
  openedNote: string;
  row: number;
  status: "open" | "submitted" | "skipped";
}

export class QuestionForm implements Component, Focusable {
  focused = false;
  private readonly states: QuestionState[];
  private readonly theme: Theme;
  private readonly onDone: (answers: (Answer | undefined)[]) => void;
  private readonly border = new DynamicBorder();
  private index = 0;
  private isSkipArmed = false;

  constructor(questions: Question[], theme: Theme, onDone: (answers: (Answer | undefined)[]) => void) {
    this.theme = theme;
    this.onDone = onDone;
    this.states = questions.map((question, i) => ({
      title: (questions.length > 1 ? `(${i + 1}/${questions.length}) ` : "") + toLine(question.question),
      options: question.options ?? [],
      isMulti: isMultiSelect(question),
      picked: new Set(),
      note: new Input({
        prompt: "",
        placeholder: NOTE_PLACEHOLDER,
        placeholderStyle: (text) => theme.fg("muted", text),
      }),
      openedNote: "",
      row: 0,
      status: "open",
    }));
  }

  invalidate(): void {}

  handleInput(data: string): void {
    const kb = getKeybindings();
    const { state } = this;
    const wasSkipArmed = this.isSkipArmed;
    this.isSkipArmed = false;

    if (kb.matches(data, "tui.select.cancel")) {
      this.skip(wasSkipArmed);
    } else if (matchesKey(data, Key.left) && this.canLeave()) {
      this.open(this.index - 1);
    } else if (matchesKey(data, Key.right) && this.canLeave()) {
      if (isAnswered(state)) {
        this.open(this.index + 1);
      }
    } else if (matchesKey(data, Key.shift("enter")) || kb.matches(data, "tui.input.newLine")) {
      this.submit();
    } else if (kb.matches(data, "tui.select.confirm")) {
      this.confirm();
    } else if (kb.matches(data, "tui.select.up") || (data === "k" && !isOnNote(state))) {
      state.row = Math.max(0, state.row - 1);
    } else if (kb.matches(data, "tui.select.down") || (data === "j" && !isOnNote(state))) {
      state.row = Math.min(state.options.length, state.row + 1);
    } else if (isOnNote(state)) {
      editNote(state, data);
    }
  }

  render(width: number): string[] {
    const { state, theme } = this;
    const footer = this.isSkipArmed
      ? theme.fg("error", theme.bold("Press again to skip this question. The agent will decide it."))
      : this.hints();
    const skipped = state.status === "skipped" ? theme.fg("muted", " (skipped)") : "";
    return [
      ...this.border.render(width),
      "",
      ...new Text(theme.fg("accent", theme.bold(state.title)) + skipped, 1, 0).render(width),
      "",
      ...this.renderRows(width),
      "",
      ...new Text(footer, 1, 0).render(width),
      "",
      ...this.border.render(width),
    ];
  }

  private get state(): QuestionState {
    return this.states[this.index];
  }

  private open(index: number): void {
    this.index = Math.max(0, Math.min(index, this.states.length - 1));
    this.state.openedNote = this.state.note.getValue();
  }

  // While a note is being edited, the arrows move its text cursor.
  private canLeave(): boolean {
    const { state } = this;
    return !isOnNote(state) || state.note.getValue() === state.openedNote;
  }

  private skip(isConfirmed: boolean): void {
    if (!isConfirmed) {
      this.isSkipArmed = true;
      return;
    }
    this.state.picked.clear();
    this.finish("skipped");
  }

  private confirm(): void {
    const { state } = this;
    if (isOnNote(state) && !noteText(state)) {
      return;
    }
    if (state.isMulti) {
      togglePick(state);
      return;
    }
    state.picked = new Set([state.row]);
    this.finish("submitted");
  }

  private submit(): void {
    if (!this.state.isMulti) {
      this.confirm();
    } else if (this.state.picked.size > 0) {
      this.finish("submitted");
    }
  }

  // Every question before the current one is answered, so the last one ends the form.
  private finish(status: "submitted" | "skipped"): void {
    this.state.status = status;
    if (this.index === this.states.length - 1) {
      this.onDone(this.states.map(toAnswer));
      return;
    }
    this.open(this.index + 1);
  }

  private renderRows(width: number): string[] {
    const { state, theme } = this;
    const count = state.options.length + 1;
    const start = Math.max(0, Math.min(state.row - MAX_VISIBLE / 2, count - MAX_VISIBLE));
    const end = Math.min(start + MAX_VISIBLE, count);
    const lines: string[] = [];
    for (let row = start; row < end; row++) {
      lines.push(...(row === state.options.length ? this.renderNote(width) : this.renderOption(row, width)));
    }
    if (count > MAX_VISIBLE) {
      lines.push(...new Text(theme.fg("muted", `(${state.row + 1}/${count})`), 3, 0).render(width));
    }
    return lines;
  }

  private renderOption(row: number, width: number): string[] {
    const color = row === this.state.row ? "accent" : "text";
    const text = new Text(this.theme.fg(color, toLine(this.state.options[row])), 0, 0);
    return text
      .render(Math.max(1, width - ROW_PREFIX_WIDTH))
      .map((line, i) => (i === 0 ? this.rowPrefix(row) : " ".repeat(ROW_PREFIX_WIDTH)) + line);
  }

  private renderNote(width: number): string[] {
    const { state, theme } = this;
    const { note } = state;
    const noteWidth = Math.max(1, width - ROW_PREFIX_WIDTH);
    const prefix = this.rowPrefix(state.options.length);
    if (isOnNote(state)) {
      note.focused = this.focused;
      return note.render(noteWidth).map((line) => prefix + line);
    }
    const text = noteText(state) ? theme.fg("text", toLine(noteText(state))) : theme.fg("muted", NOTE_PLACEHOLDER);
    return [prefix + truncateToWidth(text, noteWidth)];
  }

  private rowPrefix(row: number): string {
    const { state, theme } = this;
    const cursor = row === state.row ? theme.fg("accent", "→") : " ";
    return ` ${cursor} ${theme.fg(state.picked.has(row) ? "accent" : "muted", marker(state, row))} `;
  }

  private hints(): string {
    const { state } = this;
    const hints = [rawKeyHint("↑↓", "navigate")];
    if (this.index > 0 && this.canLeave()) {
      hints.push(rawKeyHint("←", "previous"));
    }
    if (this.index < this.states.length - 1 && isAnswered(state) && this.canLeave()) {
      hints.push(rawKeyHint("→", "next"));
    }
    hints.push(keyHint("tui.select.confirm", state.isMulti ? "select" : "submit"));
    if (state.isMulti && state.picked.size > 0) {
      hints.push(rawKeyHint("shift+enter", "submit"));
    }
    hints.push(keyHint("tui.select.cancel", "skip"));
    return hints.join("  ");
  }
}

function isOnNote({ row, options }: QuestionState): boolean {
  return row === options.length;
}

function noteText({ note }: QuestionState): string {
  return note.getValue().trim();
}

function isAnswered({ status, picked }: QuestionState): boolean {
  return status === "skipped" || (status === "submitted" && picked.size > 0);
}

function marker(state: QuestionState, row: number): string {
  const { isMulti, picked, options } = state;
  if (isMulti) {
    return picked.has(row) ? "[x]" : "[ ]";
  }
  if (picked.has(row)) {
    return "(•)";
  }
  // A note that goes along with the picked option.
  const isAppended = row === options.length && picked.size > 0 && noteText(state) !== "";
  return isAppended ? "(+)" : "( )";
}

function togglePick(state: QuestionState): void {
  if (!state.picked.delete(state.row)) {
    state.picked.add(state.row);
  }
  reopenSkipped(state);
}

function editNote(state: QuestionState, data: string): void {
  const before = noteText(state);
  state.note.handleInput(data);
  const after = noteText(state);
  if (after === before) {
    return;
  }
  if (!after) {
    state.picked.delete(state.options.length);
  } else if (state.isMulti) {
    state.picked.add(state.options.length);
  }
  reopenSkipped(state);
}

function reopenSkipped(state: QuestionState): void {
  if (state.status === "skipped") {
    state.status = "open";
  }
}

function toAnswer(state: QuestionState): Answer | undefined {
  if (state.status === "skipped") {
    return undefined;
  }
  const hasNote = !state.isMulti || state.picked.has(state.options.length);
  return {
    picked: state.options.filter((_, row) => state.picked.has(row)),
    note: (hasNote && noteText(state)) || undefined,
  };
}

// One entry per question, undefined where the user skipped it.
export async function askInForm(
  questions: Question[],
  ctx: ExtensionContext,
  signal?: AbortSignal,
): Promise<(Answer | undefined)[]> {
  signal?.throwIfAborted();
  let close = () => {};
  try {
    const answers = await ctx.ui.custom<(Answer | undefined)[]>((_tui, theme, _keybindings, done) => {
      close = () => done([]);
      signal?.addEventListener("abort", close, { once: true });
      return new QuestionForm(questions, theme, done);
    });
    signal?.throwIfAborted();
    return answers;
  } finally {
    signal?.removeEventListener("abort", close);
  }
}
