// An open dialog as it is read out, and what the words of the user do to it.
//
// Trust boundary: a permission is never up to a model. It takes "approve", said alone, right after
// the whole request was read out, or with April's name. A request with that name in it is not
// approved by voice, because her own voice says it. What sounds the
// same as something else is not approved by voice: dots and dashes are read, and a text with
// other signs or letters needs the keyboard.
import type { OpenPermission, OpenPrompt, OpenQuestion } from "../../shared/open-prompts.ts";
import { findFixed } from "./phrases.ts";
import type { Reading } from "./router.ts";
import { matchOptions, normalizeWords } from "./words.ts";

// Longer than this, nobody follows it by ear.
const MAX_SPOKEN_CHARS = 300;
const SPOKEN_SIGNS: Record<string, string> = { ".": " dot ", "-": " dash ", "/": " slash ", _: " underscore ", ":": " colon ", "?": " question mark ", "=": " equals ", "&": " and ", "@": " at " };

export type Read = (words: string, title: string, options: string[]) => Promise<Reading>;

function canApprove({ approve, title, detail }: OpenPermission): boolean {
  return approve !== undefined && detail.length <= MAX_SPOKEN_CHARS && !/apr[ií]l/i.test(`${title} ${detail}`) && /^[A-Za-z0-9 ,.\-/_:?=&@]*$/.test(detail);
}

/** A sign between two letters is a part of a name. At the end of a word it is only a pause. */
function spellSigns(detail: string): string {
  return detail.replace(/^https:\/\//, "").replace(/[.\-/_:?=&@](?=\S)/g, (sign) => SPOKEN_SIGNS[sign]);
}

export function describePrompt(prompt: OpenPrompt): string {
  if (prompt.kind === "permission") {
    return canApprove(prompt)
      ? `Permission needed. ${prompt.title} ${spellSigns(prompt.detail)}. Approve, or deny?`
      : `Permission needed. ${prompt.title} Please look at the screen for this one, or say deny.`;
  }
  const { title, options, isMulti } = prompt.read();
  return [title, ...options.map((option, i) => `${i + 1}: ${option}.`), ...(isMulti ? ["You can pick several."] : [])].join(" ");
}

function answerPermission(prompt: OpenPermission, words: string): string {
  const fixed = findFixed(words);
  if (fixed === "deny" && prompt.deny) {
    prompt.deny();
    return "Denied.";
  }
  if (fixed === "approve" && canApprove(prompt)) {
    prompt.approve?.();
    return "Approved.";
  }
  return canApprove(prompt) ? `I heard "${words}". Say April, approve, or April, deny.` : "This one needs the keyboard. Or say April, deny.";
}

async function answerQuestion(prompt: OpenQuestion, words: string, read: Read): Promise<string> {
  const { title, options, isMulti } = prompt.read();
  if (/^(repeat|say (it|that) again)$/.test(normalizeWords(words))) return describePrompt(prompt);
  const matched = matchOptions(words, options);
  const reading: Reading =
    matched.length > 0 ? { kind: "answer", picked: matched, hasNote: false } : await read(words, title, options);
  switch (reading.kind) {
    case "repeat":
      return describePrompt(prompt);
    case "cancel":
      prompt.cancel();
      return "Okay, I left it.";
    case "skip":
      prompt.answer([]);
      return "Okay.";
    case "unclear":
      return `I heard "${words}". Say April, and which one you mean.`;
    default:
      if (!isMulti && reading.picked.length > 1) return "Only one of them, please.";
      prompt.answer(reading.picked, reading.hasNote ? words : undefined);
      return "Got it.";
  }
}

/** Returns what to say next. */
export async function answerPrompt(prompt: OpenPrompt, words: string, read: Read): Promise<string> {
  return prompt.kind === "permission" ? answerPermission(prompt, words) : answerQuestion(prompt, words, read);
}
