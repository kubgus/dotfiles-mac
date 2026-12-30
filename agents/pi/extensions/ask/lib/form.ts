// Every question of one ask call in a single dialog. ctx.ui.select and ctx.ui.input take
// no arrow keys and no markers, so this needs a component of its own.
//
// The last row of each question is the note, a text field that is live while the cursor
// is on it. What the rows show is what the agent gets, so a change to an answered question
// counts at once. An answered question stays answered: only the latest one stops the right
// arrow, and erasing a note that is the whole answer stops both until a new one is submitted.
// A note typed on a skipped question replaces the skip. In a note, left and right move the
// text cursor, and change the question only from the end of the text they point at.
//
// The form can open while the user types a message. Until the first pause, no key counts.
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

import { offerPrompt } from "../../shared/open-prompts.ts";
import { DECLINED_ANSWER, type QueueOptions } from "../../shared/queued-prompt.ts";
import { TypingGuard } from "../../shared/typing-guard.ts";
import {
  type Answer,
  formatAnswers,
  formatQuestions,
  isMultiSelect,
  NOTE_PLACEHOLDER,
  type Question,
  toLine,
} from "./question.ts";

const MAX_VISIBLE = 10;
// The space at the edge, the cursor and the marker, as in " → (*) ".
const ROW_PREFIX_WIDTH = 7;
const SKIP_WARNING = "Press enter again to let the agent decide";

interface QuestionState {
  title: string;
  options: string[];
  isMulti: boolean;
  // Rows, where the one behind the last option is the note.
  picked: Set<number>;
  note: Input;
  row: number;
}

export class QuestionForm implements Component, Focusable {
  focused = false;
  private readonly states: QuestionState[];
  private readonly theme: Theme;
  private readonly onDone: (answers: Answer[] | undefined) => void;
  private readonly border = new DynamicBorder();
  private readonly skipWarning: Input;
  private readonly guard = new TypingGuard();
  private isReady = false;
  private index = 0;
  // The first question without an answer.
  private latest = 0;
  // What a second press of the same key does.
  private armed: "cancel" | "skip" | undefined;

  // onDone gets undefined when the user cancels.
  constructor(questions: Question[], theme: Theme, onDone: (answers: Answer[] | undefined) => void) {
    this.theme = theme;
    this.onDone = onDone;
    this.skipWarning = new Input({
      prompt: "",
      placeholder: SKIP_WARNING,
      placeholderStyle: (text) => theme.fg("warning", text),
    });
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
      row: 0,
    }));
  }

  /** pi also calls it when a dialog that covered this one has closed. */
  invalidate(): void {
    this.guard.restart();
    this.isReady = false;
  }

  handleInput(data: string): void {
    this.isReady ||= !this.guard.isActive;
    if (!this.isReady) {
      this.guard.restart();
      return;
    }
    const kb = getKeybindings();
    const { state } = this;
    const { armed } = this;
    this.armed = undefined;

    if (kb.matches(data, "tui.select.cancel")) {
      this.cancel(armed === "cancel");
    } else if (matchesKey(data, Key.left) && this.canLeave(Key.left)) {
      this.open(this.index - 1);
    } else if (matchesKey(data, Key.right) && this.canLeave(Key.right)) {
      this.open(Math.min(this.index + 1, this.latest));
    } else if (matchesKey(data, Key.shift("enter")) || kb.matches(data, "tui.input.newLine")) {
      this.submit(armed === "skip");
    } else if (kb.matches(data, "tui.select.confirm")) {
      if (state.isMulti) {
        togglePick(state);
      } else {
        this.submit(armed === "skip");
      }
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
    const footer =
      this.armed === "cancel"
        ? theme.fg("error", theme.bold("Press again to cancel all questions. No answer is sent."))
        : this.hints();
    const isSkipped = this.isPassed() && !state.isMulti && state.picked.size === 0 && !noteText(state);
    const skipped = isSkipped ? theme.fg("muted", " (skipped)") : "";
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

  /** The question that waits, for an answer that does not come from keys: see shared/open-prompts.ts. */
  read(): { title: string; options: string[]; isMulti: boolean } {
    const { title, options, isMulti } = this.state;
    return { title, options: options.map(toLine), isMulti };
  }

  answer(picked: number[], note?: string): boolean {
    const { state } = this;
    const isSkip = picked.length === 0 && note === undefined;
    // What the user typed next to an option stays, as with keys.
    if (isSkip || note !== undefined) state.note.setValue(note ?? "");
    state.picked = new Set(picked);
    if (state.isMulti && noteText(state)) state.picked.add(state.options.length);
    // A single select takes its pick from the row, and a skip is the note with nothing in it.
    state.row = picked[0] ?? state.options.length;
    const isLast = this.index === this.states.length - 1;
    this.submit(true);
    return isLast;
  }

  private get state(): QuestionState {
    return this.states[this.index];
  }

  private open(index: number): void {
    this.index = Math.max(0, index);
  }

  // Whether the open question already has an answer.
  private isPassed(): boolean {
    return this.index < this.latest;
  }

  // Whether this arrow changes the question instead of moving in the note.
  private canLeave(arrow: "left" | "right"): boolean {
    const { state } = this;
    if (isNoteErased(state)) {
      return false;
    }
    if (!isOnNote(state) || !noteText(state)) {
      return true;
    }
    // Input has no getter for its cursor.
    const cursor = state.note["cursor"];
    return cursor === (arrow === Key.left ? 0 : state.note.getValue().length);
  }

  private cancel(isConfirmed: boolean): void {
    if (isConfirmed) {
      this.onDone(undefined);
    } else {
      this.armed = "cancel";
    }
  }

  private submit(isSkipConfirmed: boolean): void {
    const { state } = this;
    if (!state.isMulti) {
      const isSkip = isOnNote(state) && !noteText(state);
      if (isSkip && !isSkipConfirmed) {
        this.armed = "skip";
        return;
      }
      state.picked = new Set(isSkip ? [] : [state.row]);
    }
    if (this.index === this.states.length - 1) {
      this.onDone(this.states.map(toAnswer));
      return;
    }
    this.latest = Math.max(this.latest, this.index + 1);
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
      const field = this.armed === "skip" ? this.skipWarning : note;
      field.focused = this.focused;
      return field.render(noteWidth).map((line) => prefix + line);
    }
    const text = noteText(state) ? theme.fg("text", toLine(noteText(state))) : theme.fg("muted", NOTE_PLACEHOLDER);
    return [prefix + truncateToWidth(text, noteWidth)];
  }

  private rowPrefix(row: number): string {
    const { state, theme } = this;
    const cursor = row === state.row ? theme.fg("accent", "→") : " ";
    const isPicked =
      (state.picked.has(row) && !(row === state.options.length && isNoteErased(state))) ||
      (row === state.options.length && this.isPassed() && isNoteAlone(state));
    return ` ${cursor} ${theme.fg(isPicked ? "accent" : "muted", marker(state, row, isPicked))} `;
  }

  private hints(): string {
    const { state } = this;
    const hints = [rawKeyHint("↑↓", "navigate")];
    if (this.index > 0 && this.canLeave(Key.left)) {
      hints.push(rawKeyHint("←", "previous"));
    }
    if (this.index < this.latest && this.canLeave(Key.right)) {
      hints.push(rawKeyHint("→", "next"));
    }
    hints.push(keyHint("tui.select.confirm", state.isMulti ? "select" : "submit"));
    if (state.isMulti) {
      hints.push(rawKeyHint("shift+enter", "submit"));
    }
    hints.push(keyHint("tui.select.cancel", "cancel"));
    return hints.join("  ");
  }
}

function isOnNote({ row, options }: QuestionState): boolean {
  return row === options.length;
}

function noteText({ note }: QuestionState): string {
  return note.getValue().trim();
}

// The note was the picked row, and nothing is left in it.
function isNoteErased(state: QuestionState): boolean {
  return state.picked.has(state.options.length) && !noteText(state);
}

// A single select note with no option behind it. On an answered question it is the answer.
function isNoteAlone(state: QuestionState): boolean {
  return !state.isMulti && state.picked.size === 0 && noteText(state) !== "";
}

function marker(state: QuestionState, row: number, isPicked: boolean): string {
  const { isMulti, picked, options } = state;
  if (isMulti) {
    return isPicked ? "[x]" : "[ ]";
  }
  if (isPicked) {
    return "(*)";
  }
  // A note that goes along with the picked option, or with the one that enter would pick.
  const hasOption = picked.size > 0 || !isOnNote(state);
  const isAppended = row === options.length && hasOption && noteText(state) !== "";
  return isAppended ? "(+)" : "( )";
}

function togglePick(state: QuestionState): void {
  if (isOnNote(state) && !noteText(state)) {
    return;
  }
  if (!state.picked.delete(state.row)) {
    state.picked.add(state.row);
  }
}

function editNote(state: QuestionState, data: string): void {
  const before = noteText(state);
  state.note.handleInput(data);
  const after = noteText(state);
  if (!state.isMulti || after === before) {
    return;
  }
  if (after) {
    state.picked.add(state.options.length);
  } else {
    state.picked.delete(state.options.length);
  }
}

function toAnswer(state: QuestionState): Answer {
  const picked = state.options.filter((_, row) => state.picked.has(row));
  const note = noteText(state);
  if (state.picked.has(state.options.length) || isNoteAlone(state)) {
    return { picked, custom: note };
  }
  if (state.isMulti) {
    return { picked };
  }
  if (picked.length === 0) {
    return { picked, skipped: true };
  }
  return note ? { picked, comment: note } : { picked };
}

// One answer per question, or undefined when the user cancelled.
export async function askInForm(
  questions: Question[],
  ctx: ExtensionContext,
  signal?: AbortSignal,
): Promise<Answer[] | undefined> {
  signal?.throwIfAborted();
  let close = () => {};
  // The form can outlive the call, and then the signal of the call must not close it.
  let isCallOpen = true;
  const queue: QueueOptions<Answer[] | undefined> = {
    request: formatQuestions(questions),
    key: JSON.stringify(questions),
    signal,
    describe: (answers) =>
      answers
        ? { verdict: "answered", text: formatAnswers(questions, answers) }
        : { verdict: "declined", text: questions.map(({ question }) => `Q: ${question}\n${DECLINED_ANSWER}`).join("\n\n") },
  };
  // Pi reports this to the terminal, and Rex marks the tab and the session with it.
  const blocked = { kind: "question" as const, message: toLine(questions[0].question) };
  try {
    const answers = await ctx.ui.custom<Answer[] | undefined>(
      (tui, theme, _keybindings, done) => {
        let withdraw = () => {};
        const finish = (answers: Answer[] | undefined) => {
          withdraw();
          done(answers);
        };
        close = () => finish(undefined);
        if (isCallOpen) signal?.addEventListener("abort", close, { once: true });
        const form = new QuestionForm(questions, theme, finish);
        withdraw = offerPrompt({
          kind: "question",
          read: () => form.read(),
          answer: (picked, note) => {
            const isLast = form.answer(picked, note);
            tui.requestRender();
            return isLast;
          },
          cancel: () => finish(undefined),
        });
        return form;
      },
      { blocked, queue } as { blocked: typeof blocked },
    );
    signal?.throwIfAborted();
    return answers;
  } finally {
    isCallOpen = false;
    signal?.removeEventListener("abort", close);
  }
}
