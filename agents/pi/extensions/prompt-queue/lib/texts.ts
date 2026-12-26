// What the model reads about a prompt that has no answer yet, or got one late.
import type { Prompt } from "./queue.ts";

type Asked = Pick<Prompt<unknown>, "kind" | "request">;

export function formatUnanswered({ kind, request }: Asked): string {
  if (kind === "permission") {
    return [
      `NOT ALLOWED YET. This is not a no: the user has not answered this request.\n${request}`,
      "Nothing was run. The request stays open. A decision will arrive later as a message.",
      "- Do not try it again now. Do not reach the same result another way.",
      "- Continue with work that does not need it.",
      "- If no such work is left, say what you wait for and end your turn.",
    ].join("\n");
  }
  return [
    `NO ANSWER YET. This is not a no: the user has not answered.\n${request}`,
    "It stays open. The answer will arrive later as a message.",
    "- Do not choose an answer yourself. Do not ask it again.",
    "- Do not do work that depends on the answer.",
    "- Continue with work that does not depend on it.",
    "- If no such work is left, say which question is open and end your turn.",
  ].join("\n");
}

export function formatAlreadyOpen(request: string): string {
  return (
    `NO ANSWER YET. This is already waiting for the user:\n${request}\n` +
    "Do not ask it again. The answer will arrive as a message. Do other work, or end your turn."
  );
}

/** For the result of a script, which can have swallowed the error. */
export function formatNoticeUnanswered(request: string): string {
  return (
    `In this script, the user has not answered yet:\n${request}\n` +
    "It stays open, and the answer will arrive later as a message. Do not decide it yourself, do not ask again, and do not " +
    "use results of this script that depend on it."
  );
}
