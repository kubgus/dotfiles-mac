import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { askInDialog, type Choice, type Question, type Waiting } from "../../shared/question-dialog.ts";
import { findExclusive } from "../../shared/queued-prompt.ts";

/** Everything that needs the terminal, one after another. The prompt queue does that, if it is there. */
export class Dialogs {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly ctx: ExtensionContext;

  constructor(ctx: ExtensionContext) {
    this.ctx = ctx;
  }

  /** Undefined if signal took the question back. */
  async ask(question: Question, signal?: AbortSignal, waiting?: Waiting): Promise<Choice | undefined> {
    const act = () => askInDialog(this.ctx, question, signal, waiting);
    const choice = await (findExclusive(this.ctx.ui) ? act() : this.takeTurn(act));
    return signal?.aborted ? undefined : choice;
  }

  /** Also for something else that takes the terminal: a question that comes meanwhile waits. */
  runAlone<T>(act: () => Promise<T>): Promise<T> {
    const runExclusive = findExclusive(this.ctx.ui);
    return runExclusive ? runExclusive(act) : this.takeTurn(act);
  }

  private takeTurn<T>(act: () => Promise<T>): Promise<T> {
    const result = this.queue.then(act);
    this.queue = result.catch(() => {});
    return result;
  }
}
