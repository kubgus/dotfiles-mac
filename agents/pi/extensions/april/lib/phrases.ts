// What April understands without a model, and what of a reply is spoken. No I/O.
import type { Language } from "../config.ts";
import type { Microphone } from "./listener.ts";
import { normalizeWords } from "./words.ts";

export type Fixed = "stop" | "quiet" | "off" | "approve" | "deny" | Microphone | Language;

const FIXED: Record<Fixed, string[]> = {
  stop: ["stop", "stop it", "stop that", "stop now", "zastav"],
  quiet: ["quiet", "be quiet", "stop talking", "shut up", "ticho"],
  off: ["turn off", "go to sleep", "stop listening", "vypni sa"],
  approve: ["approve", "approve it", "approved", "yes approve"],
  deny: ["deny", "deny it", "denied", "no deny"],
  headphones: ["use my headphones", "use the headphones", "switch to my headphones", "listen through my headphones"],
  mac: ["use the mac", "use the mac microphone", "use my mac", "switch back to the mac", "switch to the mac microphone"],
  sk: ["speak slovak", "listen in slovak", "po slovensky"],
  en: ["speak english", "listen in english", "po anglicky"],
};

/** Only if nothing else was said: "stop the server" is a task. */
export function findFixed(words: string): Fixed | undefined {
  const said = normalizeWords(words);
  return (Object.keys(FIXED) as Fixed[]).find((kind) => FIXED[kind].includes(said));
}

const NAME = /(?<![\p{L}\p{N}])(?:(?:hey|hi|ok|okay|ahoj|hej)[\s,]+)?apr[ií]l(?![\p{L}\p{N}])[\s,.:!?]*/iu;

/** The words without the name. With an echo of April in front, only what follows the name. */
export function stripName(text: string, hasEcho: boolean): string {
  const name = NAME.exec(text);
  if (!name) return text.trim();
  const after = text.slice(name.index + name[0].length);
  return (hasEcho ? after : text.slice(0, name.index) + after).trim();
}

/** Without a model: a name at the start or the end is how one calls somebody. */
export function isCalled(text: string): boolean {
  const name = NAME.exec(text);
  return name !== null && (name.index === 0 || name.index + name[0].length === text.length);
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

export function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).filter(Boolean);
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
  return splitSentences(toSpeakable(reply)).slice(0, 2).join(" ");
}
