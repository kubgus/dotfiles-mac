// Puts the queue in front of ctx.ui. pi builds one object of dialog methods per session and hands
// the same one to every extension, so replacing the methods on it reaches them all.
//
// Two things pass the queue. A prompt that is opened from inside the open one must appear on top
// of it, or both would wait for each other: an async context marks what the open one runs. And
// pi's own dialogs do not go through ctx.ui.
import { AsyncLocalStorage } from "node:async_hooks";

import type { ExtensionUIContext, ExtensionUIDialogOptions } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";

import { cleanText, toLine } from "../../peers/lib/text.ts";
import {
  DECLINED_ANSWER,
  formatDeclined,
  offerExclusive,
  type QueueOptions,
  type Verdict,
} from "../../shared/queued-prompt.ts";
import type { LateAnswers } from "./late.ts";
import type { Origin, ToolCall } from "./origin.ts";
import type { Entry, Prompt, PromptQueue } from "./queue.ts";

const METHODS = ["select", "confirm", "input", "editor", "custom"] as const;

type Custom = ExtensionUIContext["custom"];
type CustomOptions<T> = Parameters<Custom>[1] & { queue?: QueueOptions<T> };

interface Asked {
  kind: Prompt<unknown>["kind"];
  request: string;
  tool?: ToolCall;
}

export function canHook(ui: ExtensionUIContext): boolean {
  return METHODS.every((name) => typeof ui[name] === "function");
}

// The arguments are part of it: two calls can show the same title for different things.
function toKey({ kind, request, tool }: Asked): string {
  return JSON.stringify([kind, tool?.name, tool?.args, request]);
}

/** An extension often takes undefined for a default, and a script takes it for an answer. */
function requireAnswer<T>({ kind, request, tool }: Asked, result: T): T {
  if (kind === "question" && tool && result === undefined) throw new Error(formatDeclined(request));
  return result;
}

/** Runs every prompt in a context of its own, in which the ones it opens are recognized. */
export class PromptContext {
  private readonly storage = new AsyncLocalStorage<Entry | undefined>();

  run<T>(entry: Entry | undefined, act: () => T): T {
    return this.storage.run(entry, act);
  }

  isInside(entry: Entry | undefined): boolean {
    return entry !== undefined && this.storage.getStore() === entry;
  }
}

/** Keys reach a component from pi's input loop, so its handler has to enter the context again. */
function bindInput<C extends Component>(component: C, context: PromptContext, entry: Entry): C {
  const handleInput = component.handleInput?.bind(component);
  if (handleInput) component.handleInput = (data) => context.run(entry, () => handleInput(data));
  return component;
}

export function hookPrompts(
  ui: ExtensionUIContext,
  queue: PromptQueue,
  { context, origin, late }: { context: PromptContext; origin: Origin; late: LateAnswers },
): void {
  const { select, confirm, input, editor, custom } = ui;
  const isNested = () => context.isInside(queue.head);

  /** For the dialogs of pi itself. Nobody described them to the queue, so it reads their results. */
  function askStock<T>(
    kind: "question" | "permission",
    text: string,
    options: ExtensionUIDialogOptions | undefined,
    cancelled: T,
    show: (options: ExtensionUIDialogOptions) => Promise<T>,
  ): Promise<T> {
    const tool = origin.current;
    const request = kind === "permission" ? `${tool?.name ?? "command"}: ${cleanText(text)}` : `Q: ${cleanText(text)}`;
    let deadline = Infinity;
    const read = (result: T | undefined): Verdict => {
      if (Date.now() >= deadline) return "closed";
      if (kind === "permission") return result === true ? "allowed" : "denied";
      return result === undefined ? "declined" : "answered";
    };
    return queue.add<T>({
      kind,
      request,
      key: toKey({ kind, request, tool }),
      canReturn: tool !== undefined,
      parentIds: tool?.parentIds ?? [],
      isStock: true,
      cancelled,
      signal: options?.signal,
      describe: (result) => ({
        verdict: read(result),
        text:
          result === undefined
            ? `${request}\n${DECLINED_ANSWER}`
            : `${request}\nA: ${cleanText(String(result))}\n` +
              "The call that asked has failed. If you still need it, make it again. The user will be asked again.",
      }),
      show: (entry) => {
        // Once the call has gone on, its signal says nothing about the prompt that stayed.
        const closing = new AbortController();
        options?.signal?.addEventListener("abort", () => !entry.isReturned && closing.abort(), { once: true });
        if (options?.timeout) deadline = Date.now() + options.timeout;
        return show({ ...options, signal: closing.signal }).then((result) => {
          const isTakenBack = closing.signal.aborted || Date.now() >= deadline;
          return isTakenBack ? result : requireAnswer({ kind, request, tool }, result);
        });
      },
    });
  }

  function askCustom<T>(factory: Parameters<typeof custom<T>>[0], options?: CustomOptions<T>): Promise<T> {
    const tool = origin.current;
    const blocked = options?.blocked;
    const kind = !blocked ? "screen" : blocked.kind === "permission" ? "permission" : "question";
    const title = toLine(blocked?.message ?? "a dialog");
    const request = kind === "permission" ? `${tool?.name ?? "command"}: ${title}` : `Q: ${title}`;
    const own = options?.queue;
    const key = own?.key ?? toKey({ kind, request, tool });
    const passed = own?.pass && (late.takePass(key) as T | undefined);
    if (passed !== undefined) return Promise.resolve(passed);
    const prompt: Prompt<T> = {
      kind,
      request,
      describe: (result) =>
        kind === "question" && result === undefined
          ? { verdict: "declined", text: `${request}\n${DECLINED_ANSWER}` }
          : { verdict: "closed" },
      ...own,
      key,
      canReturn: tool !== undefined && kind !== "screen" && !own?.waitingMember,
      parentIds: tool?.parentIds ?? [],
      isStock: false,
      // As pi's own custom gives it, for a dialog that closes itself without a result.
      cancelled: undefined as T,
      show: (entry) =>
        custom<T>(
          (...args) =>
            context.run(entry, () => {
              const made = factory(...args);
              return made instanceof Promise
                ? made.then((component) => bindInput(component, context, entry))
                : bindInput(made, context, entry);
            }),
          options,
        ).then((result) => (own ? result : requireAnswer({ kind, request, tool }, result))),
    };
    return queue.add(prompt);
  }

  ui.select = (title, choices, options) =>
    isNested()
      ? select(title, choices, options)
      : askStock("question", title, options, undefined, (own) => select(title, choices, own));
  ui.confirm = (title, message, options) =>
    isNested()
      ? confirm(title, message, options)
      : askStock("permission", `${title}\n${message}`, options, false, (own) => confirm(title, message, own));
  ui.input = (title, placeholder, options) =>
    isNested()
      ? input(title, placeholder, options)
      : askStock("question", title, options, undefined, (own) => input(title, placeholder, own));
  ui.editor = (title, prefill) =>
    isNested() ? editor(title, prefill) : askStock("question", title, undefined, undefined, () => editor(title, prefill));
  ui.custom = (factory, options) => (isNested() ? custom(factory, options) : askCustom(factory, options));

  offerExclusive(ui, (act) => {
    if (isNested()) return act();
    return queue.add({
      kind: "screen",
      request: "",
      key: "",
      canReturn: false,
      parentIds: [],
      isStock: false,
      cancelled: undefined as Awaited<ReturnType<typeof act>>,
      describe: () => ({ verdict: "closed" }),
      show: (entry) => context.run(entry, act),
    });
  });
}
