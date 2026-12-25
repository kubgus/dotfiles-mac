import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { askInDialogs } from "../lib/dialog.ts";
import { askInForm } from "../lib/form.ts";

const SKIPPED = "(skipped: decide this yourself, and say what you chose)";

export function registerAsk(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "ask",
    label: "Ask",
    description:
      "Ask the user questions and wait for the answers. For decisions that are the user's and change the result, " +
      "not for what you can look up. The user can always type an answer of their own.",
    promptSnippet: "Ask the user questions and wait for the answers",
    // Two calls at once would stack their dialogs.
    executionMode: "sequential",
    parameters: Type.Object({
      questions: Type.Array(
        Type.Object({
          question: Type.String({ minLength: 1 }),
          options: Type.Optional(
            Type.Array(Type.String({ minLength: 1 }), {
              description: "Answers to pick from, the one you recommend first. Leave out for an open question",
            }),
          ),
        }),
        { minItems: 1 },
      ),
    }),
    async execute(_toolCallId, { questions }, signal, _onUpdate, ctx) {
      if (!ctx.hasUI) {
        throw new Error("Nobody is here to answer. Decide yourself, and say what you chose");
      }
      const askAll = ctx.mode === "tui" ? askInForm : askInDialogs;
      const answers = await askAll(questions, ctx, signal);
      const text = questions.map(({ question }, i) => `Q: ${question}\nA: ${answers[i] ?? SKIPPED}`).join("\n\n");
      return { content: [{ type: "text", text }], details: {} };
    },
  });
}
