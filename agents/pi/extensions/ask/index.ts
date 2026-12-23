// The ask tool, and /ask, with which the user says that they want to be asked before
// any work starts. The signal travels in the user's message, because a change to the
// system prompt or the tool list makes a local model process the whole prompt again.
//
// /ask is a prompt template, so it completes and works bare in the middle of a chat.
// With a task behind it, the input hook builds the message instead: a template joins
// its arguments with spaces, which would flatten the task's lines and eat its quotes.
// A registered command would drop the task's images and make web_fetch distrust its URLs.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { ASK_TEMPLATE, requestQuestions } from "./lib/signal.ts";
import { registerAsk } from "./tools/ask.ts";

export default function (pi: ExtensionAPI) {
  pi.on("resources_discover", () => ({ promptPaths: [ASK_TEMPLATE] }));

  pi.on("input", (event) => {
    const text = requestQuestions(event.text);
    return text ? { action: "transform", text } : { action: "continue" };
  });

  registerAsk(pi);
}
