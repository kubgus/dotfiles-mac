// One question at a time through the stock dialogs, for RPC mode, which has no ctx.ui.custom.
// A single select takes an option or a note here, not both.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { type Answer, isMultiSelect, NOTE_PLACEHOLDER, type Question, toLine } from "./question.ts";

const SUBMIT = "Submit";

// One answer per question, or undefined when the user cancelled one of them.
export async function askInDialogs(
  questions: Question[],
  ctx: ExtensionContext,
  signal?: AbortSignal,
): Promise<Answer[] | undefined> {
  const answers: Answer[] = [];
  for (const [i, question] of questions.entries()) {
    const progress = questions.length > 1 ? `(${i + 1}/${questions.length}) ` : "";
    const title = progress + toLine(question.question);
    const ask = isMultiSelect(question) ? askMulti : askSingle;
    const answer = await ask(title, question.options ?? [], ctx, signal);
    signal?.throwIfAborted();
    if (!answer) return undefined;
    answers.push(answer);
  }
  return answers;
}

async function askSingle(
  title: string,
  options: string[],
  ctx: ExtensionContext,
  signal?: AbortSignal,
): Promise<Answer | undefined> {
  // Numbered, so that two options with the same text stay apart.
  const rows = [...options, NOTE_PLACEHOLDER].map((option, i) => `${i + 1}. ${toLine(option)}`);
  while (true) {
    const row = options.length > 0 ? await ctx.ui.select(title, rows, { signal }) : rows[0];
    if (row === undefined) return undefined;
    const option = options[rows.indexOf(row)];
    if (option !== undefined) return { picked: [option] };
    const note = (await ctx.ui.input(title, undefined, { signal }))?.trim();
    if (note) return { picked: [], custom: note };
    if (note === "") return { picked: [], skipped: true };
    // Escape while typing goes back to the options.
    if (options.length === 0) return undefined;
  }
}

async function askMulti(
  title: string,
  options: string[],
  ctx: ExtensionContext,
  signal?: AbortSignal,
): Promise<Answer | undefined> {
  const picked = new Set<number>();
  let note = "";
  while (true) {
    const rows = options.map((option, i) => `[${picked.has(i) ? "x" : " "}] ${i + 1}. ${toLine(option)}`);
    const noteRow = note ? `[x] ${toLine(note)}` : `[ ] ${NOTE_PLACEHOLDER}`;
    const row = await ctx.ui.select(title, [...rows, noteRow, SUBMIT], { signal });
    if (row === undefined) return undefined;
    const index = rows.indexOf(row);
    if (index >= 0) {
      toggle(picked, index);
    } else if (row === noteRow) {
      note = (await ctx.ui.input(title, undefined, { signal }))?.trim() ?? note;
    } else {
      const answer = { picked: options.filter((_, i) => picked.has(i)) };
      return note ? { ...answer, custom: note } : answer;
    }
  }
}

function toggle(picked: Set<number>, row: number): void {
  if (!picked.delete(row)) {
    picked.add(row);
  }
}
