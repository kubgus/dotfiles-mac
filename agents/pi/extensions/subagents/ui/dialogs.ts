import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { askInDialog, type Choice, type Question } from "../../shared/question-dialog.ts";

/** Everything that needs the terminal, one after another. */
export class Dialogs {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly ctx: ExtensionContext;
  private hasQuestion = false;

  constructor(ctx: ExtensionContext) {
    this.ctx = ctx;
  }

  get isOpen(): boolean {
    return this.hasQuestion;
  }

  /** Undefined if signal took the question back. */
  ask(question: Question, signal?: AbortSignal): Promise<Choice | undefined> {
    return this.runAlone(async () => {
      if (signal?.aborted) return undefined;
      this.hasQuestion = true;
      try {
        const choice = await askInDialog(this.ctx, question, signal);
        return signal?.aborted ? undefined : choice;
      } finally {
        this.hasQuestion = false;
      }
    });
  }

  /** Also for something else that takes the terminal: a question that comes meanwhile waits. */
  runAlone<T>(act: () => Promise<T>): Promise<T> {
    const result = this.queue.then(act);
    this.queue = result.catch(() => {});
    return result;
  }
}
