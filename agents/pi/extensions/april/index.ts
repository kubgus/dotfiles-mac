// April, the voice of pi. "start april" or /april turns her on in all sessions, and "stop april" or
// /april off again. Then she listens all the time: "April, ..." gives her a task, a question or an answer, and interrupts her or the agent.
//
// What she hears stays in the ear (agents/pi/april/main.swift) unless her name is in it. For 12 s
// after she asked something, she takes an answer without it, from anybody in the room. And
// speech is recognized and made on this Mac. A sentence with her name goes to the fast model, but
// not while a session runs a local one: see lib/router.ts. One session leads: see lib/link.ts.
import { randomUUID } from "node:crypto";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { watchPrompts } from "../shared/open-prompts.ts";
import { FOLDER, WORDS } from "./config.ts";
import { listCommands } from "./lib/commands.ts";
import { Leader } from "./lib/leader.ts";
import { learn, readLexicon } from "./lib/lexicon.ts";
import { Link } from "./lib/link.ts";
import { Member } from "./lib/member.ts";
import { listOutputs, useOutput } from "./lib/outputs.ts";
import { SayLines, summarize } from "./lib/phrases.ts";
import { quietTerminal } from "./lib/quiet-terminal.ts";
import { decide, warmUp } from "./lib/router.ts";
import type { Down, Up } from "./lib/types.ts";
import { registerSetModel, SET_MODEL } from "./tools/set-model.ts";

const INSTRUCTIONS = `You are April. The user talks to you and hears you.
Their messages are dictated: expect words that sound alike to be wrong, and ask if one changes what you would do. A fast front end hears them first and can answer or stop you by itself. A note before a message says what it did. It can be wrong, so the user's own words count more than the note, and unless they say otherwise the earlier task still stands.
Only lines that start with "Say: " are read aloud. Start your final answer with one: one to three short spoken sentences in plain English, with the answer itself and no code, paths or markdown. The rest stays on the screen as usual. How they sound: composed. Understate. The fact comes first, and when it is said you stop. No exclamation marks, no praise, no cheer, no offer of further help. Bad news is said as plainly as good news, with the next step. No jokes. The front end has already said that you are on it, so do not repeat that. Before work that takes long, or when you find something that matters, add such a line.
When they ask to see something, open it for them: a file or an image with the "open" command, a web page in the browser of the browsing skill.
When they ask for another model or thinking level, call ${SET_MODEL}.`;

// Typed alone, it is for this extension and costs no turn of the agent.
const SWITCH = /^\s*(?:(start|wake up|turn on)|(?:stop|turn off))\s+april\s*[.!]?\s*$/i;

// /reload and /new end this instance and start the next one, and April stays on.
const WAS_ON = Symbol.for("april.was-on");
const kept = globalThis as { [WAS_ON]?: boolean };

export default function (pi: ExtensionAPI) {
  let link: Link<Up, Down> | undefined;
  let leader: Leader | undefined;
  let member: Member | undefined;
  let unquiet = () => {};
  let lines = new SayLines();
  /** About the last message of the model. */
  let reply = "";
  let hasSaid = false;
  let hasFailed = false;

  registerSetModel(pi);

  const isOn = () => link?.isOn === true;
  const useTool = (isActive: boolean) => {
    const others = pi.getActiveTools().filter((name) => name !== SET_MODEL);
    pi.setActiveTools(isActive ? [...others, SET_MODEL] : others);
  };
  const say = (texts: string[]) => {
    hasSaid ||= texts.length > 0;
    texts.forEach((text) => member?.say(text));
  };

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    const id = randomUUID();
    const warn = (message: string) => ctx.ui.notify(`April: ${message}`, "error");
    const showStatus = (text: string | undefined) => ctx.ui.setStatus("april", text);
    const own = new Member(pi, ctx, (message) => link?.up(message));
    const listWords = () => [
      ...WORDS,
      ...readLexicon(),
      // "claude-opus-5-6" is said as "Opus".
      ...ctx.scopedModels.flatMap(({ model }) => model.id.split(/[-.]/).filter((part) => /^[a-z]{4,}$/i.test(part))),
    ];
    member = own;
    link = new Link<Up, Down>(FOLDER, id, {
      onJoin: (isLeader) => {
        if (isLeader) {
          leader = new Leader({
            down: (to, message) => link?.down(to, message),
            decide: (...given) => decide(ctx, ...given),
            warmUp: () => void warmUp(ctx),
            listOutputs,
            useOutput,
            listWords,
            listCommands: () => listCommands(pi, ctx),
            turnOff: () => link?.turnOff(),
            showStatus,
            warn,
          });
        } else {
          showStatus("April");
        }
        unquiet();
        unquiet = quietTerminal();
        useTool(true);
        own.publish();
      },
      onOff: () => {
        leader?.close();
        leader = undefined;
        unquiet();
        useTool(false);
        showStatus(undefined);
      },
      onDown: (message) => void own.hear(message),
      onUp: (from, message) => leader?.hearMember(from, message),
      onError: warn,
    });
    watchPrompts(() => own.publish());
    if (kept[WAS_ON]) void link.turnOn();
    kept[WAS_ON] = false;
  });

  pi.on("session_shutdown", ({ reason }) => {
    kept[WAS_ON] = isOn() && reason !== "quit";
    watchPrompts(undefined);
    unquiet();
    link?.close();
    leader?.close();
    leader = undefined;
  });

  pi.registerCommand("april", {
    description: "Turn April on or off, in all sessions. learn <word, word>: names that she should know",
    handler: async (args, ctx) => {
      const taught = /^learn\s+(.+)$/s.exec(args.trim())?.[1];
      if (taught) {
        const words = learn(taught).join(", ");
        ctx.ui.notify(words ? `April knows ${words} now` : "April knew that already", "info");
        if (words && isOn()) link?.up({ learned: words });
        return;
      }
      if (isOn()) link?.turnOff();
      else await link?.turnOn();
    },
  });

  pi.on("before_agent_start", (event) => {
    // A section and not the whole prompt, which would cost the cached prefix.
    if (!isOn()) return;
    const names = readLexicon().join(", ");
    const april = names ? `${INSTRUCTIONS}\nNames the user often says, which dictation gets wrong: ${names}.` : INSTRUCTIONS;
    event.systemPromptOptions.sections = { ...event.systemPromptOptions.sections, april };
  });

  pi.on("input", async ({ text, source }) => {
    const wanted = source === "interactive" ? SWITCH.exec(text) : null;
    if (!wanted || !link) {
      member?.noteTask(text, source === "interactive");
      return { action: "continue" };
    }
    if (wanted[1]) await link.turnOn();
    else link.turnOff();
    return { action: "handled" };
  });
  pi.on("model_select", () => member?.publish());
  pi.on("agent_start", () => member?.noteRun(true));
  pi.on("session_before_compact", () => member?.noteCompaction(true));
  pi.on("session_compact", () => member?.noteCompaction(false));
  pi.on("session_compact_failed", () => member?.noteCompaction(false));

  pi.on("message_start", ({ message }) => {
    if (message.role !== "assistant") return;
    lines = new SayLines();
    hasSaid = false;
  });
  pi.on("message_update", ({ assistantMessageEvent: update }) => {
    if (isOn() && update.type === "text_delta") say(lines.take(update.delta));
  });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    hasFailed = message.stopReason === "error";
    const isWhole = message.stopReason !== "aborted" && !hasFailed;
    if (isWhole && isOn()) say(lines.end());
    reply = isWhole ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n") : "";
  });
  pi.on("agent_settled", () => {
    if (isOn() && hasFailed) member?.say("That failed. The error is on the screen.");
    // A small model can forget the "Say:" line, and silence would read as a hang.
    else if (isOn() && !hasSaid && reply) member?.say(summarize(reply));
    member?.noteRun(false);
  });

  // pi's own dialogs do not offer themselves, and must not wait without a word.
  pi.on("ui_prompt_start", ({ kind }) => {
    if (isOn() && kind !== "custom") member?.say("A question is waiting for your keyboard.");
  });
}
