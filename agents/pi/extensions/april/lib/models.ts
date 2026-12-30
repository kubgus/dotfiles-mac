// The models and thinking levels that April can switch to, by words such as "opus".
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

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
