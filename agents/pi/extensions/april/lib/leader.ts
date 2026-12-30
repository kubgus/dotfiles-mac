// April in the one session that leads: when she listens, thinks and speaks. What she thinks is
// mind.ts, and what touches pi is member.ts, in each session.
//
// A turn begins with her name, or with an answer to what she asked. She falls silent, and thinks
// as soon as the user pauses, but says and does nothing before they have finished: more words
// make her think again. News from the sessions waits until nobody speaks and nobody is expected to.
//
// Trust boundary: the ear gives only words with the name, or while an answer is expected, and then
// from a new recognizer that has not heard April. A sentence of hers with the name in it does not
// count, also not just after it. So her own voice can neither ask nor approve anything.
import { setTimeout as sleep } from "node:timers/promises";

import type { AssistantMessageEvent, Context, ToolCall } from "@earendil-works/pi-ai";

import { DONE_MS, ECHO_MS, EXPECT_MS, FAST_TIMEOUT_MS, LOCALES, MORE_MS, SETTLE_MS } from "../config.ts";
import { findFault } from "./dialog.ts";
import type { Guard } from "./guard.ts";
import { END_PROMPT, GATE_PROMPT, parseVerdict, type Verdict } from "./gate.ts";
import { Listener, type ListenerEvents, type ListenerOptions, type Microphone } from "./listener.ts";
import type { Conversation } from "./memory.ts";
import { Mind } from "./mind.ts";
import { dropEcho, findFixed, type Fixed, isCalled, stripName, summarize, toSpeakable } from "./phrases.ts";
import { findFolder, type Opening } from "./rex.ts";
import { describeNow, describeQuestion, describeSelf, type NamedSession, NEWS, secondsSince, TOOLS, toPrompt } from "./self.ts";
import { Speaker, type SpeakerEvents } from "./speaker.ts";
import type { Answer, Down, Output, SessionState, Status, Up } from "./types.ts";
import { matchOptions, normalizeWords } from "./words.ts";

export interface Host {
  guard: Guard;
  down(member: string, message: Down): void;
  stream(context: Context, signal: AbortSignal): AsyncIterable<AssistantMessageEvent>;
  ask(systemPrompt: string, content: string, signal: AbortSignal): Promise<string>;
  listOutputs(): Promise<Output[]>;
  useOutput(name: string): Promise<void>;
  listFolders(): string[];
  listTerminals(): Promise<string[]>;
  openSession(opening: Opening): Promise<void>;
  listNames(): string[];
  listWords(): string[];
  listCommands(): string[];
  readNotes(): string[];
  writeNotes(notes: string[]): void;
  save(conversation: Conversation): void;
  turnOff(): void;
  /** In all sessions. */
  show(status: Status): void;
  warn(message: string): void;
}

export interface Parts {
  listen(options: ListenerOptions, events: ListenerEvents): Pick<Listener, "send" | "close">;
  speak(events: SpeakerEvents): Pick<Speaker, "say" | "chime" | "stop" | "dispose" | "isBusy" | "lately">;
}

const REAL: Parts = {
  listen: (options, events) => new Listener(options, events),
  speak: (events) => new Speaker(events),
};

// These cannot wait for the end of a sentence.
const URGENT = new Set<Fixed>(["stop", "quiet", "deny"]);
// They can end the session that she speaks from.
const ENDS_SESSION = /^\/(new|reload|resume|fork|clone|tree)\b/;
// The ear answers a flush at once. If it does not, she must not stay deaf.
const SKIP_MS = 2_000;
const MEMO_CHARS = 1_500;

interface Turn {
  heard: string;
  /** Without the name. */
  text: string;
  changedAt: number;
  /** Said with the name, and not as an answer that was expected. */
  isNamed: boolean;
  /** April was speaking, so her voice can be in front of the name. */
  hasEcho: boolean;
  /** The ear has heard the end of it. */
  isOver: boolean;
  /** What she did not get to say, and what waited for the end of it. */
  unsaid: string[];
  later: Later[];
  /** Whether she was waiting for an answer, and whether to a permission. */
  wasExpecting: boolean;
  wasForPermission: boolean;
  /** The question of an agent that these words cut off. */
  cutQuestion?: News;
  /** The permission that these words answer without the name. */
  permission?: { member: string; id: number };
  thinking?: { text: string; stop: AbortController };
}

/** She has asked about opening just this one. The name is what the user has heard and agreed to. */
function hasOffered(said: string, name: string): boolean {
  return /\b(open|start|create|new|session|tab)\b[^?]*\?/i.test(said) && ` ${normalizeWords(said)} `.includes(` ${normalizeWords(name)} `);
}

interface Later {
  what: string;
  act(): void;
}

// Words for more than one session.
const ASKS_FOR_SEVERAL = /\b(both|all|every|each|everyone|everybody)\b|obom|oboch|obidv|všetk|každ/iu;

// What the user has to say so that something is kept for good. Not up to the model: see mind.ts.
const ASKS_TO_REMEMBER = /remember|note|keep in mind|don't forget|write down|pamät|poznač|nezabud/i;

interface News {
  member: string;
  /** Counts only while that question is open. */
  prompt?: number;
  content: string;
  /** Read out word for word, and not up to the model. */
  permission?: string;
  /** Without the model, while a session is local. */
  plain: string;
  isProgress?: boolean;
}

function toPermission(member: string, { id, say = "" }: NonNullable<SessionState["prompt"]>): News {
  return { member, prompt: id, content: "", permission: say, plain: say };
}

export class Leader {
  private readonly host: Host;
  private readonly parts: Parts;
  private readonly speaker: ReturnType<Parts["speak"]>;
  private readonly mind: Mind;
  private readonly sessions = new Map<string, SessionState>();
  private readonly conversation: Conversation;
  private listener: ReturnType<Parts["listen"]>;
  private outputs: Output[] = [];
  private terminals: string[] = [];
  private readonly folders: string[];
  /** What she said in the turn or the news before this one. */
  private lastSaid = "";
  /** What she says in this one, with what code says for her. */
  private saying = "";

  private turn: Turn | undefined;
  private settling: NodeJS.Timeout | undefined;
  /** What the ear still says about a turn that has been dealt with. */
  private isSkipping = false;
  private skipping: NodeJS.Timeout | undefined;

  private news: News[] = [];
  /** She thinks or speaks about something, and this ends it. */
  private busy: AbortController | undefined;
  /** For an answer without the name: armed until she is silent, then open for a while. */
  private window: "shut" | "armed" | "open" = "shut";
  private closing: NodeJS.Timeout | undefined;
  /** It was opened by a permission that was read out, and by nothing else. */
  private isForPermission = false;
  /** She is reading a permission right now. */
  private isReading = false;
  /** The permission that was read out. */
  private permission: { member: string; id: number } | undefined;
  /** The words of the turn that she acts on. */
  private said = "";
  /** For when she has finished speaking. */
  private later: Later[] = [];
  private isClosed = false;
  private isStarting = true;
  /** What she says now. */
  private sentence = "";
  /** The sessions as she has last seen them, because meanwhile one can leave or ask something else. */
  private seen: ReturnType<Leader["listSessions"]> = [];
  /** Where something went in this turn. */
  private reached = new Set<string>();
  /** The question of an agent that she tells, until she has said all of it. */
  private telling: News | undefined;
  /** The sessions whose question she has answered in this turn. */
  private answered = new Set<string>();
  /** The sessions whose open question she was reminded of in this turn. */
  private hinted = new Set<string>();
  /** Session and message of what went out in this turn. */
  private sent = new Set<string>();
  /** The answer that would have gone to several sessions, and was sent back to her once. */
  private split: ToolCall[] | undefined;
  private splitNames: string[] = [];
  /** The answer that a session got its message from. */
  private messaged = new Map<string, ToolCall[]>();
  /** Sessions that got a request by way of take_back in this turn. */
  private moved = new Set<string>();
  /** The answer whose calls she runs. */
  private calls: ToolCall[] = [];

  constructor(host: Host, saved: Conversation | undefined, parts: Parts = REAL) {
    this.host = host;
    this.parts = parts;
    this.conversation = saved ?? { messages: [], language: "en", microphone: "mac" };
    const onSay = (sentence: string) => {
      this.sentence = sentence;
      this.showStatus();
    };
    this.speaker = parts.speak({
      onSay: host.guard.wrap(onSay),
      onIdle: host.guard.wrap(() => this.onSilence()),
      onError: host.guard.wrap((message: string) => host.warn(message)),
    });
    this.mind = new Mind(
      {
        stream: (context, signal) => host.stream(context, signal),
        tools: TOOLS,
        describeSelf: () => describeSelf(host.listNames(), host.readNotes(), host.listCommands(), this.folders),
        describeNow: () => {
          this.seen = this.listSessions();
          return describeNow(this.seen, this.outputs, this.terminals);
        },
        act: (call, calls) => this.act(call, calls),
        say: (sentence) => {
          this.saying += ` ${sentence}`;
          this.speaker.say(toSpeakable(sentence));
        },
        remember: (messages) => {
          if (this.isClosed) return;
          this.conversation.messages = messages;
          host.save(this.conversation);
        },
      },
      this.conversation.messages,
    );
    this.folders = host.listFolders();
    this.listener = this.listen();
    this.lookAround();
  }

  close(): void {
    this.isClosed = true;
    [this.settling, this.skipping, this.closing].forEach((timer) => clearTimeout(timer));
    this.turn?.thinking?.stop.abort();
    this.busy?.abort();
    this.listener.close();
    this.speaker.dispose();
  }

  hearMember(member: string, message: Up | undefined): void {
    if (!message) {
      this.sessions.delete(member);
      this.news = this.news.filter((item) => item.member !== member);
      if (this.permission?.member === member) {
        this.permission = undefined;
        this.repeatPermissions();
      }
    } else if ("state" in message) {
      const before = this.sessions.get(member)?.prompt?.id;
      const isNew = !this.sessions.has(member);
      this.sessions.set(member, message.state);
      if (isNew) this.showStatus();
      if (before !== message.state.prompt?.id) this.onPrompt(member, message.state);
    } else if ("learned" in message) {
      this.listenAgain(`I will listen for ${message.learned}.`);
    } else if ("says" in message) {
      this.tell(this.sessions.size > 1 ? `${message.says.replace(/\.$/, "")}, for ${this.nameOf(member)}.` : message.says);
    } else {
      this.addNews(member, message);
    }
    this.goOn();
  }

  private after(ms: number, act: () => void): NodeJS.Timeout {
    return setTimeout(this.host.guard.wrap(act), ms);
  }

  // --- the ear ---

  private listen(): ReturnType<Parts["listen"]> {
    this.isStarting = true;
    this.showStatus();
    const { guard } = this.host;
    const { language, microphone } = this.conversation;
    return this.parts.listen({ locale: LOCALES[language], words: this.host.listWords(), microphone }, {
      onReady: guard.wrap(() => {
        this.isStarting = false;
        this.showStatus();
      }),
      onStatus: guard.wrap((text: string) => this.host.show({ mode: "starting", text })),
      onWake: guard.wrap(() => this.onWake()),
      onPartial: guard.wrap((text: string) => this.onWords(text, false)),
      onUtterance: guard.wrap((text: string) => this.onWords(text, true)),
      onError: guard.wrap((message: string) => {
        this.host.warn(message);
        if (microphone === "mac") this.goDeaf();
        else this.useMicrophone("mac", "I cannot reach your headphones, so I am on the Mac's microphone.");
      }),
    });
  }

  /** Said aloud, because nobody looks at the screen. */
  private goDeaf(): void {
    clearTimeout(this.settling);
    this.turn?.thinking?.stop.abort();
    this.turn = undefined;
    this.busy?.abort();
    this.busy = undefined;
    this.shut();
    this.speaker.stop();
    this.speaker.say("I cannot hear anything any more, so I turn myself off.");
    this.later = [{ what: "turning off", act: () => this.host.turnOff() }];
  }

  private listenAgain(say: string): void {
    this.listener.close();
    clearTimeout(this.settling);
    this.isSkipping = false;
    this.turn?.thinking?.stop.abort();
    this.turn = undefined;
    this.shut();
    this.host.save(this.conversation);
    this.listener = this.listen();
    this.speaker.say(say);
  }

  private useMicrophone(microphone: Microphone, say: string): void {
    this.conversation.microphone = microphone;
    this.listenAgain(say);
  }

  /** What comes and goes outside of pi. Without an answer the last one counts. */
  private lookAround(): void {
    this.host.listOutputs().then((outputs) => (this.outputs = outputs), () => {});
    this.host.listTerminals().then((terminals) => (this.terminals = terminals), () => {});
  }

  private onWake(): void {
    // Also as in "April's", which the ear takes for her name too.
    if (this.isSkipping || /apr[ií]l/i.test(this.speaker.lately)) {
      this.isSkipping = true;
      return;
    }
    // Her name in the middle of an answer changes nothing.
    if (this.turn) return;
    this.begin(true);
    this.speaker.chime();
    this.lookAround();
  }

  private begin(isNamed: boolean): Turn {
    const hasEcho = this.speaker.isBusy;
    // What she still thinks about is over as well. She remembers what of it she has said.
    this.busy?.abort();
    this.busy = undefined;
    const turn: Turn = { heard: "", text: "", changedAt: Date.now(), isNamed, hasEcho, isOver: false, unsaid: [], later: this.later, wasExpecting: this.window !== "shut", wasForPermission: this.isForPermission };
    if (!isNamed && this.isForPermission) turn.permission = this.permission;
    this.later = [];
    // First, so that the silence that follows starts nothing new.
    this.turn = turn;
    turn.unsaid = this.speaker.stop();
    turn.cutQuestion = this.telling;
    this.telling = undefined;
    // Without a "close", which would cut these words. The ear closes by itself after them.
    clearTimeout(this.closing);
    this.window = "shut";
    this.isReading = false;
    this.showStatus();
    return turn;
  }

  private onWords(heard: string, isOver: boolean): void {
    if (this.isSkipping) {
      if (isOver) this.stopSkipping();
      return;
    }
    const turn = this.turn ?? (this.window === "open" && heard ? this.begin(false) : undefined);
    if (!turn) return;
    turn.isOver = isOver;
    turn.heard = turn.isNamed && turn.hasEcho ? dropEcho(heard, turn.unsaid[0] ?? "") : heard;
    const text = turn.isNamed ? stripName(turn.heard, false) : heard.trim();
    if (normalizeWords(text) !== normalizeWords(turn.text)) turn.changedAt = Date.now();
    turn.text = text;
    this.showStatus();
    clearTimeout(this.settling);
    if (isOver) this.consider(turn);
    else this.settling = this.after(SETTLE_MS, () => this.consider(turn));
  }

  // --- a turn ---

  private consider(turn: Turn): void {
    const { text } = turn;
    if (!text) {
      if (turn.isOver) this.endEmpty(turn);
      return;
    }
    // She already thinks about these words.
    if (turn.thinking && normalizeWords(turn.thinking.text) === normalizeWords(text)) return;
    turn.thinking?.stop.abort();
    const stop = new AbortController();
    turn.thinking = { text, stop };
    this.showStatus();
    const fixed = this.findCommand(turn);
    const task = fixed ? this.followFixed(turn, fixed) : this.isLocal ? this.passOn(turn) : this.think(turn, stop);
    this.host.guard.run(() => task);
  }

  private findCommand(turn: Turn): Fixed | undefined {
    const fixed = findFixed(turn.isNamed ? stripName(turn.heard, turn.hasEcho) : turn.text);
    if (fixed !== "approve" && fixed !== "deny") return fixed;
    // Without the name only right after it was read, or somebody in the room could decide an old one.
    // With none to decide, it is an answer to April like any other.
    return (turn.isNamed ? this.permission : turn.permission) ? fixed : undefined;
  }

  private async think(turn: Turn, stop: AbortController): Promise<void> {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(FAST_TIMEOUT_MS)]);
    const verdict: Promise<Verdict> = this.host
      .ask(turn.isNamed ? GATE_PROMPT : END_PROMPT, `"${turn.heard}"`, signal)
      .then(parseVerdict)
      // Without the model, a name at the start or the end is how one calls somebody.
      .catch(() => ({ isForHer: isCalled(turn.heard), isDone: true }));
    const isReady = verdict.then(async ({ isForHer, isDone }) => {
      const isMeant = isForHer || !turn.isNamed;
      if (!(await this.hasFinished(turn, isDone ? DONE_MS : MORE_MS))) return false;
      // First, or the line would look idle until she speaks.
      if (isMeant) this.busy = stop;
      this.end(turn);
      if (isMeant) {
        this.isForPermission = false;
        this.said = turn.heard;
        this.saying = "";
        this.reached.clear();
        this.hinted.clear();
        this.sent.clear();
        this.split = undefined;
        this.messaged.clear();
        this.moved.clear();
        this.answered.clear();
      } else {
        this.resume(turn);
      }
      return isMeant;
    });
    const content = [
      ...(turn.unsaid.length > 0 ? [`(You were cut off. The user did not hear: ${JSON.stringify(turn.unsaid.join(" "))})`] : []),
      ...turn.later.map(({ what }) => `(They spoke before you had finished, so this did not happen: ${what}. If they still want it, do it again.)`),
      `The user said: ${JSON.stringify(turn.heard)}`,
    ].join("\n");
    const { said, done, error } = await this.mind.think({ content, canAct: true, signal: stop.signal, isReady });
    if (error) {
      this.host.warn(error.message);
      if (!(await isReady)) return;
      this.tell(done.length > 0 ? "I lost my model in the middle. What I said I pass on is sent." : "My model does not answer. Nothing was sent, so please say it again.");
    }
    // Held back from two sessions, and then not asked about.
    if (this.busy === stop && !error && this.split && !done.includes("send") && !this.saying.includes("?")) {
      this.tell(`Nothing is sent yet. Which one do you mean, ${this.splitNames.join(" or ")}?`);
    }
    // Not left to the model: the user has to hear that something happened, and where.
    const silent = [...this.reached].filter((name) => this.sessions.size > 1 && !said.toLowerCase().includes(name.toLowerCase()));
    if (this.busy === stop && !error) {
      if (silent.length > 0) this.tell(`That went to ${silent.join(" and ")}.`);
      else if (done.length > 0 && !this.saying) this.tell("Done.");
    }
    if (turn.cutQuestion && this.busy === stop && !said.includes("?")) this.askAgain(turn.cutQuestion);
    this.finish(stop, said);
  }

  /** After whatever the user wanted first, if nobody has answered it meanwhile. */
  private askAgain(item: News): void {
    const isOpen = this.sessions.get(item.member)?.prompt?.id === item.prompt;
    if (isOpen && !this.answered.has(item.member)) this.news.push(item);
  }

  /** It was not for her, so what it interrupted goes on. */
  private resume({ unsaid, later, wasExpecting, wasForPermission, cutQuestion }: Turn): void {
    unsaid.forEach((line) => this.speaker.say(line));
    this.telling = cutQuestion;
    this.later = [...later, ...this.later];
    if (!wasExpecting) return;
    this.window = "armed";
    this.isForPermission = wasForPermission;
    if (!this.speaker.isBusy) this.onSilence();
  }

  /** What she had announced, and the user has spoken before it. */
  private drop({ later }: Turn): void {
    if (later.length > 0) this.tell(`Then I leave out ${later.map(({ what }) => what).join(" and ")}.`);
  }

  /** What code says and not the model. She has to know it, or she contradicts herself. */
  private tell(text: string): void {
    this.saying += ` ${text}`;
    this.speaker.say(text);
    this.remember(`(You said aloud: ${JSON.stringify(text)})`);
  }

  /** Not while a session is local: her memory goes to the model later. */
  private remember(text: string): void {
    if (!this.isLocal) this.mind.note(text);
  }

  /** She has nothing more to say. After a question of hers an answer needs no name. */
  private finish(stop: AbortController, said: string): void {
    if (this.busy !== stop) {
      this.goOn();
      return;
    }
    this.busy = undefined;
    this.lastSaid = this.saying;
    if (said.includes("?") || this.saying.includes("?")) this.window = "armed";
    if (!this.speaker.isBusy) this.onSilence();
  }

  /** Waits for the end of the silence. False if there were more words, or the turn is over. */
  private async hasFinished(turn: Turn, silenceMs: number): Promise<boolean> {
    const { thinking } = turn;
    const isSame = () => this.turn === turn && turn.thinking === thinking && !thinking?.stop.signal.aborted;
    while (isSame() && !turn.isOver) {
      const left = turn.changedAt + silenceMs - Date.now();
      if (left <= 0) break;
      await sleep(Math.min(left, 200));
    }
    return isSame();
  }

  /** The turn is dealt with. More words belong to the next one. */
  private end(turn: Turn): void {
    clearTimeout(this.settling);
    this.turn = undefined;
    if (!turn.isOver) this.skipRest();
    this.showStatus();
  }

  /** The ear ends what it is at, and the words of that are dropped. */
  private skipRest(): void {
    this.isSkipping = true;
    this.listener.send("flush");
    clearTimeout(this.skipping);
    this.skipping = this.after(SKIP_MS, () => this.stopSkipping());
  }

  private stopSkipping(): void {
    clearTimeout(this.skipping);
    this.isSkipping = false;
  }

  private endEmpty(turn: Turn): void {
    this.end(turn);
    if (turn.heard) {
      this.speaker.say("Yes?");
      this.window = "armed";
      this.isForPermission = false;
      this.later = turn.later;
    } else {
      // The recognizer took the name back.
      this.resume(turn);
    }
    this.goOn();
  }

  private async followFixed(turn: Turn, fixed: Fixed): Promise<void> {
    if (!URGENT.has(fixed) && !(await this.hasFinished(turn, DONE_MS))) return;
    this.end(turn);
    this.remember(`The user said: ${JSON.stringify(turn.heard)}. That is a fixed command, and needs nothing of you.`);
    if (fixed !== "off") this.drop(turn);
    switch (fixed) {
      case "quiet":
        break;
      case "stop":
        // Said over her voice, it means the voice.
        if (!turn.hasEcho) this.stopWork();
        break;
      case "off":
        this.host.turnOff();
        return;
      default:
        if (this.permission) this.host.down(this.permission.member, { permission: fixed, prompt: this.permission.id });
    }
    this.goOn();
  }

  private stopWork(): void {
    const working = this.listSessions().filter(({ state }) => state.isBusy);
    const target = working.find(({ isLast }) => isLast) ?? (working.length === 1 ? working[0] : undefined);
    if (target) {
      this.host.down(target.member, { stop: true });
      this.tell(this.sessions.size > 1 ? `Stopped ${target.name}.` : "Stopped.");
    } else {
      this.tell(working.length === 0 ? "Nothing is running." : `Nothing is stopped yet. Which one, ${working.map(({ name }) => name).join(" or ")}?`);
      if (working.length > 0) this.window = "armed";
      this.isForPermission = false;
    }
  }

  // --- the sessions ---

  private listSessions(): (NamedSession & { member: string })[] {
    const all = [...this.sessions];
    const last = Math.max(...all.map(([, { usedAt }]) => usedAt));
    return all.map(([member, state], i) => {
      const twins = all.slice(0, i).filter(([, other]) => other.name === state.name).length;
      return { member, state, name: twins > 0 ? `${state.name} ${twins + 1}` : state.name, isLast: state.usedAt === last };
    });
  }

  /** One is enough: the fast model would see what all of them do. */
  private get isLocal(): boolean {
    return [...this.sessions.values()].some(({ isLocal }) => isLocal);
  }

  private nameOf(member: string): string {
    return this.listSessions().find((session) => session.member === member)?.name ?? "a session";
  }

  private onPrompt(member: string, { prompt }: SessionState): void {
    this.news = this.news.filter((item) => item.member !== member || item.prompt === undefined);
    if (this.permission?.member === member) {
      this.permission = undefined;
      // Decided at the keyboard while she reads it.
      if (this.isReading) this.speaker.stop();
      if (this.isForPermission) this.shut();
      this.repeatPermissions();
    }
    if (!prompt) return;
    const name = this.nameOf(member);
    const { question, say } = prompt;
    if (say) this.news.push(toPermission(member, prompt));
    if (!question) return;
    const listed = question.options.map((option, i) => `${i + 1}: ${option}.`).join(" ");
    this.news.push({ member, prompt: prompt.id, content: NEWS.asks(name, describeQuestion(question)), plain: `${question.title} ${listed}` });
  }

  /** Those that were read out before another one and got no answer. */
  private repeatPermissions(): void {
    for (const [member, { prompt }] of this.sessions) {
      const isWaiting = this.news.some((item) => item.member === member && item.permission);
      if (prompt?.say && !isWaiting && this.permission?.member !== member) this.news.push(toPermission(member, prompt));
    }
  }

  private addNews(member: string, message: Extract<Up, { done: unknown } | { event: string } | { progress: string }>): void {
    const name = this.nameOf(member);
    // Only the latest of what an agent said on its way is still worth a word.
    if (!("event" in message)) this.news = this.news.filter((item) => item.member !== member || !item.isProgress);
    if ("progress" in message) {
      if (!this.isLocal) this.news.push({ member, content: NEWS.progress(name, message.progress), plain: "", isProgress: true });
      return;
    }
    if ("event" in message) {
      this.news.push({ member, content: NEWS.event(name, message.event), plain: message.event });
      return;
    }
    const { text, hasFailed } = message.done;
    const content = hasFailed ? NEWS.failed(name, text) : NEWS.done(name, text);
    this.news.push({ member, content, plain: hasFailed ? "That failed. The error is on the screen." : summarize(text) });
  }

  /** The next news, if nobody speaks and nobody is expected to. */
  private goOn(): void {
    if (this.turn || this.busy || this.speaker.isBusy) return;
    this.runLater();
    if (this.window !== "shut") return;
    const item = this.news.shift();
    if (!item) return;
    const stop = new AbortController();
    this.busy = stop;
    this.saying = "";
    this.showStatus();
    this.isForPermission = item.permission !== undefined;
    this.telling = item.prompt === undefined || item.permission ? undefined : item;
    if (item.permission) {
      this.permission = { member: item.member, id: item.prompt as number };
      this.isReading = true;
      this.tell(this.sessions.size > 1 ? `From ${this.nameOf(item.member)}. ${item.permission}` : item.permission);
      this.finish(stop, "?");
      return;
    }
    if (this.isLocal) {
      this.tell(toSpeakable(this.sessions.size > 1 ? `From ${this.nameOf(item.member)}. ${item.plain}` : item.plain));
      this.finish(stop, item.prompt === undefined ? "" : "?");
      return;
    }
    this.host.guard.run(() => this.report(item, stop));
  }

  private async report(item: News, stop: AbortController): Promise<void> {
    const isReady = Promise.resolve(true);
    // What she says about it is what counts later, and not the whole answer of an agent.
    const memo = item.content.length > MEMO_CHARS ? `${item.content.slice(0, MEMO_CHARS)} [...]"` : item.content;
    const { said, error } = await this.mind.think({ content: item.content, memo, canAct: false, signal: stop.signal, isReady });
    // The user came first, and she had said nothing of it yet.
    if (!said && stop.signal.aborted) this.news.unshift(item);
    if (error) {
      this.host.warn(error.message);
      if (!said) this.tell(toSpeakable(item.plain));
    }
    this.finish(stop, item.prompt === undefined ? said : "?");
  }

  // --- what she does ---

  /** Without the model, while a session is local: the words go on as they are. */
  private async passOn(turn: Turn): Promise<void> {
    if (!(await this.hasFinished(turn, DONE_MS))) return;
    this.end(turn);
    const target = this.listSessions().find(({ isLast }) => isLast);
    if (!target || (turn.isNamed && !isCalled(turn.heard))) {
      this.resume(turn);
      this.goOn();
      return;
    }
    this.drop(turn);
    const { member, state } = target;
    const question = state.prompt?.question;
    const picked = question ? matchOptions(turn.text, question.options) : [];
    if (question && state.prompt && (picked.length > 0 || question.options.length === 0)) {
      this.host.down(member, { answer: picked.length > 0 ? { picked } : { picked, note: turn.text }, prompt: state.prompt.id });
    } else {
      this.host.down(member, { message: turn.heard, said: turn.heard });
    }
    this.goOn();
  }

  private async act({ name, arguments: given }: ToolCall, calls: ToolCall[]): Promise<{ text: string; isError?: boolean; again?: boolean }> {
    const text = (key: string) => (typeof given[key] === "string" ? (given[key] as string).trim() : "");
    const fail = (reason: string) => ({ text: reason, isError: true });
    switch (name) {
      case "remember":
        if (!ASKS_TO_REMEMBER.test(this.said)) return fail("the user has not asked you to remember anything in these words");
        this.host.writeNotes([...this.host.readNotes(), text("note").replace(/\s+/g, " ")]);
        return { text: "Noted." };
      case "forget": {
        const notes = this.host.readNotes();
        this.host.writeNotes(notes.filter((_, i) => i !== Number(given.number) - 1));
        return { text: "Removed." };
      }
      case "microphone":
        this.useMicrophone(text("where") === "headphones" ? "headphones" : "mac", "");
        return { text: "Done." };
      case "language":
        this.conversation.language = text("language") === "sk" ? "sk" : "en";
        this.listenAgain("");
        return { text: "Done." };
      case "sound": {
        const output = this.outputs.find((known) => known.name === text("output"));
        if (!output) return fail(`there is only: ${this.outputs.map((known) => known.name).join(", ")}`);
        return this.host.useOutput(output.name).then(() => ({ text: "Done." }), () => fail("that did not work"));
      }
      case "open_session":
        return this.open({ folder: text("folder"), name: text("name"), inside: text("inside") || undefined, message: text("message") || undefined });
      case "turn_off":
        this.later.push({ what: "turning off", act: () => this.host.turnOff() });
        return { text: "You go to sleep after this sentence." };
      case "send":
        this.calls = calls;
        return this.holdBack(calls) ?? this.actInSession(name, given, text);
      case "take_back":
        return this.moveRequest(given, text);
      default:
        return this.actInSession(name, given, text);
    }
  }

  /** One sentence is mostly meant for one session, so more than one is sent only on a second thought. */
  private holdBack(calls: ToolCall[]): { text: string; isError: boolean } | undefined {
    const sends = calls.filter(({ name }) => name === "send").map((call) => String(call.arguments.session));
    // A name that no session has is refused anyway.
    const names = new Set(sends.filter((name) => this.findSession(name)).map((name) => name.toLowerCase()));
    if (names.size < 2 || ASKS_FOR_SEVERAL.test(this.said)) return undefined;
    this.split ??= calls;
    if (this.split !== calls) return undefined;
    this.splitNames = [...names];
    return { text: `Not sent: this would go to ${[...names].join(" and ")}. If they asked for each of them, send it again. If you do not know which one they meant, send nothing and ask them.`, isError: true };
  }

  /** Takes back, and sends it where it belongs in one go, so that no half of a correction is left out. */
  private moveRequest(given: ToolCall["arguments"], text: (key: string) => string): { text: string; isError?: boolean; again?: boolean } {
    const to = text("belongs_to");
    const target = to.toLowerCase() === "none" ? undefined : this.findSession(to);
    if (to.toLowerCase() !== "none" && (!target || !text("request"))) {
      return { text: 'Nothing done. Name the session that it belongs to and the request for it, or "none".', isError: true };
    }
    const taken = this.actInSession("take_back", given, text);
    if (taken.isError || !target) return taken;
    if (this.reached.has(target.name)) return { text: `${taken.text} ${target.name} has the request already.` };
    const moved = this.actInSession("send", { session: target.name, message: text("request"), when: "after_this_step" }, (key) =>
      key === "session" ? target.name : key === "message" ? text("request") : "",
    );
    if (!moved.isError) this.moved.add(target.member);
    return { text: `${taken.text} ${target.name}: ${moved.text}`, isError: moved.isError };
  }

  private findSession(name: string): (typeof this.seen)[number] | undefined {
    return this.seen.find((session) => this.sessions.has(session.member) && session.name.toLowerCase() === name.toLowerCase());
  }

  /** Not up to the model alone: she must have asked the user about it aloud, right before this turn. */
  private async open(opening: Opening): Promise<{ text: string; isError?: boolean; again?: boolean }> {
    if (!findFolder(opening.folder)) return { text: `There is no folder ${opening.folder}. Ask which one they mean.`, isError: true };
    if (!opening.name) return { text: "It needs a name.", isError: true };
    if (!hasOffered(this.lastSaid, opening.name)) {
      const place = opening.folder.replace(/^~\/?$/, "your home folder").replace(/^.*\//, "");
      const kind = opening.inside ? `a tab called ${opening.name} in ${opening.inside}` : `a session called ${opening.name}`;
      if (!hasOffered(this.saying, opening.name)) this.tell(`Should I open ${kind}, in ${place}?`);
      return { text: "Not opened yet: they have been asked, and have to agree first. Say nothing more now. If they agree, use this again with the same name." };
    }
    const message = opening.message && toPrompt(opening.message, this.said);
    return this.host.openSession({ ...opening, message }).then(
      () => ({ text: "Opened. It joins the list of sessions in a few seconds." }),
      (error: Error) => ({ text: error.message, isError: true }),
    );
  }

  private actInSession(name: string, given: ToolCall["arguments"], text: (key: string) => string): { text: string; isError?: boolean; again?: boolean } {
    const target = this.findSession(text("session"));
    if (!target) return { text: `There is no such session. There is: ${this.listSessions().map((session) => session.name).join(", ")}`, isError: true };
    // Only reading, so it is not told as a message that went somewhere.
    if (name === "look") return { text: this.look(target.member), again: true };
    const result = this.actOn(target, name, given, text);
    // What was taken back did not go there.
    if (!result.isError && name !== "take_back") this.reached.add(target.name);
    return result;
  }

  /** In quotes, because an agent wrote much of it. */
  private look(member: string): string {
    const { activity = [], tool } = this.sessions.get(member) as SessionState;
    const running = tool ? `Running now: ${tool.name}, for ${secondsSince(tool.since)} s.` : "No tool runs now.";
    return `${running} The latest steps, the oldest first: ${JSON.stringify(activity)}. Now answer the user from this, or ask them.`;
  }

  private actOn(
    target: ReturnType<Leader["listSessions"]>[number],
    name: string,
    given: ToolCall["arguments"],
    text: (key: string) => string,
  ): { text: string; isError?: boolean; again?: boolean } {
    const { member, state } = target;
    const { said } = this;
    // What follows without a name of a session is about this one.
    const latest = this.sessions.get(member) ?? state;
    this.sessions.set(member, { ...latest, usedAt: Date.now() });
    switch (name) {
      case "send":
        if (this.answered.has(member)) return { text: "Not sent: the answer has reached it, and that is enough." };
        // An agent that asks reads nothing else before it has the answer.
        if (state.prompt?.question && !this.hinted.has(member)) {
          this.hinted.add(member);
          return { text: "Not sent: this agent waits for the answer to its question. If this is the answer, use answer. If it is something else, send it again.", isError: true };
        }
        // A second session stopped for one sentence has mostly not been asked for.
        if (given.when === "now" && state.isBusy && this.reached.size > 0 && !this.reached.has(target.name) && !this.hinted.has(member)) {
          this.hinted.add(member);
          return { text: `Not sent: this would stop ${target.name} too. Send it again only if their words were also about ${target.name}.`, isError: true };
        }
        const sending = `${member}\n${normalizeWords(text("message"))}`;
        if (this.moved.has(member)) return { text: "Not sent: it got the request when you took it back from the other one." };
        if (this.messaged.get(member) === this.calls) return { text: "Not sent: it has your message from this answer already. One for each session, with all of it." };
        this.messaged.set(member, this.calls);
        if (this.sent.has(sending)) return { text: "Not sent again: it has exactly this already." };
        this.sent.add(sending);
        this.host.down(member, { message: text("message"), said, ...(given.when === "now" ? { isNow: true } : {}) });
        if (!state.isBusy) return { text: "Passed on. It starts now." };
        if (given.when === "now") return { text: "Stopped, and passed on. It reads this now." };
        return { text: `Passed on. It reads this after its step${state.tool ? ` with ${state.tool.name}, which has run for ${secondsSince(state.tool.since)} s` : ""}.` };
      case "take_back":
        this.host.down(member, { takeBack: text("message"), said });
        return { text: "Taken back, nothing was stopped." };
      case "stop":
        this.host.down(member, { stop: true });
        return { text: state.isBusy ? "Stopped." : "It was not working." };
      case "command": {
        const run = () => this.host.down(member, { command: text("command"), said });
        if (!ENDS_SESSION.test(text("command"))) {
          run();
          return { text: "It runs. If it fails, you get news." };
        }
        this.later.push({ what: `${text("command").replace("/", "")} in ${target.name}`, act: run });
        return { text: "It runs when you have finished speaking." };
      }
      case "answer":
        return this.answer(target, given, text("words"));
      default:
        return { text: "There is no such tool.", isError: true };
    }
  }

  private answer({ member, state }: { member: string; state: SessionState }, given: ToolCall["arguments"], words: string): { text: string; isError?: boolean } {
    if (!state.prompt) return { text: "No question is open there any more. Use send.", isError: true };
    const picked = Array.isArray(given.picks) ? given.picks.map((n) => Number(n) - 1) : [];
    const answer: Answer = { picked, ...(words ? { note: words } : {}), ...(given.refuse === true ? { isCancel: true } : {}) };
    if (picked.length === 0 && !words && given.refuse !== true && given.leave_to_agent !== true) return { text: "What did they choose?", isError: true };
    const fault = findFault(answer, state.prompt);
    if (fault) return { text: fault, isError: true };
    this.host.down(member, { answer, prompt: state.prompt.id });
    this.answered.add(member);
    return { text: "Answered." };
  }

  // --- the voice ---

  private showStatus(): void {
    if (!this.isClosed) this.host.show(this.describeStatus());
  }

  private describeStatus(): Status {
    if (this.isStarting) return { mode: "starting" };
    if (this.turn) return { mode: this.isDeciding(this.turn) ? "thinking" : "listening", text: this.turn.text };
    // Until the sound of her first sentence is made, there is nothing to hear yet.
    if (this.speaker.isBusy && this.sentence) return { mode: "speaking", text: this.sentence };
    if (this.busy || this.speaker.isBusy) return { mode: "thinking" };
    return { mode: this.window === "open" ? "waiting" : "idle" };
  }

  private isDeciding({ thinking, text }: Turn): boolean {
    return thinking !== undefined && normalizeWords(thinking.text) === normalizeWords(text);
  }

  private onSilence(): void {
    this.sentence = "";
    this.showStatus();
    // The ear has heard her own name, and would not notice that of the user until a long pause.
    if (this.isSkipping && !this.turn) this.skipRest();
    this.isReading = false;
    if (!this.turn && !this.busy) this.telling = undefined;
    if (this.turn || this.busy) return;
    this.runLater();
    if (this.window !== "armed") {
      this.goOn();
      return;
    }
    clearTimeout(this.closing);
    this.closing = this.after(ECHO_MS, () => {
      // Her next silence comes back here.
      if (this.speaker.isBusy) return;
      this.window = "open";
      this.listener.send("open");
      this.showStatus();
      this.closing = this.after(EXPECT_MS, () => {
        this.shut();
        this.goOn();
      });
    });
  }

  private runLater(): void {
    this.later.splice(0).forEach(({ act }) => act());
  }

  private shut(): void {
    clearTimeout(this.closing);
    if (this.window === "open") this.listener.send("close");
    this.window = "shut";
    this.showStatus();
  }
}
