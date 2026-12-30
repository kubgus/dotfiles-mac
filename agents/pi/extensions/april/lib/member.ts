// April's hand in one session of pi: tells the leader what goes on here, gives its words to the
// agent and to the open dialog. All that touches pi is here and in index.ts.
import { homedir } from "node:os";
import { basename } from "node:path";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { findPrompt, type OpenPrompt } from "../../shared/open-prompts.ts";
import { LOCAL_PROVIDER } from "../config.ts";
import { runCommand } from "./commands.ts";
import { answerPrompt, describePrompt } from "./dialog.ts";
import { readAnswer, type Reading } from "./router.ts";
import type { Down, SessionState, Up } from "./types.ts";

const MAX_LINE_CHARS = 200;
const MAX_ASKED = 8;
const MAX_ASKED_CHARS = 110;

function toLine(text: string, max = MAX_LINE_CHARS): string {
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

/** From before April was on, or before a reload. */
function readAsked(ctx: ExtensionContext): string[] {
  const texts = ctx.sessionManager.getBranch().flatMap((entry) => {
    if (entry.type !== "message" || entry.message.role !== "user") return [];
    const { content } = entry.message;
    return typeof content === "string" ? [content] : [content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ")];
  });
  return texts.slice(-MAX_ASKED).reverse().map((text) => toLine(text, MAX_ASKED_CHARS));
}

export class Member {
  private readonly pi: ExtensionAPI;
  private readonly ctx: ExtensionContext;
  private readonly up: (message: Up) => void;
  private readonly outbox: { words: string; note?: string }[] = [];
  private usedAt = Date.now();
  private asked: string[];
  private lastSaid: string | undefined;
  private isRunning = false;
  private isStopping = false;
  private isCompacting = false;
  /** Another number for each question, so that no answer reaches the wrong one. */
  private promptId = 0;
  private shown: { prompt: OpenPrompt; say: string } | undefined;

  constructor(pi: ExtensionAPI, ctx: ExtensionContext, up: (message: Up) => void) {
    this.pi = pi;
    this.ctx = ctx;
    this.up = up;
    this.asked = readAsked(ctx);
  }

  publish(): void {
    this.up({ state: this.describe() });
  }

  say(text: string): void {
    this.lastSaid = toLine(text);
    this.up({ say: text });
    this.publish();
  }

  noteTask(text: string, isTyped: boolean): void {
    this.asked = [toLine(text, MAX_ASKED_CHARS), ...this.asked].slice(0, MAX_ASKED);
    if (isTyped) this.usedAt = Date.now();
    this.publish();
  }

  noteRun(isRunning: boolean): void {
    this.isRunning = isRunning;
    if (!isRunning) this.isStopping = false;
    this.publish();
    this.deliver();
  }

  /** pi takes no message meanwhile, and at the end of it not before its own handlers are done. */
  noteCompaction(isCompacting: boolean): void {
    if (isCompacting) {
      this.isCompacting = true;
      return;
    }
    setTimeout(() => {
      this.isCompacting = false;
      this.deliver();
    }, 0);
  }

  async hear(message: Down): Promise<void> {
    if ("stop" in message) {
      if (!this.isRunning) return;
      this.isStopping = true;
      this.ctx.abort();
      return;
    }
    // The user is there, although no key was pressed: for the prompt queue.
    this.pi.events.emit("user-input", undefined);
    if ("command" in message) {
      const say = await runCommand(this.pi, this.ctx, message.command, message.words).catch(() => "That did not work.");
      if (say) this.up({ say });
      return;
    }
    if ("answer" in message) {
      await this.answer(message);
      return;
    }
    this.outbox.push(message);
    this.deliver();
  }

  private describe(): SessionState {
    const { cwd, model } = this.ctx;
    const prompt = this.look();
    return {
      name: this.pi.getSessionName() ?? basename(cwd),
      folder: cwd.replace(homedir(), "~"),
      isLocal: model?.provider === LOCAL_PROVIDER,
      isBusy: this.isRunning,
      usedAt: this.usedAt,
      asked: this.asked,
      lastSaid: this.lastSaid,
      ...(prompt ? { prompt } : {}),
    };
  }

  private look(): SessionState["prompt"] {
    const prompt = findPrompt();
    const say = prompt && describePrompt(prompt);
    if (!prompt || !say) {
      this.shown = undefined;
      return undefined;
    }
    if (this.shown?.prompt !== prompt || this.shown.say !== say) this.promptId += 1;
    this.shown = { prompt, say };
    return { id: this.promptId, say, isPermission: prompt.kind === "permission" };
  }

  private async answer({ answer: words, prompt: id, isLocal }: Extract<Down, { answer: string }>): Promise<void> {
    const { shown } = this;
    // Answered at the keyboard meanwhile.
    if (!shown || this.look()?.id !== id) return;
    const read = async (said: string, title: string, options: string[]): Promise<Reading> => {
      // Without a model, only a question without options takes just any words.
      if (isLocal) return options.length > 0 ? { kind: "unclear" } : { kind: "answer", picked: [], hasNote: true };
      const reading = await readAnswer(this.ctx, said, title, options);
      // The model took its time, and the question can be gone.
      return this.look()?.id === id ? reading : { kind: "unclear" };
    };
    const say = await answerPrompt(shown.prompt, words, read).catch(() => "I did not get that. Say April, and the number.");
    this.up({ say });
    this.publish();
  }

  private deliver(): void {
    if (this.isStopping || this.isCompacting) return;
    for (const { words, note } of this.outbox.splice(0)) {
      const delivery = this.ctx.isIdle() ? {} : { deliverAs: "steer" as const };
      // Not steered: pi hands over one such message per step, and the agent would answer the note alone.
      if (note) this.pi.sendMessage({ customType: "april", content: note, display: true }, { triggerTurn: false });
      this.pi.sendUserMessage(words, delivery);
    }
  }
}
