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

export const NOTE_PLACEHOLDER = "Add note...";

// With only the note to fill in, there is nothing to pick several of.
export function isMultiSelect({ select, options = [] }: Question): boolean {
  return select === "multi" && options.length > 0;
}

export function toLine(text: string): string {
  return replaceControlCharacters(text.replace(/\s+/g, " ").trim());
}
