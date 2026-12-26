import { replaceControlCharacters } from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";

export interface Question {
  question: string;
  options?: string[];
  select: "single" | "multi";
}

export const ANSWER_SCHEMA = Type.Object({
  picked: Type.Array(Type.String(), { description: "The picked options, word for word" }),
  custom: Type.Optional(Type.String({ description: "An answer the user typed, instead of the options or next to them" })),
  comment: Type.Optional(Type.String({ description: "What the user added to the option they picked in a single select" })),
  skipped: Type.Optional(
    Type.Literal(true, { description: "The user left this one to you: decide, and say what you chose" }),
  ),
});

export type Answer = Static<typeof ANSWER_SCHEMA>;

const NONE = "(none of them)";
const SKIPPED = "(skipped: decide this yourself, and say what you chose)";

export const NOTE_PLACEHOLDER = "Add note...";

// With only the note to fill in, there is nothing to pick several of.
export function isMultiSelect({ select, options = [] }: Question): boolean {
  return select === "multi" && options.length > 0;
}

export function toLine(text: string): string {
  return replaceControlCharacters(text.replace(/\s+/g, " ").trim());
}

function formatAnswer({ question }: Question, { picked, custom, comment, skipped }: Answer): string {
  const lines = picked.map((option) => `A: ${option}`);
  if (custom) {
    lines.push(`Own answer: ${custom}`);
  }
  if (comment) {
    lines.push(`Comment: ${comment}`);
  }
  if (lines.length === 0) {
    lines.push(`A: ${skipped ? SKIPPED : NONE}`);
  }
  return [`Q: ${question}`, ...lines].join("\n");
}

export function formatAnswers(questions: Question[], answers: Answer[]): string {
  return questions.map((question, i) => formatAnswer(question, answers[i])).join("\n\n");
}

export function formatQuestions(questions: Question[]): string {
  return questions.map(({ question }) => `Q: ${question}`).join("\n");
}
