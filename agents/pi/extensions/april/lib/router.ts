// The fast model. It decides where the words of the user go and says one sentence, or finds out
// which answer to a question they mean. It never writes the words that the main agent or a dialog
// gets: those are always the user's own. Only the note next to them says what it said aloud. It sees no file, no tool result and no permission dialog.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { toLine } from "../../peers/lib/text.ts";
import { FAST_MODELS, FAST_TIMEOUT_MS } from "../config.ts";
import type { Output, SessionState } from "./types.ts";

const ROUTES = ["ignore", "wait", "answer", "reply", "interrupt", "listen_headphones", "listen_mac", "output", "off", "sk", "en", "command", "switch", "unsure", "that", "send"] as const;

export interface Decision {
  route: (typeof ROUTES)[number];
  /** Index in the list of sessions. */
  session: number;
  say: string;
  /** For "output": one of the names it was given. */
  output?: string;
  /** For "command": with the slash, and what belongs behind it. */
  command?: string;
}

/** What she can do beside talking to the agents. */
export interface Abilities {
  outputs: Output[];
  /** One line each. */
  commands: string[];
  /** The words that she did not know a session for, if she has just asked. */
  unsure?: string;
}

/** picked: indexes of options. hasNote: the words say more than the options do. */
export type Reading =
  | { kind: "answer"; picked: number[]; hasNote: boolean }
  | { kind: "skip" | "repeat" | "cancel" | "unclear" };

// Two questions at the same time, because one prompt for both did each of them worse. Both live
// from their examples: rules alone did not get "April broke it" and "April, it broke" apart.
const GATE = `Sentences with the word "April", from a microphone in a room. April is a month and also the name of a voice assistant. For each one, say whether the speaker calls her by her name to speak to her (TO), or not (ABOUT). Reply with TO or ABOUT and nothing else.

"April, run the tests" TO
"April stop" TO
"April could you check it once more" TO
"April summarize that" TO
"April this looks wrong" TO
"no April not there" TO
"April forget it" TO
"is that right April" TO
"nice work April" TO
"okay April the second one" TO
"April do you know when we fly" TO
"April move it to the first of April" TO
"we fly in April" ABOUT
"it is due in April, right?" ABOUT
"April broke it again" ABOUT
"April does not understand me" ABOUT
"have you met April?" ABOUT
"tell April to stop" ABOUT
"wait, I am talking to April" ABOUT
"I asked April and she fixed it" ABOUT
"April spusti to" TO
"April pozri sa na to" TO
"April to zase pokazila" ABOUT
"dal som to April" ABOUT
"nech sa na to pozrie April" ABOUT
"počkaj, bavím sa s April" ABOUT
"v apríli máme voľno" ABOUT`;

const ROUTER = `You are April, the voice of coding agents that work in several sessions. The user speaks to you, dictated, so words that sound alike can be wrong. A slower main agent in each session does the work. You decide at once where the words go.

Reply with exactly one line and nothing else, no reasoning and no correction. It is one of the routes below, the name of a session, a bar, and a sentence. Examples, for a session "shop" that was used last and is busy with its cart, and an idle session "blog" where recipes were written before:
April, add a test for that too -> SEND shop | On it.
April, is it going to need a migration? -> SEND shop | Let me ask.
is that a good idea, April? -> SEND shop | Let me ask.
April, the pictures in the blog are too big -> SEND blog | On it.
April, yes, go ahead -> SEND shop | On it.
April, did you put the soup in there too? -> SEND blog | Let me ask.
April, let's go to the recipes -> SWITCH blog | The blog, then.
April, I want to talk to the other one -> SWITCH blog | The blog, then.
April, is the invoice ready? -> UNSURE shop | For the shop, or the blog?
April, no, not in the cart -> INTERRUPT shop | Okay, stopping that.
April, hold on, wrong file -> INTERRUPT shop | Stopping.
April, what is going on? -> ANSWER shop | The shop is busy with its cart, and the blog is idle.
well done, April -> ANSWER shop | Thank you.
April, take the smaller model -> COMMAND shop /model anthropic/claude-haiku-5-5 | Switching to Haiku.
April, clean start for the blog -> COMMAND blog /new | A fresh start.
April, show me what we talked about last week -> COMMAND shop /resume | Here are the earlier ones.
April, listen through the laptop -> LISTEN_MAC shop | Back on the Mac.
April, use the microphone of the laptop again -> LISTEN_MAC shop | Back on the Mac.
April, it does not work -> SEND shop | Let me look.
April, urob to znova -> SEND shop | On it.
April, that's all for today -> OFF shop | Good night.
April, and could you maybe -> WAIT shop |

The routes:
WAIT - the sentence is clearly not finished.
INTERRUPT - the session is busy and the user rejects what it does right now: "no, not that one", "don't touch that", "drop it, we keep it as it was". It is stopped at once and then gets the words. An addition or a wish for later is no reason to stop.
ANSWER - thanks, small talk, or what the sessions are doing, as far as the list says it. The list is all you know of them, and much happens there that is not in it. So what an agent plans or can do, why something is so, whether it did something, or an opinion is SEND, to the session it is about. Never answer no for an agent. Also to ask which session is meant, if you really cannot tell.
LISTEN_HEADPHONES - you should listen through the microphone of the headphones from now on. Only if they speak of listening, the microphone or the input.
LISTEN_MAC - you should listen through the microphone of the Mac again. Only then, too.
OUTPUT - the sound should play somewhere else, for example "use my headphones" or "put it on the speakers". In place of the session, write the name of the audio output from the list, exactly, like "OUTPUT LG TV | Switching to the TV."
OFF - you should go away, sleep or stop listening.
SK or EN - you should listen for Slovak, or for English, from now on.
COMMAND - they ask for something that a command from the list does, such as another model or thinking level, a new session, or to compact. Write it behind the session: "COMMAND website /new | A fresh start." or "COMMAND backend /thinking high | Thinking harder." Only a command from the list, and not for work in their project that only sounds like one.
SEND - everything else: tasks, questions, opinions, additions. The main agent can do all of that and knows what was talked about. If it is busy, it gets the words before its next step. When in doubt between SEND and ANSWER, use SEND.
SWITCH - they only want to go to a session of the list or talk to it. To open or show a thing is a task, and an older session that is not in the list is COMMAND /resume.
UNSURE - it is a task or a question, but it is about a thing that fits none of the sessions, or two of them equally well. Then ask which one, with their names. Not for words that only make sense after what was said last, such as "do that again" or "and commit it".
The session is a name from the list. Choose it by what the words are about: compare them with everything that was asked and said in each session, also some time ago. Dictation can write a name differently each time. Only if the words name no thing at all, or fit the last used session as well as another, take the last used one.
The sentence is what you say aloud, short and natural, in English even if the user speaks Slovak. For SEND and INTERRUPT at most six words, like "On it." or "Okay, stopping that." Never claim that work is done, never say that something is impossible. Empty for WAIT.`;

/** Only after she asked which session. */
const THAT = `
THAT - they answer your question which session they meant. Write that session.`;

/** Only while there is one: otherwise the model takes much for an answer. */
const REPLY = `
REPLY - an answer to the open question of that session, for example only the name of one of its options. This goes before COMMAND. The sentence stays empty.`;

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

/** It answered with something else than a route. */
export class NoRoute extends Error {}

export function describeSessions(sessions: SessionState[], last: number): string {
  const names = listNames(sessions);
  return sessions
    .map(({ folder, isBusy, asked, lastSaid, prompt }, i) =>
      [
        `- ${names[i]}${i === last ? " (last used)" : ""}, in ${folder}, ${isBusy ? "busy" : "idle"}`,
        ...(asked.length > 0 ? [`  asked there, the newest first: ${asked.map((text) => `"${text}"`).join(", ")}`] : []),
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
  const [, word = "", name = "", command] = /^\W*([A-Z_]+)\b\s*([^/]*)(\/.*)?$/.exec(target.trim()) ?? [];
  const route = ROUTES.find((known) => known === word.toLowerCase());
  if (!route) throw new NoRoute(`the fast model gave no route: ${reply.slice(0, 80)}`);
  if (route === "output") return { route, session: last, say: say.trim(), output: findOutput(name.trim(), outputs) };
  const session = listNames(sessions).findIndex((known) => known.toLowerCase() === name.trim().toLowerCase());
  // It wants to ask the agent, and only a sent sentence does that.
  if (route === "answer" && /^let me (ask|check|look)/i.test(say.trim())) return { route: "send", session: session < 0 ? last : session, say: say.trim() };
  if (route === "command" && !command) throw new NoRoute(`a command without its name: ${reply.slice(0, 80)}`);
  return { route, session: session < 0 ? last : session, say: say.trim(), ...(command ? { command } : {}) };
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
  { outputs, commands, unsure }: Abilities,
  signal: AbortSignal,
): Promise<Decision> {
  const hasQuestion = sessions.some(({ prompt }) => prompt);
  const router = unsure ? ROUTER.replace("\nINTERRUPT - ", `${THAT}\nINTERRUPT - `) : ROUTER;
  const system = hasQuestion ? router.replace("\nINTERRUPT - ", `${REPLY}\nINTERRUPT - `) : router;
  const gate = ask(ctx, GATE, `"${words}"`, signal);
  const routing = ask(ctx, system, `Sessions:\n${describeSessions(sessions, last)}\n\nAudio outputs: ${outputs.map(describeOutput).join(", ") || "none"}\n\nCommands:\n${commands.join("\n")}\n\n${unsure ? `They said before: ${unsure}\nYou asked which session they mean.\n` : ""}The user said: ${words}`, signal);
  // Whichever fails first is reported, and the other one then has nobody who waits for it.
  const [reach, reply] = await Promise.all([gate, routing]);
  if (/\bABOUT\b/.test(reach)) return { route: "ignore", session: last, say: "" };
  return parseDecision(reply, sessions, last, outputs);
}

export async function readAnswer(ctx: ExtensionContext, words: string, title: string, options: string[]): Promise<Reading> {
  const listed = options.map((option, i) => `${i + 1}. ${option}`).join("\n");
  const reply = await ask(ctx, READER, `Question: ${title}\n${listed || "(no options, any answer is a NOTE)"}\n\nThe user said: ${words}`);
  return parseReading(reply, options.length);
}
