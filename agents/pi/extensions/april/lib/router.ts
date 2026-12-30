// The fast model. It decides where the words of the user go and says one sentence, or finds out
// which answer to a question they mean. It never writes the words that the main agent or a dialog
// gets: those are always the user's own. Only the note next to them says what it said aloud. It sees no file, no tool result and no permission dialog.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { toLine } from "../../peers/lib/text.ts";
import { FAST_MODELS, FAST_TIMEOUT_MS } from "../config.ts";
import type { Output, SessionState } from "./types.ts";

const ROUTES = ["ignore", "wait", "answer", "reply", "interrupt", "headphones", "mac", "output", "off", "sk", "en", "send"] as const;

export interface Decision {
  route: (typeof ROUTES)[number];
  /** Index in the list of sessions. */
  session: number;
  say: string;
  /** For "output": one of the names it was given. */
  output?: string;
}

/** picked: indexes of options. hasNote: the words say more than the options do. */
export type Reading =
  | { kind: "answer"; picked: number[]; hasNote: boolean }
  | { kind: "skip" | "repeat" | "cancel" | "unclear" };

const ROUTER = `You are April, the voice of coding agents that work in several sessions. A microphone in the room gives you every sentence that has the word "April" in it, dictated, so words that sound alike can be wrong. A slower main agent in each session does the work. You decide at once where the words go.

First: is the sentence said TO you, or not? It is said to you if "April" calls you, usually at the start or the end: "April, run it", "is that right, April?", "thanks April". It is not said to you if April is the month, or if somebody talks ABOUT you to another person, with "she", "it" or a sentence that has April as its subject or object: "ask April", "April broke it again", "April is a nice name". Then the route is IGNORE, also for a question. The same in Slovak: "Apríl, spusti to" is said to you, "April to pokazila" is not.

Reply with exactly one line and nothing else, no reasoning and no correction. It is one of the routes below, the name of a session, a bar, and a sentence. Examples:
SEND website | On it.
INTERRUPT backend | Okay, stopping that.
ANSWER website | You're welcome.
IGNORE website |

The routes:
IGNORE - not said to you.
WAIT - said to you, but the sentence is clearly not finished.
INTERRUPT - the session is busy and the user rejects what it does right now: "no, not that one", "don't touch that", "drop it, we keep it as it was". It is stopped at once and then gets the words. An addition or a wish for later is no reason to stop.
ANSWER - thanks, small talk, or how it is going, if the list of sessions fully answers it. Never for "why", for your opinion ("is this good, April?") or for anything you would have to guess or look up: that is SEND. Also to ask which session is meant, if you really cannot tell.
HEADPHONES - you should listen through the microphone of the headphones from now on. Only if they speak of listening, the microphone or the input.
MAC - you should listen through the microphone of the Mac again. Only then, too.
OUTPUT - the sound should play somewhere else, for example "use my headphones" or "put it on the speakers". In place of the session, write the name of the audio output from the list, exactly, like "OUTPUT LG TV | Switching to the TV."
OFF - you should go away, sleep or stop listening.
SK or EN - you should listen for Slovak, or for English, from now on.
SEND - everything else: tasks, questions, opinions, additions, another model or setting. The main agent can do all of that and knows what was talked about. If it is busy, it gets the words before its next step. When in doubt between SEND and ANSWER, use SEND.
The session is a name from the list. The user means the last used one, unless the words are about the work or the name of another one: then take that.
The sentence is what you say aloud, short and natural, in English even if the user speaks Slovak. For SEND and INTERRUPT at most six words, like "On it." or "Okay, stopping that." Never claim that work is done, never say that something is impossible. Empty for WAIT and IGNORE.`;

/** Only while there is one: otherwise the model takes much for an answer. */
const REPLY = `
REPLY - an answer to the open question of that session. The sentence stays empty.`;

const READER = `The user was asked a question and answered by voice, dictated, so words that sound alike can be wrong. Find out what they mean. Reply with one line and nothing else:
PICK and the numbers of the options they chose, for example "PICK 2" or "PICK 1 3". Add the word NOTE at the end if they said something that the options do not say, for example "PICK 2 NOTE".
NOTE if they answered in their own words and no option fits.
SKIP if they leave the decision to the agent.
REPEAT if they want to hear the question again.
CANCEL if they refuse to answer at all.
UNCLEAR if you cannot tell, or if they talked to someone else.`;

/** Two sessions in one folder have the same name. */
function listNames(sessions: SessionState[]): string[] {
  return sessions.map(({ name }, i) => {
    const line = toLine(name).replaceAll("|", " ");
    const before = sessions.slice(0, i).filter((other) => other.name === name).length;
    return before > 0 ? `${line} ${before + 1}` : line;
  });
}

/** It answered with something else than a route, which it does for a sentence that is not for it. */
export class NoRoute extends Error {}

export function describeSessions(sessions: SessionState[], last: number): string {
  const names = listNames(sessions);
  return sessions
    .map(({ folder, isBusy, task, lastSaid, prompt }, i) =>
      [
        `- ${names[i]}${i === last ? " (last used)" : ""}, in ${folder}, ${isBusy ? "busy" : "idle"}`,
        ...(task ? [`  ${isBusy ? "task" : "last task"}: ${task}`] : []),
        ...(lastSaid ? [`  last said: ${lastSaid}`] : []),
        ...(prompt ? [`  open question: ${prompt.isPermission ? "a permission, which only takes approve or deny" : prompt.say}`] : []),
      ].join("\n"),
    )
    .join("\n");
}

const HEADPHONES = "headphones or speaker over Bluetooth";

/** A pair of headphones can be called "device 2". */
function describeOutput({ name, kind }: Output): string {
  return `${name} (${kind === "Bluetooth" ? HEADPHONES : kind})`;
}

/** By its name, or as the only one over Bluetooth if the model wrote what it is. */
function findOutput(written: string, outputs: Output[]): string | undefined {
  const named = outputs.find(({ name }) => written.startsWith(name));
  if (named) return named.name;
  const wireless = outputs.filter(({ kind }) => kind === "Bluetooth");
  return /headphone|bluetooth|airpod|earbud/i.test(written) && wireless.length === 1 ? wireless[0].name : undefined;
}

export function parseDecision(reply: string, sessions: SessionState[], last: number, outputs: Output[] = []): Decision {
  const [target, say = ""] = reply.trim().split("\n")[0].split("|");
  const [, word = "", name = ""] = /^\W*([A-Z]+)\b\s*(.*)$/.exec(target.trim()) ?? [];
  const route = ROUTES.find((known) => known === word.toLowerCase());
  if (!route) throw new NoRoute(`the fast model gave no route: ${reply.slice(0, 80)}`);
  if (route === "output") return { route, session: last, say: say.trim(), output: findOutput(name.trim(), outputs) };
  const session = listNames(sessions).findIndex((known) => known.toLowerCase() === name.trim().toLowerCase());
  return { route, session: session < 0 ? last : session, say: say.trim() };
}

export function parseReading(reply: string, count: number): Reading {
  const line = reply.trim().split("\n")[0].toUpperCase();
  for (const kind of ["skip", "repeat", "cancel"] as const) {
    if (line.startsWith(kind.toUpperCase())) return { kind };
  }
  const picked = [...new Set((line.match(/\d+/g) ?? []).map((n) => Number(n) - 1))];
  const hasNote = line.includes("NOTE");
  const isValid = picked.every((i) => i >= 0 && i < count) && (picked.length > 0 || hasNote);
  return isValid ? { kind: "answer", picked, hasNote } : { kind: "unclear" };
}

/** By the version in the name, so that a new one is used as soon as pi knows it. */
export function findFastModel(ctx: ExtensionContext) {
  const version = (id: string) => {
    const [, major, minor] = FAST_MODELS.id.exec(id) ?? [];
    return Number(major) * 100 + Number(minor);
  };
  const models = ctx.modelRegistry.getAvailable().filter(({ provider, id }) => provider === FAST_MODELS.provider && FAST_MODELS.id.test(id));
  const [newest] = models.sort((a, b) => version(b.id) - version(a.id));
  if (!newest) throw new Error(`no login for a fast model of ${FAST_MODELS.provider}`);
  return newest;
}

/** Opens the connection while the user still speaks. After a pause the first request takes longer. */
export async function warmUp(ctx: ExtensionContext): Promise<void> {
  await ask(ctx, "Reply with OK.", "OK?").catch(() => {});
}

async function ask(ctx: ExtensionContext, systemPrompt: string, content: string, signal?: AbortSignal): Promise<string> {
  const model = findFastModel(ctx);
  const timeout = AbortSignal.timeout(FAST_TIMEOUT_MS);
  const context = { systemPrompt, messages: [{ role: "user" as const, content, timestamp: Date.now() }] };
  const options = { maxTokens: 120, signal: signal ? AbortSignal.any([signal, timeout]) : timeout };
  let text = "";
  for await (const event of ctx.modelRegistry.streamSimple(model, context, options)) {
    if (event.type === "text_delta") text += event.delta;
    // All answers are one line, and what comes after it only costs time.
    if (text.trimStart().includes("\n")) break;
    if (event.type === "error") throw new Error(event.error.errorMessage ?? "the fast model failed");
  }
  return text;
}

export async function decide(
  ctx: ExtensionContext,
  words: string,
  sessions: SessionState[],
  last: number,
  outputs: Output[],
  signal: AbortSignal,
): Promise<Decision> {
  const hasQuestion = sessions.some(({ prompt }) => prompt);
  const system = hasQuestion ? ROUTER.replace("\nINTERRUPT", `${REPLY}\nINTERRUPT`) : ROUTER;
  const reply = await ask(ctx, system, `Sessions:\n${describeSessions(sessions, last)}\n\nAudio outputs: ${outputs.map(describeOutput).join(", ") || "none"}\n\nThe user said: ${words}`, signal);
  return parseDecision(reply, sessions, last, outputs);
}

export async function readAnswer(ctx: ExtensionContext, words: string, title: string, options: string[]): Promise<Reading> {
  const listed = options.map((option, i) => `${i + 1}. ${option}`).join("\n");
  const reply = await ask(ctx, READER, `Question: ${title}\n${listed || "(no options, any answer is a NOTE)"}\n\nThe user said: ${words}`);
  return parseReading(reply, options.length);
}
