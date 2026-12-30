// What April understands without a model, and what of a reply is spoken. No I/O.
import { normalizeWords } from "./words.ts";

export type Fixed = "stop" | "quiet" | "off" | "approve" | "deny";

const FIXED: Record<Fixed, string[]> = {
  stop: ["stop", "stop it", "stop that", "stop now", "zastav"],
  quiet: ["quiet", "be quiet", "stop talking", "shut up", "ticho"],
  off: ["turn off", "go to sleep", "stop listening", "vypni sa"],
  approve: ["approve", "approve it", "approved", "yes approve"],
  deny: ["deny", "deny it", "denied", "no deny"],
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

/** Without the words of her own sentence that the ear heard in front of what the user said. */
export function dropEcho(heard: string, own: string): string {
  const known = new Set(normalizeWords(own).split(" "));
  const words = heard.trim().split(/\s+/);
  const start = words.findIndex((word) => NAME.test(word) || !known.has(normalizeWords(word)));
  return start < 0 ? "" : words.slice(start).join(" ");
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

/** Without the model: how a text begins. */
export function summarize(reply: string): string {
  return splitSentences(toSpeakable(reply)).slice(0, 2).join(" ");
}
