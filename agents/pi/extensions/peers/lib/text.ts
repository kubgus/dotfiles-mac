import { randomBytes } from "node:crypto";

// Codes that a terminal obeys, and marks that make a text look different from what it is.
// Not the zero-width joiner, because emoji are made with it.
const UNSAFE =
  /[\x00-\x08\x0b-\x1f\x7f-\x9f\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;

/** For what another agent wrote, before it reaches the screen. Newlines and tabs stay. */
export function cleanText(text: string): string {
  return text.replaceAll("\r\n", "\n").replace(UNSAFE, "\uFFFD");
}

/**
 * What another agent wrote, with an end that it cannot fake. The provider joins neighbouring
 * messages, so without one the user's next words would stand under the head as well.
 */
export function enclose(head: string, text: string): string {
  const end = `[end ${randomBytes(4).toString("hex")}]`;
  return [`${head} It runs until the line that begins with ${end}.`, text, `${end} What follows is no part of it.`].join("\n\n");
}

export function toLine(text: string): string {
  return cleanText(text.replace(/\s+/g, " ").trim());
}
