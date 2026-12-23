import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { askQuestion } from "../lib/dialog.ts";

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
      const answers: string[] = [];
      for (const [i, question] of questions.entries()) {
        const progress = questions.length > 1 ? `(${i + 1}/${questions.length}) ` : "";
        const answer = await askQuestion(question, progress, ctx, signal);
        signal?.throwIfAborted();
        answers.push(`Q: ${question.question}\nA: ${answer ?? SKIPPED}`);
      }
      return { content: [{ type: "text", text: answers.join("\n\n") }], details: {} };
    },
  });
}
