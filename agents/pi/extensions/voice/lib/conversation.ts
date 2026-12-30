// The state of the voice: off, on for one utterance at a time, or hands-free. pi does not start to
// speak while the user does. The talk key stops it, and hands-free so does "hey pi": the
// microphone stays open while pi speaks, and everything without these words is taken for its echo.
// With a dialog open it is muted instead, so that pi cannot answer what it reads out.
//
// Trust boundary: the microphone hears everyone and everything in the room. Hands-free takes
// words only after the wake word or right after pi spoke, also for an open dialog, and a
// permission needs its confirm phrase on top: see spoken.ts.
import { findPrompt, type OpenPrompt } from "../../shared/open-prompts.ts";
import { FOLLOW_UP_MS, type Language, LOCALES, UNMUTE_DELAY_MS } from "../config.ts";
import { Listener, type ListenerEvents } from "./listener.ts";
import { findInterruption, parseCommand, stripWakeWord } from "./phrases.ts";
import { Speaker, type SpeakerEvents } from "./speaker.ts";
import { toSpoken } from "./spoken.ts";

export type Mode = "off" | "talk" | "hands-free";

/** steer: before the next step of a run. followUp: after the run. replace: ends the run first. */
export type Delivery = "steer" | "followUp" | "replace" | "command";

/** What one utterance began with. */
interface Beginning {
  at: number;
  prompt: OpenPrompt | undefined;
}

export interface Host {
  send(prompt: string, delivery: Delivery): void;
  /** The user is there, although no key was pressed. */
  noteInput(): void;
  abort(): void;
  compact(): void;
  listCommands(): string[];
  /** Names that the recognizer would not expect. */
  listWords(): string[];
  showStatus(text: string | undefined): void;
  warn(message: string): void;
}

export interface Parts {
  listen(locale: string, words: string[], events: ListenerEvents): Pick<Listener, "send" | "close">;
  speak(events: SpeakerEvents): Pick<Speaker, "warmUp" | "say" | "stop" | "dispose" | "isBusy">;
}

const REAL: Parts = {
  listen: (locale, words, events) => new Listener(locale, words, events),
  speak: (events) => new Speaker(events),
};

export class Conversation {
  mode: Mode = "off";
  private language: Language = "en";
  private readonly host: Host;
  private readonly parts: Parts;
  private readonly speaker: ReturnType<Parts["speak"]>;
  private listener: ReturnType<Parts["listen"]> | undefined;
  private spokeAt = 0;
  /** Set while the user speaks. */
  private beginning: Beginning | undefined;
  /** The user talks over pi, and what was heard so far has its echo in front. */
  private isInterrupting = false;
  /** What waits until the user has finished: muting now would lose their words. */
  private held: string[] = [];
  private unmute: NodeJS.Timeout | undefined;

  constructor(host: Host, parts: Parts = REAL) {
    this.host = host;
    this.parts = parts;
    this.speaker = parts.speak({
      onBusy: () => {
        clearTimeout(this.unmute);
        if (!this.canInterrupt) this.listener?.send("mute");
      },
      onIdle: () => this.afterSpeech(),
      onError: (message) => host.warn(message),
    });
  }

  start(mode: Exclude<Mode, "off">, language = this.language): void {
    this.close();
    this.mode = mode;
    this.language = language;
    if (mode === "hands-free") this.listen();
    else this.showIdle();
    const prompt = findPrompt();
    if (prompt) this.offer(prompt);
  }

  stop(): void {
    this.mode = "off";
    this.held = [];
    this.speaker.stop();
    this.close();
    this.host.showStatus(undefined);
  }

  dispose(): void {
    this.stop();
    this.speaker.dispose();
  }

  say(text: string): void {
    if (this.beginning) this.held.push(text);
    else if (this.mode !== "off") this.speaker.say(text);
  }

  /** The talk key: listen, or send what was said so far. It also shuts pi up. */
  talk(): void {
    if (this.speaker.isBusy) {
      this.speaker.stop();
      this.spokeAt = Date.now();
      if (this.mode !== "hands-free" && !this.listener) this.listen();
    } else if (this.mode === "hands-free") {
      // The key says that what comes next is meant for pi.
      this.spokeAt = Date.now();
      this.listener?.send("flush");
    } else if (this.listener) {
      this.listener.send("flush");
    } else {
      if (this.mode === "off") this.mode = "talk";
      this.listen();
    }
  }

  offer(prompt: OpenPrompt): void {
    if (this.speaker.isBusy && !this.beginning) this.listener?.send("mute");
    this.say(toSpoken(prompt).say());
  }

  hear(utterance: string): void {
    if (this.isEcho(utterance)) return;
    const beginning = this.beginning ?? this.begin();
    const text = this.takeAddressed(utterance.trim(), beginning);
    this.beginning = undefined;
    this.isInterrupting = false;
    // Without the key there is nothing to wait for after one utterance.
    if (this.mode === "talk") {
      this.close();
      this.showIdle();
    }
    const held = this.held.splice(0);
    if (!text) {
      held.forEach((line) => this.say(line));
      return;
    }
    // What was held is about the time before these words, except for a dialog.
    this.host.noteInput();
    this.act(text, beginning.prompt);
    const opened = findPrompt();
    if (opened && opened !== beginning.prompt) this.offer(opened);
  }

  private act(text: string, prompt: OpenPrompt | undefined): void {
    const command = parseCommand(text, this.host.listCommands());
    switch (command.kind) {
      case "quiet":
        this.speaker.stop();
        break;
      case "abort":
        this.speaker.stop();
        this.host.abort();
        break;
      case "off":
        this.stop();
        break;
      case "compact":
        this.host.compact();
        break;
      case "language":
        this.start(this.mode === "hands-free" ? "hands-free" : "talk", command.language);
        this.say(command.language === "sk" ? "Listening for Slovak." : "Listening for English.");
        break;
      default:
        // A dialog that opened while the user spoke is not what the words are about.
        if (prompt && prompt === findPrompt() && command.delivery === "steer") this.say(toSpoken(prompt).hear(text));
        else this.host.send(command.text, command.delivery);
    }
  }

  private begin(): Beginning {
    this.beginning = { at: Date.now(), prompt: findPrompt() };
    return this.beginning;
  }

  /** Hands-free only: undefined for words that were not meant for pi. */
  private takeAddressed(text: string, { at }: Beginning): string | undefined {
    if (this.isInterrupting) return findInterruption(text) ?? text;
    if (this.mode !== "hands-free") return text;
    const woken = stripWakeWord(text);
    if (woken !== undefined) return woken;
    return at - this.spokeAt < FOLLOW_UP_MS ? text : undefined;
  }

  private get canInterrupt(): boolean {
    return this.mode === "hands-free" && !findPrompt();
  }

  /** Stops pi at the first "hey pi" that it hears over its own voice. */
  private isEcho(text: string): boolean {
    if (this.isInterrupting || !this.speaker.isBusy || this.mode !== "hands-free") return false;
    if (!this.canInterrupt || findInterruption(text) === undefined) return true;
    this.isInterrupting = true;
    this.begin();
    this.speaker.stop();
    return false;
  }

  private listen(): void {
    // The key was pressed for what is open now.
    if (this.mode === "talk") this.begin();
    this.host.showStatus("voice: starting the microphone...");
    this.speaker.warmUp();
    this.listener = this.parts.listen(LOCALES[this.language], this.host.listWords(), {
      onReady: () => {
        if (this.speaker.isBusy && !this.canInterrupt) this.listener?.send("mute");
        this.host.showStatus(this.mode === "hands-free" ? "voice: hands-free" : "voice: listening");
      },
      onStatus: (text) => this.host.showStatus(`voice: ${text}`),
      onPartial: (text) => {
        if (this.isEcho(text)) return;
        if (!this.beginning) this.begin();
        this.host.showStatus(`voice: ${text.slice(-80)}`);
      },
      onUtterance: (text) => {
        if (this.mode === "hands-free") this.host.showStatus("voice: hands-free");
        this.hear(text);
      },
      onError: (message) => {
        this.host.warn(message);
        this.stop();
      },
    });
  }

  private close(): void {
    clearTimeout(this.unmute);
    this.listener?.close();
    this.listener = undefined;
    this.beginning = undefined;
    this.isInterrupting = false;
  }

  private showIdle(): void {
    this.host.showStatus(this.mode === "off" ? undefined : "voice: on");
  }

  private afterSpeech(): void {
    this.spokeAt = Date.now();
    if (this.isInterrupting) return;
    if (this.listener) {
      // Drops the echo that was heard so far.
      this.listener.send("mute");
      this.unmute = setTimeout(() => this.listener?.send("unmute"), UNMUTE_DELAY_MS);
    } else if (this.mode === "talk" && findPrompt()) {
      // A question was read out, so its answer is expected now.
      this.unmute = setTimeout(() => this.listen(), UNMUTE_DELAY_MS);
    }
  }
}
