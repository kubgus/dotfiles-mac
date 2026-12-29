// What a dialog of these extensions can tell the prompt queue about itself, and the texts for the
// model that both sides write. Without the queue pi ignores the extra option, and all of it works
// as pi does it.
import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";

/** What a result means. "closed" is for a prompt whose result nobody can read. */
export type Verdict = "answered" | "declined" | "allowed" | "denied" | "closed";

/** Goes into the options of ctx.ui.custom as "queue". */
export interface QueueOptions<T> {
  /** For the model: "Q: <question>", or "<tool>: <what it wants to do>". */
  request: string;
  /** All that the user is asked. Two prompts with the same key ask the same thing. */
  key: string;
  /** Of the call that asks. It takes a prompt back that is not on the screen yet. */
  signal?: AbortSignal;
  /** The clock ran out. For a prompt of a tool call, a result from now on is late. */
  onUnanswered?(): void;
  /** The team member that asks. It keeps waiting after the clock. */
  waitingMember?: string;
  /**
   * The result is undefined if the prompt was closed without one. "also" is what a yes allows
   * beyond this request, for the model to read.
   */
  describe(result: T | undefined): { verdict: Verdict; text?: string; also?: string };
  /** Lets a late yes answer the next prompt with the same key, once. */
  pass?: { tool: string; toReplay(result: T): T };
}

/** A tool call gets it in place of an answer. Checked by name: each extension has its own copy of this module. */
export class PromptUnanswered extends Error {
  override name = "PromptUnanswered";
}

type RunExclusive = <T>(act: () => Promise<T>) => Promise<T>;
const RUN_EXCLUSIVE = Symbol.for("prompt-queue.run-exclusive");

export function offerExclusive(ui: ExtensionUIContext, run: RunExclusive): void {
  Object.assign(ui, { [RUN_EXCLUSIVE]: run });
}

/** Runs something that takes the terminal in the place of one prompt. Undefined without the queue. */
export function findExclusive(ui: ExtensionUIContext): RunExclusive | undefined {
  return (ui as { [RUN_EXCLUSIVE]?: RunExclusive })[RUN_EXCLUSIVE];
}

/** Stands where an answer would, in a message with several. */
export const DECLINED_ANSWER = "A: (the user chose not to answer: do not decide it yourself)";

export function formatDeclined(request: string): string {
  return (
    `The user saw this and chose not to answer:\n${request}\n` +
    "Do not choose an answer yourself, and do not ask it again. What you do next is up to you: work that does not " +
    "depend on the answer can go on."
  );
}

export function formatDenied(request: string): string {
  return (
    `The user said no to this request:\n${request}\n` +
    "Nothing was run. Do not try it again, and do not reach the same result another way, unless the user asks for it."
  );
}
