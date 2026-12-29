// Answers that came after their tool call went on. The model gets them in one message, once no
// prompt is left that it was sent away from: the first answer alone would set it to work while the
// user still answers the rest. A late yes also leaves a pass, which answers the same request once.
// An option that allows more than the request says so itself, and whoever asked remembers it.
import { formatDenied, type Verdict } from "../../shared/queued-prompt.ts";
import type { Prompt } from "./queue.ts";

interface LateAnswer {
  verdict: Verdict;
  request: string;
  text: string;
  hasPass: boolean;
  also?: string;
}

function formatAllowed({ request, hasPass, also }: LateAnswer): string {
  if (also) {
    return `The user now allows this:\n${request}\nand also ${also}.\nIt has NOT run. If you still need it, make the call again.`;
  }
  if (!hasPass) {
    return (
      `The user now allows this:\n${request}\n` +
      "It has NOT run. If you still need it, make the call again. The user will be asked again."
    );
  }
  return [
    `The user now allows this, one time:\n${request}`,
    "It has NOT run. If you still need it, make exactly this call again.",
    "Repeat only this call, not the whole script it was in.",
    "A different call will ask the user again. If you no longer need it, do nothing.",
  ].join("\n");
}

function formatAnswers(answers: LateAnswer[]): string {
  const isAnswered = answers.some(({ verdict }) => verdict === "answered");
  const isDeclined = answers.some(({ verdict }) => verdict === "declined");
  return [
    "The user has now answered what you asked earlier:",
    ...answers.map(({ text }) => text),
    ...(isAnswered
      ? [
          "Continue the work that waited for this.",
          "If your work since then does not fit an answer, tell the user before you change it.",
          "If a question no longer matters, say so in one sentence and change nothing.",
        ]
      : []),
    ...(isDeclined
      ? ["Where the user chose not to answer, do not ask again. What you do next is up to you, without deciding it for them."]
      : []),
  ].join("\n");
}

function formatPermission(answer: LateAnswer): string {
  if (answer.verdict === "allowed") return formatAllowed(answer);
  if (answer.verdict === "denied") return formatDenied(answer.request);
  return (
    `This was closed, and pi cannot tell with what answer:\n${answer.request}\n` +
    "It approves nothing. If you still need it, make the call again. The user will be asked again."
  );
}

export function formatLate(answers: LateAnswer[]): string {
  const isAnswer = ({ verdict }: LateAnswer) => verdict === "answered" || verdict === "declined";
  const questions = answers.filter(isAnswer);
  const permissions = answers.filter((answer) => !isAnswer(answer));
  return [...(questions.length > 0 ? [formatAnswers(questions)] : []), ...permissions.map(formatPermission)].join("\n\n");
}

export class LateAnswers {
  private answers: LateAnswer[] = [];
  private readonly passes = new Map<string, unknown>();

  add<T>(prompt: Prompt<T>, result: T | undefined): void {
    const { verdict, text, also } = prompt.describe(result);
    const hasPass = verdict === "allowed" && result !== undefined && prompt.pass !== undefined;
    if (hasPass) this.passes.set(prompt.key, prompt.pass?.toReplay(result));
    this.answers.push({ verdict, request: prompt.request, text: text ?? prompt.request, hasPass, also });
  }

  /** The result of a late yes. The next prompt with the same key asks again. */
  takePass(key: string): unknown {
    const result = this.passes.get(key);
    this.passes.delete(key);
    return result;
  }

  /** The message for all of them, or none. */
  takeMessage(): string | undefined {
    const answers = this.answers.splice(0);
    return answers.length > 0 ? formatLate(answers) : undefined;
  }
}
