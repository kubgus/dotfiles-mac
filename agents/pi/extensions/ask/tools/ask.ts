import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { askInDialogs } from "../lib/dialog.ts";
import { askInForm } from "../lib/form.ts";
import { type Answer, isMultiSelect, type Question } from "../lib/question.ts";

const NONE = "(none of them)";
const SKIPPED = "(skipped: decide this yourself, and say what you chose)";

export function registerAsk(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "ask",
    label: "Ask",
    description:
      "Ask the user questions and wait for the answers. For decisions that are the user's and change the result, " +
      "not for what you can look up. The user can always add a note, next to an answer or instead of one.",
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
          // Not StringEnum: inside a nested object its type is lost. Same schema.
          select: Type.Unsafe<Question["select"]>({
            type: "string",
            enum: ["single", "multi"],
            description: "single: the user picks one answer. multi: any number of them or none, when they do not exclude each other",
          }),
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
      // An error, so that a codemode script does not go on as if there were answers.
      if (!answers) {
        throw new Error("The user cancelled the questions. Do not decide for them: stop and wait for their next message");
      }
      const text = questions.map((question, i) => formatAnswer(question, answers[i])).join("\n\n");
      return { content: [{ type: "text", text }], details: {} };
    },
  });
}

function formatAnswer(question: Question, { picked, note }: Answer): string {
  const lines = picked.map((option) => `A: ${option}`);
  if (note) {
    lines.push(`Note: ${note}`);
  }
  if (lines.length === 0) {
    lines.push(`A: ${isMultiSelect(question) ? NONE : SKIPPED}`);
  }
  return [`Q: ${question.question}`, ...lines].join("\n");
}
