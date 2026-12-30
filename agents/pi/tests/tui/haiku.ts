// Loaded into the pi under test: the fast model of April, which answers by what it reads. It takes
// the name of the real provider, so nothing leaves the machine.
import { appendFileSync } from "node:fs";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Context, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";

const RULES: { on: string; say: string; call?: [string, Record<string, unknown>] }[] = JSON.parse(process.env.APRIL_RULES ?? "[]");

function toText(content: unknown): string {
  return typeof content === "string" ? content : JSON.stringify(content);
}

export default function (pi: ExtensionAPI) {
  const faux = fauxProvider({ provider: "anthropic", models: [{ id: "claude-haiku-9-9" }] });
  const answer = ({ messages }: Context) => {
    faux.appendResponses([answer]);
    const last = toText(messages.at(-1)?.content);
    // The question of the gate is one short sentence.
    if (!last.includes("[Now, seen by you alone]")) return fauxAssistantMessage(/we fly/.test(last) ? "ABOUT DONE" : "TO DONE");
    appendFileSync(`${process.env.APRIL_FOLDER}/thoughts`, `${JSON.stringify(messages.map(({ content }) => toText(content)))}\n`);
    const news = last.slice(last.lastIndexOf("\n\n"));
    const rule = RULES.find(({ on }) => news.includes(on));
    if (!rule) return fauxAssistantMessage(".");
    if (!rule.call) return fauxAssistantMessage(rule.say);
    return fauxAssistantMessage([fauxText(rule.say), fauxToolCall(rule.call[0], rule.call[1] as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" });
  };
  // She asks more than one thing at a time.
  faux.setResponses([answer, answer, answer]);
  pi.registerProvider(faux.provider);
}
