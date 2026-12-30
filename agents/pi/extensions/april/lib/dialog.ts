// The open dialog of a session, for April.
//
// Trust boundary: a permission is never up to a model. It is read out word for word, and takes
// "approve", said alone, right after that or with April's name. A request with that name in it is
// not approved by voice, because her own voice says it. Nor is what sounds the same as something
// else: dots and dashes are read, and a text with other signs or letters needs the keyboard.
import type { OpenPermission, OpenPrompt } from "../../shared/open-prompts.ts";
import type { Answer, SessionState } from "./types.ts";

// Longer than this, nobody follows it by ear.
const MAX_SPOKEN_CHARS = 300;
const SPOKEN_SIGNS: Record<string, string> = {
  ".": " dot ",
  "-": " dash ",
  "/": " slash ",
  _: " underscore ",
  ":": " colon ",
  "?": " question mark ",
  "=": " equals ",
  "&": " and ",
  "@": " at ",
};

function canApprove({ approve, title, detail }: OpenPermission): boolean {
  const hasName = /apr[ií]l/i.test(`${title} ${detail}`);
  return approve !== undefined && !hasName && detail.length <= MAX_SPOKEN_CHARS && /^[A-Za-z0-9 ,.\-/_:?=&@]*$/.test(detail);
}

/** A sign between two letters is a part of a name. At the end of a word it is only a pause. */
function spellSigns(detail: string): string {
  return detail.replace(/^https:\/\//, "").replace(/[.\-/_:?=&@](?=\S)/g, (sign) => SPOKEN_SIGNS[sign]);
}

export function describePrompt(prompt: OpenPrompt): Omit<NonNullable<SessionState["prompt"]>, "id"> {
  if (prompt.kind === "question") return { question: prompt.read() };
  return {
    say: canApprove(prompt)
      ? `Permission needed. ${prompt.title} ${spellSigns(prompt.detail)}. Approve, or deny?`
      : `Permission needed. ${prompt.title} Please look at the screen for this one, or say deny.`,
  };
}

/** Returns what to say about it. */
export function decidePermission(prompt: OpenPermission, decision: "approve" | "deny"): string {
  if (decision === "deny" && prompt.deny) {
    prompt.deny();
    return "Denied.";
  }
  if (decision === "approve" && canApprove(prompt)) {
    prompt.approve?.();
    return "Approved.";
  }
  return "This one needs the keyboard.";
}

/** Undefined if the answer fits the question. */
export function findFault({ picked, isCancel }: Answer, question: SessionState["prompt"] & object): string | undefined {
  if (!question.question) return "that is a permission, and only the user decides it, with the word approve or deny";
  const { options, isMulti } = question.question;
  if (isCancel) return undefined;
  if (picked.some((i) => !Number.isInteger(i) || i < 0 || i >= options.length)) return `there are only the options 1 to ${options.length}`;
  return !isMulti && picked.length > 1 ? "it takes only one option" : undefined;
}
