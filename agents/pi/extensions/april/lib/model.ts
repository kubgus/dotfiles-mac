// The fast model behind April: the newest Haiku that pi has a login for.
import type { AssistantMessageEvent, Context } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { FAST_MODELS } from "../config.ts";

/** By the version in the name, so that a new one is used as soon as pi knows it. */
export function findFastModel(ctx: ExtensionContext) {
  const version = (id: string) => {
    const [, major, minor] = FAST_MODELS.id.exec(id) ?? [];
    return Number(major) * 100 + Number(minor);
  };
  const models = ctx.modelRegistry.getAvailable().filter(({ provider, id }) => provider === FAST_MODELS.provider && FAST_MODELS.id.test(id));
  const [newest] = models.sort((a, b) => version(b.id) - version(a.id));
  if (!newest) throw new Error(`no login for a fast model of ${FAST_MODELS.provider}`);
  return newest;
}

/** With a little thinking, or it thinks aloud. The time goes into the pause that she waits anyway. */
export function streamFast(ctx: ExtensionContext, context: Context, signal: AbortSignal): AsyncIterable<AssistantMessageEvent> {
  return ctx.modelRegistry.streamSimple(findFastModel(ctx), context, { maxTokens: 3_000, reasoning: "low", signal });
}

/** One line for one question. */
export async function askFast(ctx: ExtensionContext, systemPrompt: string, content: string, signal: AbortSignal): Promise<string> {
  const context = { systemPrompt, messages: [{ role: "user" as const, content, timestamp: Date.now() }] };
  let text = "";
  for await (const event of ctx.modelRegistry.streamSimple(findFastModel(ctx), context, { maxTokens: 20, signal })) {
    if (event.type === "text_delta") text += event.delta;
    if (event.type === "error") throw new Error(event.error.errorMessage ?? "the fast model failed");
  }
  return text;
}
