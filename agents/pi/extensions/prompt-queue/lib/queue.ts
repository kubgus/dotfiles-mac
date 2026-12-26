// The order of the prompts, and the clock. One prompt is on the screen, the others wait behind it.
// The clock runs from when the first one was shown or from the last input. When it runs out, the
// user is away: every tool call that waits gets an error and its prompt stays, and so does every
// new one, until the next input. What does not wait for a tool call just keeps waiting. A screen
// has no clock, but it must not hold up the agent: behind it, the clock runs from when the first
// prompt was asked.
import { PromptUnanswered, type QueueOptions } from "../../shared/queued-prompt.ts";
import { formatAlreadyOpen, formatUnanswered } from "./texts.ts";

export interface Prompt<T> extends QueueOptions<T> {
  /** "screen": something the user opened, so nothing about it is unanswered. */
  kind: "question" | "permission" | "screen";
  /** A tool call waits for the answer, and can go on without it. */
  canReturn: boolean;
  /** The calls around that one, such as the script it is in. */
  parentIds: string[];
  /** pi's own dialog, which takes any key at once. */
  isStock: boolean;
  /** What the caller gets if it takes the prompt back before it was shown. */
  cancelled: T;
  show(entry: Entry): Promise<T>;
}

export interface Entry<T = unknown> {
  prompt: Prompt<T>;
  resolve(result: T): void;
  reject(reason: unknown): void;
  askedAt: number;
  isShown: boolean;
  /** The clock ran out on it. */
  isOverdue: boolean;
  /** Its tool call went on without the answer. */
  isReturned: boolean;
}

export interface QueueHost {
  clockMs: number;
  countdownMs: number;
  /** Shows a prompt, outside of whatever else is running. */
  show(entry: Entry): Promise<unknown>;
  /** The error is what the tool call gets. */
  onReturned(prompt: Prompt<unknown>, error: string): void;
  /** The result is undefined if the prompt failed. */
  onClosed(entry: Entry, result: unknown): void;
  refresh(): void;
}

export class PromptQueue {
  private readonly host: QueueHost;
  private entries: Entry[] = [];
  private isAway = false;
  private inputAt = 0;
  private shownAt = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(host: QueueHost) {
    this.host = host;
  }

  get head(): Entry | undefined {
    return this.entries[0];
  }

  get behind(): number {
    return Math.max(0, this.entries.length - 1);
  }

  get hasReturned(): boolean {
    return this.entries.some((entry) => entry.isReturned);
  }

  /** Until the agent goes on. Undefined if that is not near, or if nothing would go on. */
  get secondsLeft(): number | undefined {
    const left = this.timeLeft;
    const isWaiting = this.entries.some(({ prompt, isReturned }) => prompt.canReturn && !isReturned);
    if (left === undefined || left > this.host.countdownMs || !isWaiting) return undefined;
    return Math.max(1, Math.ceil(left / 1000));
  }

  add<T>(prompt: Prompt<T>): Promise<T> {
    if (prompt.signal?.aborted) return Promise.resolve(prompt.cancelled);
    return new Promise<T>((resolve, reject) => {
      const entry: Entry<T> = {
        prompt,
        resolve,
        reject,
        askedAt: Date.now(),
        isShown: false,
        isOverdue: false,
        isReturned: false,
      };
      // The list mixes result types, and each entry only ever gets results of its own.
      const listed = entry as unknown as Entry;
      if (prompt.canReturn && this.hasReturnedTwin(listed)) {
        this.giveUp(listed, formatAlreadyOpen(prompt.request));
        return;
      }
      this.entries.push(listed);
      prompt.signal?.addEventListener("abort", () => this.takeBack(listed), { once: true });
      this.showHead();
      if (this.isAway) this.expire(listed);
      this.tick();
    });
  }

  noteInput(): void {
    this.inputAt = Date.now();
    this.isAway = false;
    if (this.head) this.tick();
  }

  /** pi drops its dialogs at a reload and leaves their callers waiting. So does this. */
  dispose(): void {
    clearTimeout(this.timer);
    this.entries = [];
  }

  private get timeLeft(): number | undefined {
    const waiting = this.entries.find(({ prompt, isOverdue }) => prompt.kind !== "screen" && !isOverdue);
    if (!waiting) return undefined;
    const startedAt = this.head?.prompt.kind === "screen" ? waiting.askedAt : this.shownAt;
    return Math.max(startedAt, this.inputAt) + this.host.clockMs - Date.now();
  }

  /** Its late answer reaches the model, so the same prompt again would only ask twice. */
  private hasReturnedTwin(entry: Entry): boolean {
    return this.entries.some((other) => other !== entry && other.isReturned && other.prompt.key === entry.prompt.key);
  }

  private showHead(): void {
    const { head } = this;
    if (!head || head.isShown) return;
    head.isShown = true;
    this.shownAt = Date.now();
    this.host.show(head).then(
      (result) => this.close(head, result, () => head.resolve(result)),
      (err: unknown) => this.close(head, undefined, () => head.reject(err)),
    );
  }

  private close(entry: Entry, result: unknown, settle: () => void): void {
    if (!this.entries.includes(entry)) return;
    this.entries = this.entries.filter((other) => other !== entry);
    if (!entry.isReturned) settle();
    this.showHead();
    this.host.onClosed(entry, result);
    this.tick();
  }

  private takeBack(entry: Entry): void {
    if (entry.isShown || entry.isReturned || !this.entries.includes(entry)) return;
    this.entries = this.entries.filter((other) => other !== entry);
    entry.resolve(entry.prompt.cancelled);
    this.tick();
  }

  private expire(entry: Entry): void {
    if (entry.isOverdue || entry.prompt.kind === "screen") return;
    entry.isOverdue = true;
    entry.isReturned = entry.prompt.canReturn;
    entry.prompt.onUnanswered?.();
    if (!entry.isReturned) return;
    if (this.hasReturnedTwin(entry)) this.entries = this.entries.filter((other) => other !== entry);
    this.giveUp(entry, formatUnanswered(entry.prompt));
  }

  private giveUp({ prompt, reject }: Entry, error: string): void {
    this.host.onReturned(prompt, error);
    reject(new PromptUnanswered(error));
  }

  private tick(): void {
    clearTimeout(this.timer);
    const left = this.timeLeft;
    if (left !== undefined && left <= 0) {
      this.isAway = true;
      this.entries.forEach((entry) => this.expire(entry));
    } else if (left !== undefined) {
      const { countdownMs } = this.host;
      this.timer = setTimeout(() => this.tick(), left > countdownMs ? left - countdownMs : left % 1000 || 1000);
    }
    this.host.refresh();
  }
}
