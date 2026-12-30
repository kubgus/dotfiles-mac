// What an utterance means, and what of a reply is spoken. No I/O, so the tests reach all of it.
import { normalizeWords } from "./words.ts";
import type { Language } from "../config.ts";
import type { Delivery } from "./conversation.ts";

export type Command =
  | { kind: "quiet" | "abort" | "off" | "compact" }
  | { kind: "language"; language: Language }
  | { kind: "send"; text: string; delivery: Delivery };

const FIXED: Record<string, Command> = {
  quiet: { kind: "quiet" },
  ticho: { kind: "quiet" },
  zastav: { kind: "abort" },
  "be quiet": { kind: "quiet" },
  stop: { kind: "abort" },
  abort: { kind: "abort" },
  "cancel that": { kind: "abort" },
  "stop listening": { kind: "off" },
  "voice off": { kind: "off" },
  compact: { kind: "compact" },
  "compact the session": { kind: "compact" },
  "speak slovak": { kind: "language", language: "sk" },
  "dictate in slovak": { kind: "language", language: "sk" },
  "po slovensky": { kind: "language", language: "sk" },
  "speak english": { kind: "language", language: "en" },
  "switch to english": { kind: "language", language: "en" },
  "po anglicky": { kind: "language", language: "en" },
};

/** "slash snapshot mac" for /skill:snapshot-mac. Words after the name are its arguments. */
function findSlash(text: string, commands: string[]): string | undefined {
  const said = /^\W*(?:slash|command)\s+(.*)$/i.exec(text)?.[1];
  if (!said) return undefined;
  const words = said.split(/\s+/);
  for (let used = words.length; used > 0; used -= 1) {
    const name = normalizeWords(words.slice(0, used).join(" "));
    const command = commands.find((c) => normalizeWords(c.replace(/^skill:/, "")) === name);
    if (command) return [`/${command}`, ...words.slice(used)].join(" ");
  }
  return undefined;
}

// Only with a pause behind it, which the recognizer writes as a sign: "stop the server" is a task.
const REPLACE = /^\W*(?:stop|zastav)\s*[.,!;]\s*(.+)$/is;
const FOLLOW_UP = /^\W*(?:when|once|after) you(?:'re|’re| are) (?:done|finished)\b\W*(.+)$/is;

export function parseCommand(text: string, commands: string[]): Command {
  const fixed = FIXED[normalizeWords(text)];
  if (fixed) return fixed;
  const slash = findSlash(text, commands);
  if (slash) return { kind: "send", text: slash, delivery: "command" };
  const replacing = REPLACE.exec(text)?.[1];
  if (replacing) return { kind: "send", text: replacing, delivery: "replace" };
  const later = FOLLOW_UP.exec(text)?.[1];
  if (later) return { kind: "send", text: later, delivery: "followUp" };
  return { kind: "send", text, delivery: "steer" };
}

// The recognizer has no word "pi", so it also writes what sounds like it. A bare "buy" is too common.
const WAKE = /^\W*(?:(?:hey|hi|okay|ok|ahoj|hej)[\s,]+(?:pi|pie|py|buy|bye|pai|paj)|pi|pie)(?![\p{L}\p{N}])[\s,.:!?]*/iu;

/** What follows the wake word, or undefined if the words were not meant for pi. */
export function stripWakeWord(text: string): string | undefined {
  const wake = WAKE.exec(text);
  return wake ? text.slice(wake[0].length) : undefined;
}

// Stricter than the wake word, because the voice of pi itself can be in the text around it.
const INTERRUPTION = /^.*(?<![\p{L}\p{N}])(?:hey|ahoj|hej)[\s,]+(?:pi|pie|py|buy|bye|pai|paj)(?![\p{L}\p{N}])[\s,.:!?]*/isu;

/** What follows the last "hey pi" in words that were heard while pi spoke. */
export function findInterruption(text: string): string | undefined {
  const found = INTERRUPTION.exec(text);
  return found ? text.slice(found[0].length) : undefined;
}

/** Markdown as a listener wants it: no code blocks, addresses or signs. */
export function toSpeakable(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/^\s*\|.*$/gm, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/[`*_#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const SAY_LINE = /^\s*(?:\*\*)?Say:(?:\*\*)?\s*(.+)$/;

/** Picks the "Say:" lines out of a reply while it streams, each once. */
export class SayLines {
  private rest = "";

  take(delta: string): string[] {
    const lines = (this.rest + delta).split("\n");
    this.rest = lines.pop() ?? "";
    return lines.flatMap((line) => SAY_LINE.exec(line)?.[1] ?? []);
  }

  /** The reply ended, so the last line is whole. */
  end(): string[] {
    return this.take("\n");
  }
}

/** For a reply without a "Say:" line: how it begins. */
export function summarize(reply: string): string {
  return toSpeakable(reply).split(/(?<=[.!?])\s+/).slice(0, 2).join(" ");
}
