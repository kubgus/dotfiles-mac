// April herself, in the one session that leads: hears the user, decides where the words go, and
// speaks for all sessions. It touches no pi: that is member.ts, in each session.
//
// A turn begins with the name, or with an answer to what April asked. The fast model gets the
// words as soon as the user seems to have finished, and what it says counts only if no more words
// came meanwhile. April does not begin to speak during a turn, and falls silent when one begins.
//
// Trust boundary: the ear gives only words with the name, or while an answer is expected, and then
// from a new recognizer that has not heard April. While she speaks it needs the name, and that
// does not count around a sentence of hers that has it. So her own voice cannot approve anything.
import { setTimeout as sleep } from "node:timers/promises";

import { ECHO_MS, EXPECT_MS, FINISHED_MS, type Language, LOCALES, SETTLE_MS } from "../config.ts";
import { Listener, type ListenerEvents, type ListenerOptions, type Microphone } from "./listener.ts";
import { dropEcho, findFixed, type Fixed, isCalled, stripName, toSpeakable } from "./phrases.ts";
import { type Abilities, type Decision, NoRoute } from "./router.ts";
import { Speaker, type SpeakerEvents } from "./speaker.ts";
import type { Down, Output, SessionState, Up } from "./types.ts";
import { normalizeWords } from "./words.ts";

export interface Host {
  down(member: string, message: Down): void;
  decide(words: string, sessions: SessionState[], last: number, abilities: Abilities, signal: AbortSignal): Promise<Decision>;
  /** The fast model is needed soon. */
  warmUp(): void;
  listOutputs(): Promise<Output[]>;
  useOutput(name: string): Promise<void>;
  listWords(): string[];
  listCommands(): string[];
  turnOff(): void;
  showStatus(text: string): void;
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

/** These cannot wait for the end of a sentence. */
const URGENT = new Set<Fixed>(["stop", "quiet", "deny"]);
// The ear answers a flush at once. If it does not, she must not stay deaf.
const SKIP_MS = 2_000;

interface Prompt {
  member: string;
  id: number;
}

interface Turn {
  /** With the name, for the fast model: "in April" is not said to her. */
  heard: string;
  text: string;
  /** When the last new word came. */
  changedAt: number;
  /** What she did not get to say, for a turn that is not for her. */
  unsaid: string[];
  /** Said with the name, and not as an answer that was expected. */
  isNamed: boolean;
  /** Commands that waited for the end of her sentence. */
  postponed: (() => void)[];
  /** April was speaking, so her voice can be in front of the name. */
  hasEcho: boolean;
  /** The ear has heard the end of it. */
  isOver: boolean;
  /** What was last given to the fast model. */
  considered?: string;
  deciding?: AbortController;
}

interface Session {
  state: SessionState;
  /** When the user last spoke to it. */
  spokenAt: number;
}

export class Leader {
  private readonly host: Host;
  private readonly parts: Parts;
  private readonly speaker: ReturnType<Parts["speak"]>;
  private readonly sessions = new Map<string, Session>();
  private listener: ReturnType<Parts["listen"]>;
  private language: Language = "en";
  /** Always the Mac at the start: that of Bluetooth headphones ruins the music on them. */
  private microphone: Microphone = "mac";
  private turn: Turn | undefined;
  private settling: NodeJS.Timeout | undefined;
  /** What the ear still says about a turn that has been dealt with. */
  private isSkipping = false;
  private skipping: NodeJS.Timeout | undefined;
  private held: { member?: string; text: string }[] = [];
  /** The question that was read out and has no answer yet. */
  private asked: Prompt | undefined;
  private isReading = false;
  /** An answer without the name is welcome once April is silent. */
  private willExpect = false;
  /** A sentence that waits for the user to say which session it is for. */
  private unsure: string | undefined;
  private isExpecting = false;
  private expecting: NodeJS.Timeout | undefined;
  /** For when she has finished: a command can end the session that she speaks from. */
  private later: (() => void)[] = [];
  /** For the agent of each session: what April did and said there since its last words. */
  private readonly notes = new Map<string, string[]>();
  /** What can play sound, asked anew at each wake: headphones come and go. */
  private outputs: Promise<Output[]> = Promise.resolve([]);

  constructor(host: Host, parts: Parts = REAL) {
    this.host = host;
    this.parts = parts;
    this.speaker = parts.speak({ onIdle: () => this.onSilence(), onError: (message) => host.warn(message) });
    this.listener = this.listen();
  }

  close(): void {
    clearTimeout(this.settling);
    clearTimeout(this.skipping);
    clearTimeout(this.expecting);
    this.turn?.deciding?.abort();
    this.listener.close();
    this.speaker.dispose();
  }

  hearMember(member: string, message: Up | undefined): void {
    if (!message) {
      this.sessions.delete(member);
    } else if ("learned" in message) {
      this.listenAgain(`I will listen for ${message.learned}.`);
    } else if ("say" in message) {
      this.say(message.say, member);
    } else {
      this.sessions.set(member, { spokenAt: 0, ...this.sessions.get(member), state: message.state });
    }
    this.followPrompts();
  }

  // --- the ear ---

  private listen(): ReturnType<Parts["listen"]> {
    this.host.showStatus("April: waking up...");
    const options = { locale: LOCALES[this.language], words: this.host.listWords(), microphone: this.microphone };
    return this.parts.listen(options, {
      onReady: () => this.host.showStatus("April"),
      onStatus: (text) => this.host.showStatus(`April: ${text}`),
      onWake: () => this.onWake(),
      onPartial: (text) => this.onWords(text, false),
      onUtterance: (text) => this.onWords(text, true),
      onError: (message) => {
        this.host.warn(message);
        if (this.microphone === "mac") {
          this.host.turnOff();
          return;
        }
        this.microphone = "mac";
        this.listenAgain("I cannot reach your headphones, so I am on the Mac's microphone.");
      },
    });
  }

  private listenAgain(say: string): void {
    this.listener.close();
    this.isSkipping = false;
    this.isExpecting = false;
    clearTimeout(this.settling);
    this.turn?.deciding?.abort();
    this.turn = undefined;
    this.listener = this.listen();
    this.say(say);
    this.goOn();
  }

  private useMicrophone(microphone: Microphone): void {
    this.microphone = microphone;
    this.listenAgain(microphone === "mac" ? "I am on the Mac's microphone." : "I am on your headphones now.");
  }

  private onWake(): void {
    // Her own sentence has the name in it.
    const own = normalizeWords(this.speaker.lately).split(" ");
    if (this.isSkipping || own.some((word) => word === "april" || word === "apríl")) {
      this.isSkipping = true;
      return;
    }
    this.begin(true);
    this.speaker.chime();
    this.outputs = this.host.listOutputs().catch(() => []);
    if (!this.isLocal) this.host.warmUp();
  }

  private begin(isNamed: boolean): Turn {
    const hasEcho = this.speaker.isBusy;
    // Before the stop, which would run them.
    const postponed = this.later.splice(0);
    const unsaid = this.speaker.stop();
    const turn: Turn = { heard: "", text: "", changedAt: Date.now(), unsaid, postponed, isNamed, hasEcho, isOver: false };
    this.turn = turn;
    // Without a "close": it would cut these words. The ear closes by itself after them.
    clearTimeout(this.expecting);
    this.isExpecting = false;
    this.host.showStatus("April: listening");
    return turn;
  }

  private onWords(heard: string, isOver: boolean): void {
    if (this.isSkipping) {
      this.isSkipping = !isOver;
      return;
    }
    const isAnswer = this.isExpecting && heard !== "";
    const turn = this.turn ?? (isAnswer ? this.begin(false) : undefined);
    if (!turn) return;
    turn.isOver = isOver;
    // An answer without the name was said to her as well.
    if (!turn.isNamed) turn.heard = heard && `April, ${heard}`;
    else turn.heard = turn.hasEcho ? dropEcho(heard, turn.unsaid[0] ?? "") : heard;
    const before = normalizeWords(turn.text);
    turn.text = stripName(heard, turn.hasEcho);
    if (normalizeWords(turn.text) !== before) turn.changedAt = Date.now();
    this.host.showStatus(`April: ${turn.text.slice(-80)}`);
    clearTimeout(this.settling);
    if (normalizeWords(turn.text) !== normalizeWords(turn.considered ?? "")) turn.deciding?.abort();
    if (isOver) void this.consider(turn);
    else this.settling = setTimeout(() => void this.consider(turn), SETTLE_MS);
  }

  // --- a turn ---

  private async consider(turn: Turn): Promise<void> {
    const { text } = turn;
    if (!text) {
      if (!turn.isOver) return;
      if (turn.heard) {
        this.askBack(turn);
        return;
      }
      // The recognizer took the name back.
      this.end(turn);
      this.resume(turn);
      this.goOn();
      return;
    }
    const fixed = findFixed(text);
    if (fixed && (URGENT.has(fixed) || (await this.hasFinished(turn, text)))) {
      this.end(turn);
      this.obey(fixed, turn);
      this.goOn();
      return;
    }
    if (fixed) return;
    if (!turn.isNamed && this.asked) {
      const { asked } = this;
      if (!(await this.hasFinished(turn, text))) return;
      this.end(turn);
      this.answer(asked, text);
      this.goOn();
      return;
    }
    // The end came while the fast model still works on the same words.
    const isDeciding = turn.deciding && !turn.deciding.signal.aborted;
    if (isDeciding && normalizeWords(text) === normalizeWords(turn.considered ?? "")) return;
    turn.considered = text;
    turn.deciding = new AbortController();
    const decision = await this.route(turn, turn.deciding.signal);
    if (!decision || !(await this.hasFinished(turn, text))) return;
    if (decision.route === "wait" && !turn.isOver) {
      turn.deciding = undefined;
      return;
    }
    this.end(turn);
    if (decision.route === "ignore") this.resume(turn);
    else this.act(decision, turn);
    this.goOn();
  }

  /** It was not for her, so what it interrupted goes on. */
  private resume({ unsaid, postponed }: Turn): void {
    unsaid.forEach((line) => this.speaker.say(line));
    if (this.speaker.isBusy) this.later.push(...postponed);
    else postponed.forEach((act) => act());
  }

  /** Waits for the end of the silence. False if there were more words, or the turn is over. */
  private async hasFinished(turn: Turn, text: string): Promise<boolean> {
    const isSame = () => this.turn === turn && normalizeWords(turn.text) === normalizeWords(text);
    const left = turn.changedAt + FINISHED_MS - Date.now();
    if (isSame() && !turn.isOver && left > 0) await sleep(left);
    return isSame();
  }

  /** The turn is dealt with. More words belong to the next one. */
  private end(turn: Turn): void {
    clearTimeout(this.settling);
    turn.deciding?.abort();
    this.turn = undefined;
    if (!turn.isOver) {
      this.isSkipping = true;
      this.listener.send("flush");
      clearTimeout(this.skipping);
      this.skipping = setTimeout(() => (this.isSkipping = false), SKIP_MS);
    }
    this.host.showStatus("April");
  }

  /** What waited during the turn. */
  private goOn(): void {
    this.held.splice(0).forEach(({ text, member }) => this.say(text, member));
    this.followPrompts();
  }

  private askBack(turn: Turn): void {
    this.end(turn);
    this.say("Yes?");
    this.expect();
    this.goOn();
  }

  /** Undefined if the turn has gone on. */
  private async route({ heard }: Turn, signal: AbortSignal): Promise<Decision | undefined> {
    const ids = [...this.sessions.keys()];
    const last = Math.max(0, ids.indexOf(this.last ?? ""));
    const states = [...this.sessions.values()].map(({ state }) => state);
    const plain: Decision = { route: isCalled(heard) ? "send" : "ignore", session: last, say: "" };
    if (this.isLocal) return plain;
    try {
      const decision = await this.host.decide(heard, states, last, { outputs: await this.outputs, commands: this.host.listCommands(), unsure: this.unsure }, signal);
      return signal.aborted ? undefined : decision;
    } catch (error) {
      if (signal.aborted) return undefined;
      // Too slow or not reachable: the main agent can still make sense of it.
      return error instanceof NoRoute ? { ...plain, route: "ignore" } : plain;
    }
  }

  private async moveSound(output: string | undefined): Promise<void> {
    if (!output) {
      const names = (await this.outputs).map(({ name }) => name).join(", ");
      this.say(`I cannot find that one. There is: ${names}. Which one?`);
      this.expect();
      return;
    }
    // Said there, so that the user hears that it worked.
    await this.host.useOutput(output).then(
      () => this.say(`The sound is on ${output} now.`),
      () => this.say(`I could not switch to ${output}.`),
    );
  }

  private command(member: string, command: string, words: string, say: string): void {
    this.touch(member);
    this.say(say);
    const run = () => this.host.down(member, { command, words });
    if (this.speaker.isBusy) this.later.push(run);
    else run();
  }

  private note(member: string, text: string): void {
    this.notes.set(member, [...(this.notes.get(member) ?? []), text]);
  }

  private act({ route, session, say, output, command }: Decision, turn: Turn): void {
    // With the name, because "April" can also be the month in it.
    const { unsure } = this;
    this.unsure = undefined;
    const words = route === "that" && unsure ? unsure : turn.heard;
    const member = [...this.sessions.keys()][session];
    if (route === "listen_headphones" || route === "listen_mac") {
      this.useMicrophone(route === "listen_mac" ? "mac" : "headphones");
      return;
    }
    if (route === "output") {
      void this.moveSound(output);
      return;
    }
    if (route === "off" || route === "sk" || route === "en") {
      this.obey(route, turn);
      return;
    }
    if (!member) return;
    if (route === "unsure") {
      this.unsure = turn.heard;
      this.say(say || "Which session do you mean?");
      this.expect();
      return;
    }
    if (route === "switch") {
      this.touch(member);
      this.say(say);
      return;
    }
    if (route === "command" && command) {
      this.command(member, command, words, say);
      return;
    }
    if (route === "answer") {
      this.note(member, `The user said "${words}", and you answered "${say}".`);
      this.say(say);
      if (say.endsWith("?")) this.expect();
      return;
    }
    const open = this.sessions.get(member)?.state.prompt;
    if (route === "reply" && open) {
      this.answer({ member, id: open.id }, turn.text);
      return;
    }
    this.touch(member);
    if (route === "interrupt" && this.sessions.get(member)?.state.isBusy) {
      this.host.down(member, { stop: true });
      this.held = this.held.filter((line) => line.member !== member);
      this.note(member, "You stopped the work that ran, because these words sounded like the user does not want it. What was done so far stays.");
    }
    if (say) this.note(member, `You already said "${say}" to the user.`);
    const note = this.notes.get(member)?.join("\n");
    this.host.down(member, { words, ...(note ? { note } : {}) });
    this.notes.delete(member);
    if (say) this.say(say);
  }

  private obey(fixed: Fixed, turn: Turn): void {
    switch (fixed) {
      case "quiet":
        this.held = [];
        break;
      case "stop":
        this.held = [];
        // Said over her voice, it means the voice.
        if (!turn.hasEcho && this.last) this.host.down(this.last, { stop: true });
        break;
      case "off":
        this.host.turnOff();
        break;
      case "approve":
      case "deny":
        if (this.asked) this.answer(this.asked, fixed);
        else this.say("There is nothing to approve.");
        break;
      case "new":
      case "compact":
        if (this.last) this.command(this.last, `/${fixed}`, turn.text, fixed === "new" ? "A new session." : "Compacting.");
        break;
      case "headphones":
      case "mac":
        this.useMicrophone(fixed);
        break;
      default:
        this.language = fixed;
        this.listenAgain(fixed === "sk" ? "I listen for Slovak now." : "I listen for English now.");
    }
  }

  // --- the sessions ---

  /** The one that the user typed in or spoke to last. */
  private get last(): string | undefined {
    const usedAt = ({ spokenAt, state }: Session) => Math.max(spokenAt, state.usedAt);
    return [...this.sessions].sort(([, a], [, b]) => usedAt(b) - usedAt(a))[0]?.[0];
  }

  /** One is enough: the fast model would see what all of them do. */
  private get isLocal(): boolean {
    return [...this.sessions.values()].some(({ state }) => state.isLocal);
  }

  private touch(member: string): void {
    const session = this.sessions.get(member);
    if (session) session.spokenAt = Date.now();
  }

  private answer({ member, id }: Prompt, words: string): void {
    this.touch(member);
    // The next question comes back as a new state, and is read out then. If this was no answer, the
    // next try needs the name, or the talk in a room would be read as one again and again.
    this.host.down(member, { answer: words, prompt: id, isLocal: this.isLocal });
  }

  /** Reads out one question at a time, and forgets one that was answered at the keyboard. */
  private followPrompts(): void {
    if (this.asked && this.sessions.get(this.asked.member)?.state.prompt?.id !== this.asked.id) {
      this.asked = undefined;
      this.willExpect = false;
      this.stopExpecting();
      // Answered at the keyboard while she still reads it.
      if (this.isReading) this.speaker.stop();
      this.isReading = false;
    }
    if (this.asked || this.turn) return;
    const found = [...this.sessions].find(([, { state }]) => state.prompt);
    const prompt = found?.[1].state.prompt;
    if (!found || !prompt) return;
    this.asked = { member: found[0], id: prompt.id };
    this.say(prompt.say, found[0]);
    this.isReading = this.speaker.isBusy;
    this.expect();
  }

  // --- the voice ---

  private say(text: string, member?: string): void {
    if (this.turn) {
      this.held.push({ text, member });
      return;
    }
    const spoken = toSpeakable(text);
    if (!spoken) return;
    // Her voice must not be taken for the answer, so the ear opens again after it.
    if (this.isExpecting) {
      this.stopExpecting();
      this.willExpect = true;
    }
    const name = member && member !== this.last && this.sessions.size > 1 ? this.sessions.get(member)?.state.name : undefined;
    this.speaker.say(name ? `From ${name}: ${spoken}` : spoken);
  }

  private expect(): void {
    this.willExpect = true;
    if (!this.speaker.isBusy) this.onSilence();
  }

  private onSilence(): void {
    this.later.splice(0).forEach((act) => act());
    this.isReading = false;
    if (this.turn || !this.willExpect) return;
    clearTimeout(this.expecting);
    this.expecting = setTimeout(() => {
      this.willExpect = false;
      this.isExpecting = true;
      this.listener.send("open");
      this.expecting = setTimeout(() => this.stopExpecting(), EXPECT_MS);
    }, ECHO_MS);
  }

  private stopExpecting(): void {
    clearTimeout(this.expecting);
    if (!this.isExpecting) return;
    this.isExpecting = false;
    this.listener.send("close");
  }
}
