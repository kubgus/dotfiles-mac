// April, the voice of pi: one conversation across all sessions. "start april" or /april turns her on
// in all of them, "stop april" or /april off again. She passes on to the agents what the user says,
// and tells the user what they answer. An agent knows nothing of her but her messages.
//
// What she hears stays in the ear (agents/pi/april/main.swift) unless her name is in it, or she has
// just asked something. Speech is recognized and made on this Mac. A sentence with her name, the
// last messages of all sessions and her memory go to the fast model, but not while a session runs a
// local one. One session leads: see lib/link.ts.
//
// Known gaps as of 2026-12-30. In april-live.ts she misses some of the talks: she can send a request
// twice, take one back and not pass it on, or ask two agents where she should ask the user which one.
// pi's built-in questions take only the keyboard. News she has not told is lost when the leading
// session closes. Not tried: Linux, Slovak with a real voice, the headphones' microphone.
import { randomUUID } from "node:crypto";

import type { Context } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { watchPrompts } from "../shared/open-prompts.ts";
import { FOLDER, WORDS } from "./config.ts";
import { listCommands } from "./lib/commands.ts";
import { Guard } from "./lib/guard.ts";
import { Leader } from "./lib/leader.ts";
import { learn, readLexicon } from "./lib/lexicon.ts";
import { Link } from "./lib/link.ts";
import { Member } from "./lib/member.ts";
import { type Conversation, forgetConversation, loadConversation, readNotes, saveConversation, writeNotes } from "./lib/memory.ts";
import { askFast, streamFast } from "./lib/model.ts";
import { listOutputs, useOutput } from "./lib/outputs.ts";
import { quietTerminal } from "./lib/quiet-terminal.ts";
import { listFolders, listTerminals, openSession } from "./lib/rex.ts";
import { renderStatus } from "./lib/status.ts";
import type { Down, Status, Up } from "./lib/types.ts";

// Typed alone, it is for this extension and costs no turn of the agent.
const SWITCH = /^\s*(?:(start|wake up|turn on)|(?:stop|turn off))\s+april\s*[.!]?\s*$/i;

// /reload and /new end this instance and start the next one, and April stays on.
const WAS_ON = Symbol.for("april.was-on");
const kept = globalThis as { [WAS_ON]?: boolean };

export default function (pi: ExtensionAPI) {
  let link: Link<Up, Down> | undefined;
  let leader: Leader | undefined;
  let member: Member | undefined;
  let guard: Guard | undefined;
  let unquiet = () => {};
  /** Of the last message of the model. */
  let reply: string | undefined;
  let hasFailed = false;

  const isOn = () => link?.isOn === true;
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    const id = randomUUID();
    const safe = new Guard((error) => warn(error.message));
    guard = safe;
    const warn = (message: string) => ctx.ui.notify(`April: ${message}`, "error");
    const showStatus = (text: string | undefined) => ctx.ui.setStatus("april", text);
    const own = new Member(pi, ctx, safe, (message) => link?.up(message));
    const listWords = () => [
      ...WORDS,
      ...readLexicon(),
      // "claude-opus-5-6" is said as "Opus".
      ...ctx.scopedModels.flatMap(({ model }) => model.id.split(/[-.]/).filter((part) => /^[a-z]{4,}$/i.test(part))),
    ];
    member = own;
    link = new Link<Up, Down>(FOLDER, id, {
      onJoin: safe.wrap((isLeader: boolean, isAgain: boolean) => {
        if (isLeader) {
          const host = {
            guard: safe,
            down: (to: string, message: Down) => link?.down(to, message),
            stream: (context: Context, signal: AbortSignal) => streamFast(ctx, context, signal),
            ask: (system: string, content: string, signal: AbortSignal) => askFast(ctx, system, content, signal),
            listOutputs,
            useOutput,
            listFolders,
            listTerminals: async () => (await listTerminals()).map(({ label }) => label),
            openSession,
            listNames: readLexicon,
            listWords,
            listCommands: () => listCommands(pi, ctx),
            readNotes,
            writeNotes,
            save: (conversation: Conversation) => saveConversation(conversation),
            turnOff: () => link?.turnOff(),
            show: (status: Status) => link?.downToAll({ status }),
            warn,
          };
          leader = new Leader(host, isAgain ? loadConversation() : undefined);
        } else {
          showStatus(renderStatus({ mode: "idle" }, ctx.ui.theme));
        }
        unquiet();
        unquiet = quietTerminal();
        own.publish();
      }),
      onOff: safe.wrap(() => {
        leader?.close();
        // After it, because what she still thinks about would be saved again.
        if (leader) forgetConversation();
        leader = undefined;
        unquiet();
        showStatus(undefined);
      }),
      onDown: safe.wrap((message: Down) => {
        if (!("status" in message)) return own.hear(message);
        showStatus(renderStatus(message.status, ctx.ui.theme));
      }),
      onUp: safe.wrap((from: string, message: Up | undefined) => leader?.hearMember(from, message)),
      onError: safe.wrap(warn),
    });
    watchPrompts(safe.wrap(() => own.publish()));
    if (kept[WAS_ON]) void link.turnOn(true);
    kept[WAS_ON] = false;
  });

  pi.on("session_shutdown", ({ reason }) => {
    kept[WAS_ON] = isOn() && reason !== "quit";
    guard?.end();
    watchPrompts(undefined);
    unquiet();
    const isLast = reason === "quit" && link?.isAlone === true;
    link?.close();
    leader?.close();
    leader = undefined;
    if (isLast) forgetConversation();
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

  pi.on("input", async ({ text, source }) => {
    const wanted = source === "interactive" ? SWITCH.exec(text) : null;
    if (!wanted || !link) {
      member?.noteUser(text);
      return { action: "continue" };
    }
    if (wanted[1]) await link.turnOn();
    else link.turnOff();
    return { action: "handled" };
  });
  pi.on("model_select", () => member?.publish());
  pi.on("agent_start", () => {
    reply = undefined;
    member?.noteStart();
  });
  pi.on("session_before_compact", () => member?.noteCompaction(true));
  pi.on("session_compact", () => member?.noteCompaction(false));
  pi.on("session_compact_failed", () => member?.noteCompaction(false));

  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    hasFailed = message.stopReason === "error";
    const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
    if (hasFailed) reply = message.errorMessage ?? "an error";
    else reply = message.stopReason === "aborted" ? undefined : text || reply;
    if (message.stopReason === "toolUse" && text.trim()) member?.noteProgress(text);
  });
  pi.on("turn_end", (event) => {
    const message = event.outcome === "completed" ? member?.takeForTurn() : undefined;
    return message && { entries: [...event.entries, { type: "custom_message" as const, ...message }], continue: true };
  });
  pi.on("agent_settled", () => member?.noteEnd(reply, hasFailed));
  pi.on("tool_execution_start", ({ toolCallId, toolName, args }) => member?.noteToolStart(toolCallId, toolName, args));
  pi.on("tool_execution_end", ({ toolCallId, isError }) => member?.noteToolEnd(toolCallId, isError));

  // pi's own dialogs do not offer themselves, and must not wait without a word.
  pi.on("ui_prompt_start", ({ kind, title }) => {
    if (isOn() && kind !== "custom") link?.up({ event: `A question waits, and only the keyboard can answer it: ${title ?? kind}` });
  });
}
