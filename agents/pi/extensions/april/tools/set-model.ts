// Lets the model switch the model and the thinking level, so that "switch to opus" needs no
// phrase of its own. Active only while April is on.
//
// Trust boundary: a planted text could make the model call it. It picks among the models that
// the user has set up, but a move from a local model to a hosted one sends the conversation
// to that provider, so every switch is shown.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export const SET_MODEL = "set_model";

export const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export function isLevel(text: string): text is (typeof LEVELS)[number] {
  return (LEVELS as readonly string[]).includes(text);
}

/** The ones the user has picked for this session, as in pi's own picker. */
export function listModels(ctx: ExtensionContext) {
  const scoped = ctx.scopedModels.map(({ model }) => model);
  return (scoped.length > 0 ? scoped : ctx.modelRegistry.getAvailable()).map((model) => ({ model, id: `${model.provider}/${model.id}` }));
}

/** The one whose id holds every word, so "opus" is enough if only one has it. */
export function findModel(ctx: ExtensionContext, wanted: string) {
  const all = listModels(ctx);
  const exact = all.find(({ id }) => id === wanted);
  if (exact) return exact;
  const words = wanted.toLowerCase().split(/[\s/]+/);
  const matches = all.filter(({ id }) => words.every((word) => id.toLowerCase().includes(word)));
  if (matches.length === 1) return matches[0];
  const names = (matches.length > 0 ? matches : all).map(({ id }) => id).join(", ");
  throw new Error(`"${wanted}" names ${matches.length} models. Use one of: ${names}`);
}

export function registerSetModel(pi: ExtensionAPI): void {
  pi.registerTool({
    name: SET_MODEL,
    label: "Set model",
    description:
      "Switch the model or the thinking level of this session, only when the user asks for it. " +
      "Without arguments it lists the models.",
    defaultActive: false,
    parameters: Type.Object({
      model: Type.Optional(Type.String({ description: "provider/id, or words that only one id holds" })),
      thinking: Type.Optional(Type.Unsafe<(typeof LEVELS)[number]>({ type: "string", enum: [...LEVELS] })),
    }),
    async execute(_toolCallId, { model, thinking }, _signal, _onUpdate, ctx) {
      const done: string[] = [];
      if (model) {
        const found = findModel(ctx, model);
        if (!(await pi.setModel(found.model))) throw new Error(`no login for ${found.id}`);
        done.push(`model: ${found.id}`);
      }
      if (thinking) {
        pi.setThinkingLevel(thinking);
        done.push(`thinking: ${pi.getThinkingLevel()}`);
      }
      if (done.length > 0) ctx.ui.notify(`Switched ${done.join(", ")}`, "info");
      const text = done.join(", ") || listModels(ctx).map(({ id }) => id).join("\n");
      return { content: [{ type: "text", text }], details: {} };
    },
  });
}
