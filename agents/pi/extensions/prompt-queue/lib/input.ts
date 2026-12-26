// Whether a chunk from the terminal is something the user did. Any key, paste, click and scroll
// counts. The terminal also writes by itself: focus changes, answers to pi's questions, and the
// mouse that only moves. Not seen: a report that arrives in two chunks counts as input.
const REPORTS = new RegExp(
  [
    "\\x1b\\[[IO]", // focus
    "\\x1b\\[<(?:35|39|43|47|51|55|59|63);\\d+;\\d+[Mm]", // the mouse moves without a button
    "\\x1b\\[[?>=][\\d;:]*[$ ]?[a-zA-Z]", // modes, device, keyboard protocol, colour scheme
    "\\x1b\\[\\d+;\\d+R", // cursor position
    "\\x1b\\[\\d+(?:;\\d+)*t", // size of a cell or the window
    "\\x1b\\[[\\d;:]*:3(?:;[\\d:]*)?[a-zA-Z~]", // a key goes up
    "\\x1b[\\]P_^][^\\x07\\x1b]*(?:\\x07|\\x1b\\\\)", // colours, version, images
  ].join("|"),
  "g",
);

export function isUserInput(chunk: string): boolean {
  return chunk.replace(REPORTS, "") !== "";
}
