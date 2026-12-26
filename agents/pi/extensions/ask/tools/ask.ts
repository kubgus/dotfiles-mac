import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { askInDialogs } from "../lib/dialog.ts";
import { askInForm } from "../lib/form.ts";
import { formatDeclined } from "../../shared/queued-prompt.ts";
import { ANSWER_SCHEMA, formatAnswers, formatQuestions, type Question } from "../lib/question.ts";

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
    outputSchema: Type.Object({
      answers: Type.Array(Type.Object({ question: Type.String(), ...ANSWER_SCHEMA.properties }), {
        description: "One per question, in the same order",
      }),
    }),
    async execute(_toolCallId, { questions }, signal, _onUpdate, ctx) {
      if (!ctx.hasUI) {
        throw new Error(
          "Nobody can answer here. Do not decide this yourself. Write the question in your result, say what depends on it, and end.",
        );
      }
      const askAll = ctx.mode === "tui" ? askInForm : askInDialogs;
      const answers = await askAll(questions, ctx, signal);
      // An error, so that a codemode script does not go on as if there were answers.
      if (!answers) {
        throw new Error(formatDeclined(formatQuestions(questions)));
      }
      // For a model that calls the tool directly. A script gets the answers as they are.
      const text = formatAnswers(questions, answers);
      const structuredContent = { answers: answers.map((answer, i) => ({ question: questions[i].question, ...answer })) };
      return { content: [{ type: "text", text }], structuredContent, details: {} };
    },
  });
}
