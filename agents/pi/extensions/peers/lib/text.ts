// Codes that a terminal obeys, and marks that make a text look different from what it is.
const UNSAFE = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** For what another agent wrote, before it reaches the screen. Newlines and tabs stay. */
export function cleanText(text: string): string {
  return text.replaceAll("\r\n", "\n").replace(UNSAFE, "\uFFFD");
}

export function toLine(text: string): string {
  return cleanText(text.replace(/\s+/g, " ").trim());
}
