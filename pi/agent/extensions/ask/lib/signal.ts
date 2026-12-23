import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { stripFrontmatter } from "@earendil-works/pi-coding-agent";

export const ASK_TEMPLATE = fileURLToPath(new URL("../prompts/ask.md", import.meta.url));

// The task with the template's instruction behind it, or undefined when the text is not
// "/ask <task>". A bare /ask is left to the template.
export function requestQuestions(text: string): string | undefined {
  const task = /^\/ask\s+(\S[\s\S]*)$/.exec(text)?.[1];
  return task && `${task.trimEnd()}\n\n${stripFrontmatter(readFileSync(ASK_TEMPLATE, "utf8")).trim()}`;
}
