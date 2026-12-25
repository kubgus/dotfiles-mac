import { replaceControlCharacters } from "@earendil-works/pi-tui";

export interface Question {
  question: string;
  options?: string[];
  select: "single" | "multi";
}

// At least one of the two is there. A skipped question has no Answer at all.
export interface Answer {
  picked: string[];
  note?: string;
}

export const NOTE_PLACEHOLDER = "add note";

// With only the note to fill in, there is nothing to pick several of.
export function isMultiSelect({ select, options = [] }: Question): boolean {
  return select === "multi" && options.length > 0;
}

export function toLine(text: string): string {
  return replaceControlCharacters(text.replace(/\s+/g, " ").trim());
}
