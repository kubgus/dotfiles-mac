// One question at a time through the stock dialogs, for RPC mode, which has no ctx.ui.custom.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters } from "@earendil-works/pi-tui";

export interface Question {
  question: string;
  options?: string[];
}

export const OWN_ANSWER = "Something else...";

export function toLine(text: string): string {
  return replaceControlCharacters(text.replace(/\s+/g, " ").trim());
}

// One entry per question, undefined where the user skipped it with escape.
export async function askInDialogs(
  questions: Question[],
  ctx: ExtensionContext,
  signal?: AbortSignal,
): Promise<(string | undefined)[]> {
  const answers: (string | undefined)[] = [];
  for (const [i, question] of questions.entries()) {
    const progress = questions.length > 1 ? `(${i + 1}/${questions.length}) ` : "";
    answers.push(await askQuestion(question, progress, ctx, signal));
    signal?.throwIfAborted();
  }
  return answers;
}

async function askQuestion(
  { question, options = [] }: Question,
  progress: string,
  ctx: ExtensionContext,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const title = progress + toLine(question);
  const type = async () => (await ctx.ui.input(title, undefined, { signal }))?.trim() || undefined;
  if (options.length === 0) return type();

  // Numbered, so that two options with the same text stay apart.
  const rows = [...options, OWN_ANSWER].map((option, i) => `${i + 1}. ${toLine(option)}`);
  while (true) {
    const row = await ctx.ui.select(title, rows, { signal });
    if (row === undefined) return undefined;
    const picked = options[rows.indexOf(row)];
    if (picked !== undefined) return picked;
    // Escape while typing goes back to the options.
    const typed = await type();
    if (typed) return typed;
  }
}
