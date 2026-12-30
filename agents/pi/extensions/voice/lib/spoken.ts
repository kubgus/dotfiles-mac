// An open dialog as a conversation: what is read out, and what an utterance does to it.
//
// Trust boundary: a yes needs the whole request read out first, and then "allow" with a word
// picked for this one dialog, said alone. So a "yes" in a conversation, a video or a text that
// was planted to be read aloud approves nothing.
import { randomInt } from "node:crypto";

import type { OpenPermission, OpenPrompt, OpenQuestion } from "../../shared/open-prompts.ts";
import { matchOptions, normalizeWords } from "./words.ts";

export interface Spoken {
  say(): string;
  /** Takes what the user said. Returns what to say next. */
  hear(utterance: string): string;
}

// Longer than this, nobody follows it by ear.
const MAX_SPOKEN_CHARS = 400;
const CONFIRM_WORDS = ["river", "maple", "copper", "falcon", "harbor", "cedar", "lantern", "meadow"];

function speakPermission({ title, detail, approve, deny }: OpenPermission): Spoken {
  const canApprove = approve !== undefined && detail.length <= MAX_SPOKEN_CHARS;
  const word = CONFIRM_WORDS[randomInt(CONFIRM_WORDS.length)];
  const how = canApprove
    ? `Say "allow ${word}" to allow it, or "deny".`
    : 'It cannot be allowed by voice, so use the screen, or say "deny".';
  const say = () => `Permission needed. ${title} ${canApprove ? `${detail}. ` : ""}${how}`;
  return {
    say,
    hear(utterance) {
      const said = normalizeWords(utterance);
      if (said === "repeat") return say();
      if (deny && (said === "deny" || said === "no")) {
        deny();
        return "Denied.";
      }
      if (canApprove && said === `allow ${word}`) {
        approve();
        return "Allowed.";
      }
      return how;
    },
  };
}

/** With options, the user's own words need "note" in front, so that talk to someone else is no answer. */
function speakQuestion(question: OpenQuestion): Spoken {
  const say = () => {
    const { title, options, isMulti } = question.read();
    const listed = options.map((option, i) => `${i + 1}: ${option}.`);
    return [title, ...listed, ...(isMulti ? ["Pick any of them."] : [])].join(" ");
  };
  const answer = (picked: number[], note?: string) => (question.answer(picked, note) ? "Got it." : say());
  return {
    say,
    hear(utterance) {
      const { options, isMulti } = question.read();
      const said = normalizeWords(utterance);
      if (said === "repeat") return say();
      if (said === "cancel all questions") {
        question.cancel();
        return "Cancelled.";
      }
      if (said === "skip" || said === "you decide") return answer([]);
      const picked = matchOptions(utterance, options);
      if (picked.length > 0 && (isMulti || picked.length === 1)) return answer(picked);
      const note = options.length > 0 ? /^\W*note\b\W*(.+)$/i.exec(utterance)?.[1] : utterance;
      return note ? answer([], note) : "I did not catch that. Say the number, or note and your answer.";
    },
  };
}

// The same dialog keeps its confirm word.
const known = new WeakMap<OpenPrompt, Spoken>();

export function toSpoken(prompt: OpenPrompt): Spoken {
  const made = known.get(prompt) ?? (prompt.kind === "permission" ? speakPermission(prompt) : speakQuestion(prompt));
  known.set(prompt, made);
  return made;
}
