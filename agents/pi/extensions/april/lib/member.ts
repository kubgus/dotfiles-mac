// April's hand in one session of pi: tells the leader what goes on here, gives its words to the
// agent and to the open dialog. All that touches pi is here and in index.ts.
import { homedir } from "node:os";
import { basename } from "node:path";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { findPrompt, type OpenPrompt } from "../../shared/open-prompts.ts";
import { Activity, describeCall, toActivity } from "./activity.ts";
import { LOCAL_PROVIDER } from "../config.ts";
import type { Guard } from "./guard.ts";
import { runCommand } from "./commands.ts";
import { decidePermission, describePrompt } from "./dialog.ts";
import { readOwnName } from "./rex.ts";
import { toPrompt } from "./self.ts";
import type { Down, SessionState, Up } from "./types.ts";

// Only so that one huge paste or answer does not make every thought of hers slow.
const MAX_MESSAGE_CHARS = 8_000;

/** The middle goes: a text begins with what it is about, and ends with the result. */
function cut(text: string): string {
  if (text.length <= MAX_MESSAGE_CHARS) return text;
  return `${text.slice(0, MAX_MESSAGE_CHARS / 2)} [...] ${text.slice(-MAX_MESSAGE_CHARS / 2)}`;
}

/** The last thing that this side has said, from before April was on or before a reload. */
function readLast(ctx: ExtensionContext, role: "user" | "assistant"): string | undefined {
  const texts = ctx.sessionManager.getBranch().flatMap((entry) => {
    if (entry.type !== "message" || entry.message.role !== role) return [];
    const { content } = entry.message;
    const text = typeof content === "string" ? content : content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
    return text.trim() ? [text] : [];
  });
  return texts.length > 0 ? cut(texts[texts.length - 1]) : undefined;
}

/** The steps from before April was on or before a reload. */
function readActivity(ctx: ExtensionContext): Activity {
  const activity = new Activity();
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== "message" || (entry.message.role !== "user" && entry.message.role !== "assistant")) continue;
    const { role, content } = entry.message;
    const parts = typeof content === "string" ? [{ type: "text" as const, text: content }] : content;
    for (const part of parts) {
      if (part.type === "text" && part.text.trim()) activity.add(toActivity(role === "user" ? "asked" : "said", part.text));
      if (part.type === "toolCall") activity.add(describeCall(part.name, part.arguments));
    }
  }
  return activity;
}

export class Member {
  private readonly activity: Activity;
  private readonly pi: ExtensionAPI;
  private readonly ctx: ExtensionContext;
  private readonly up: (message: Up) => void;
  private readonly guard: Guard;
  private outbox: { message: string; said: string }[] = [];
  /** The calls that run, the outer ones first: a script has calls of its own. */
  private readonly tools = new Map<string, { name: string; since: number }>();
  /** The one that was running when the user stopped the agent. */
  private cutTool: string | undefined;
  private usedAt = Date.now();
  private lastUser: string | undefined;
  private lastAgent: string | undefined;
  private terminalName: string | undefined;
  private isRunning = false;
  private isStopping = false;
  private isCompacting = false;
  /** Another number for each question, so that no answer reaches the wrong one. */
  private promptId = 0;
  private shown: { prompt: OpenPrompt; text: string } | undefined;

  constructor(pi: ExtensionAPI, ctx: ExtensionContext, guard: Guard, up: (message: Up) => void) {
    this.guard = guard;
    this.pi = pi;
    this.ctx = ctx;
    this.up = up;
    this.activity = readActivity(ctx);
    this.lastUser = readLast(ctx, "user");
    this.lastAgent = readLast(ctx, "assistant");
    this.lookForName();
  }

  publish(): void {
    this.up({ state: this.describe() });
  }

  noteUser(text: string): void {
    this.lastUser = cut(text);
    this.activity.add(toActivity("asked", text));
    this.usedAt = Date.now();
    this.publish();
  }

  noteToolStart(id: string, name: string, args: unknown): void {
    this.tools.set(id, { name, since: Date.now() });
    this.activity.add(describeCall(name, args));
    this.publish();
  }

  noteToolEnd(id: string, isError: boolean): void {
    const call = this.tools.get(id);
    if (call && isError) this.activity.add(`${call.name} failed`);
    this.tools.delete(id);
    this.publish();
  }

  noteStart(): void {
    this.cutTool = undefined;
    this.isRunning = true;
    this.lookForName();
    this.publish();
  }

  noteProgress(text: string): void {
    this.lastAgent = cut(text);
    this.activity.add(toActivity("said", text));
    this.publish();
    this.up({ progress: cut(text) });
  }

  /** text: the answer, or the error. None if the user has stopped it. */
  noteEnd(text: string | undefined, hasFailed: boolean): void {
    this.isRunning = false;
    this.isStopping = false;
    this.tools.clear();
    if (text && !hasFailed) this.lastAgent = cut(text);
    if (text) this.activity.add(toActivity(hasFailed ? "failed" : "said", text));
    this.publish();
    if (text) this.up({ done: { text: cut(text), hasFailed } });
    this.deliver();
  }

  /** pi takes no message meanwhile, and at the end of it not before its own handlers are done. */
  noteCompaction(isCompacting: boolean): void {
    if (isCompacting) {
      this.isCompacting = true;
      return;
    }
    const release = () => {
      this.isCompacting = false;
      this.deliver();
    };
    setTimeout(this.guard.wrap(release), 0);
  }

  async hear(message: Exclude<Down, { status: unknown }>): Promise<void> {
    if ("stop" in message) {
      // They would start the agent again.
      const dropped = this.outbox.splice(0).map(({ message: text }) => text);
      if (dropped.length > 0) this.up({ event: `It was stopped before it had read this, which is dropped: ${dropped.join(" ")}` });
      this.stop();
      return;
    }
    // The user is there, although no key was pressed: for the prompt queue.
    this.pi.events.emit("user-input", undefined);
    if ("takeBack" in message) {
      // With one request waiting it is that one, and the agent never hears of it.
      if (this.outbox.length === 1) this.outbox.length = 0;
      else this.outbox.push({ message: message.takeBack, said: message.said });
      this.deliver();
    } else if ("command" in message) {
      const problem = await runCommand(this.pi, this.ctx, message.command, message.said).catch((error: Error) => error.message);
      if (problem) this.up({ event: `${message.command} did not work: ${problem}` });
    } else if ("message" in message) {
      this.outbox.push(message);
      if (message.isNow) this.stop();
      this.deliver();
    } else {
      this.answer(message);
    }
  }

  private stop(): void {
    if (!this.isRunning) return;
    this.isStopping = true;
    this.cutTool = [...this.tools.values()].at(-1)?.name;
    this.ctx.abort();
  }

  private answer(message: Extract<Down, { prompt: number }>): void {
    const prompt = findPrompt();
    // Answered at the keyboard meanwhile.
    if (!prompt || this.look()?.id !== message.prompt) {
      this.up({ event: "The question was already closed, so the answer did not count." });
      return;
    }
    if ("permission" in message) {
      if (prompt.kind === "permission") this.up({ says: decidePermission(prompt, message.permission) });
    } else if (prompt.kind === "question") {
      const { picked, note, isCancel } = message.answer;
      if (isCancel) prompt.cancel();
      else prompt.answer(picked, note);
    }
    this.publish();
  }

  private lookForName(): void {
    const keep = (name: string | undefined) => {
      if (name === this.terminalName) return;
      this.terminalName = name;
      this.publish();
    };
    void readOwnName().then(this.guard.wrap(keep));
  }

  private describe(): SessionState {
    const { cwd, model } = this.ctx;
    const prompt = this.look();
    const tool = [...this.tools.values()].at(-1);
    return {
      name: this.pi.getSessionName() ?? this.terminalName ?? basename(cwd),
      folder: cwd.replace(homedir(), "~"),
      isLocal: model?.provider === LOCAL_PROVIDER,
      isBusy: this.isRunning,
      activity: this.activity.lines,
      ...(tool ? { tool } : {}),
      usedAt: this.usedAt,
      ...(this.lastUser ? { lastUser: this.lastUser } : {}),
      ...(this.lastAgent ? { lastAgent: this.lastAgent } : {}),
      ...(prompt ? { prompt } : {}),
    };
  }

  private look(): SessionState["prompt"] {
    const prompt = findPrompt();
    if (!prompt) {
      this.shown = undefined;
      return undefined;
    }
    const described = describePrompt(prompt);
    const text = JSON.stringify(described);
    if (this.shown?.prompt !== prompt || this.shown.text !== text) this.promptId += 1;
    this.shown = { prompt, text };
    return { id: this.promptId, ...described };
  }

  /** Goes into the session at the end of a step. pi's own queue would put it into the prompt if the agent is stopped. */
  takeForTurn(): { customType: string; content: string; display: boolean } | undefined {
    if (this.isStopping || this.isCompacting || this.outbox.length === 0) return undefined;
    return { customType: "april", content: this.takeOutbox(), display: true };
  }

  private takeOutbox(): string {
    const { cutTool } = this;
    this.cutTool = undefined;
    const text = this.outbox.splice(0).map(({ message, said }) => toPrompt(message, said, cutTool)).join("\n\n");
    this.lastUser = cut(text);
    return text;
  }

  private deliver(): void {
    // During a run it waits for the end of a step, and at the latest for that of the run.
    if (this.isStopping || this.isCompacting || this.outbox.length === 0 || !this.ctx.isIdle()) return;
    this.pi.sendUserMessage(this.takeOutbox());
  }
}
