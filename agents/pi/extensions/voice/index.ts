// Talk to pi and hear it answer. Off until /voice or the talk key, and only in the terminal UI.
// Speech is recognized and made on this Mac: agents/pi/voice and speak.py.
//
//   alt+m               listen, then send after a pause or a second press. Stops pi talking.
//   /voice              on or off          /voice hands-free     listens until turned off
//   /voice sk | en      the language of the dictation. pi always answers in English.
//
// Said on their own: "stop", "quiet", "stop listening", "compact", "speak slovak",
// "po anglicky", and "slash <command>". Everything else answers the open dialog or goes to the
// model. While it works, that steers it. "Stop. <words>" ends the run and sends the words, and
// "when you're done, <words>" waits for its end.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";

import { watchPrompts } from "../shared/open-prompts.ts";
import { TALK_KEY, WORDS } from "./config.ts";
import { Conversation } from "./lib/conversation.ts";
import { SayLines, summarize, toSpeakable } from "./lib/phrases.ts";
import { registerSetModel, SET_MODEL } from "./tools/set-model.ts";

const INSTRUCTIONS = `The user talks to you and hears you. Their messages are dictated: expect words that sound alike to be wrong, and ask if one changes what you would do.
Only lines that start with "Say: " are read aloud. Start your final answer with one: one to three short spoken sentences in plain English, with the answer itself and no code, paths or markdown. The rest of the reply stays on the screen as usual. Add such a line before work that takes long, if it helps.
When they ask to see something, open it for them: a file, an image or a page with the "open" command.
To change the model or the thinking level, call ${SET_MODEL}.`;

const ARGUMENTS = ["on", "off", "hands-free", "sk", "en"];

export default function (pi: ExtensionAPI) {
  let ctx: ExtensionContext | undefined;
  let conversation: Conversation | undefined;
  let lines = new SayLines();
  let reply = "";
  /** About the last message of the model. */
  let hasSaid = false;
  let hasFailed = false;
  /** Goes out when the run that it replaces has ended. */
  let replacement: string | undefined;

  registerSetModel(pi);

  const isOn = () => conversation !== undefined && conversation.mode !== "off";

  const say = (texts: string[]) => {
    for (const text of texts) {
      hasSaid = true;
      conversation?.say(toSpeakable(text));
    }
  };

  const create = () =>
    new Conversation({
      send: (text, delivery) => {
        if (delivery === "replace" && !ctx?.isIdle()) {
          replacement = text;
          ctx?.abort();
          return;
        }
        const deliverAs = delivery === "followUp" ? "followUp" : "steer";
        pi.sendUserMessage(text, { ...(ctx?.isIdle() ? {} : { deliverAs }), expandPromptTemplates: delivery === "command" });
      },
      noteInput: () => pi.events.emit("user-input", undefined),
      abort: () => ctx?.abort(),
      compact: () => ctx?.compact(),
      listCommands: () => pi.getCommands().map(({ name }) => name),
      listWords: () => [
        ...WORDS,
        ...pi.getCommands().map(({ name }) => name.replace(/^skill:/, "").replaceAll("-", " ")),
        // "claude-opus-5-6" is said as "Opus".
        ...(ctx?.scopedModels ?? []).flatMap(({ model }) => model.id.split(/[-.]/).filter((part) => /^[a-z]{4,}$/i.test(part))),
      ],
      showStatus: (text) => ctx?.ui.setStatus("voice", text),
      warn: (message) => ctx?.ui.notify(`voice: ${message}`, "error"),
    });

  const useTool = () => {
    const others = pi.getActiveTools().filter((name) => name !== SET_MODEL);
    pi.setActiveTools(isOn() ? [...others, SET_MODEL] : others);
  };

  pi.registerCommand("voice", {
    description: "Talk to pi: on, off, hands-free, sk, en",
    getArgumentCompletions: (prefix) =>
      // None for a whole one, or the first enter would only complete it.
      ARGUMENTS.filter((value) => value.startsWith(prefix) && !ARGUMENTS.includes(prefix)).map((value) => ({ value, label: value })),
    handler: async (args) => {
      if (!conversation) return;
      const wanted = args.trim() || (isOn() ? "off" : "on");
      if (wanted === "off") conversation.stop();
      else if (wanted === "on") conversation.start("talk");
      else if (wanted === "hands-free") conversation.start("hands-free");
      else if (wanted === "sk" || wanted === "en") {
        conversation.start(conversation.mode === "hands-free" ? "hands-free" : "talk", wanted);
      } else {
        ctx?.ui.notify(`voice: unknown "${wanted}", use ${ARGUMENTS.join(", ")}`, "error");
        return;
      }
      useTool();
    },
  });

  pi.on("session_start", (_event, started) => {
    if (started.mode !== "tui") return;
    ctx = started;
    conversation = create();
    watchPrompts((prompt) => conversation?.offer(prompt));
    // Read here and not as a shortcut, which gets no key while a dialog is open.
    ctx.ui.onTerminalInput((data) => {
      if (!matchesKey(data, TALK_KEY)) return undefined;
      conversation?.talk();
      useTool();
      return { consume: true };
    });
  });

  pi.on("session_shutdown", () => {
    watchPrompts(undefined);
    conversation?.dispose();
    conversation = undefined;
  });

  pi.on("before_agent_start", (event) => {
    // A section and not the whole prompt, which would cost the cached prefix.
    if (isOn()) event.systemPromptOptions.sections = { ...event.systemPromptOptions.sections, voice_mode: INSTRUCTIONS };
  });

  pi.on("message_start", ({ message }) => {
    if (message.role !== "assistant") return;
    lines = new SayLines();
    hasSaid = false;
  });

  pi.on("message_update", (event) => {
    const update = event.assistantMessageEvent;
    if (isOn() && update.type === "text_delta") say(lines.take(update.delta));
  });

  pi.on("message_end", (event) => {
    const { message } = event;
    if (!isOn() || message.role !== "assistant") return;
    hasFailed = message.stopReason === "error";
    const isWhole = message.stopReason !== "aborted" && !hasFailed;
    if (isWhole) say(lines.end());
    reply = isWhole ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n") : "";
  });

  // A small local model can forget the "Say:" line, and silence would read as a hang.
  pi.on("agent_settled", () => {
    if (replacement !== undefined) {
      pi.sendUserMessage(replacement);
      replacement = undefined;
    } else if (isOn() && hasFailed) {
      conversation?.say("That failed. The error is on the screen.");
    } else if (isOn() && !hasSaid && reply) {
      conversation?.say(summarize(reply));
    }
  });

  // A dialog that cannot be answered by voice must not wait without a word.
  pi.on("ui_prompt_start", (event) => {
    if (event.kind !== "custom") conversation?.say("A prompt is waiting for your keyboard.");
  });
}
