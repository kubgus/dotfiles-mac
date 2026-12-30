// Says texts one after another: Kokoro in a process that stays loaded makes a wav for each
// sentence, and the next one is made while the player plays the one before.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { CHIME, PLAYER, SPEAKER } from "../config.ts";
import { splitSentences } from "./phrases.ts";

const LATE_MS = 1_500;

export interface SpeakerEvents {
  onSay(sentence: string): void;
  onIdle(): void;
  onError(message: string): void;
}

interface Line {
  text: string;
  wav: Promise<string>;
}

export class Speaker {
  private readonly events: SpeakerEvents;
  private readonly folder = mkdtempSync(join(tmpdir(), "april-"));
  private synth: ChildProcess | undefined;
  private player: ChildProcess | undefined;
  /** One for each text that Kokoro still works on, in order. */
  private waiting: { path: string; resolve(path: string): void; reject(error: Error): void }[] = [];
  private lines: Line[] = [];
  private count = 0;
  private isDisposed = false;
  isBusy = false;
  /** The sentence that plays now. */
  current = "";
  private said: { text: string; endedAt: number }[] = [];

  constructor(events: SpeakerEvents) {
    this.events = events;
    // Now, so that the first sentence does not wait for the model.
    this.synth = this.start();
  }

  say(text: string): void {
    if (this.isDisposed) return;
    this.lines.push(...splitSentences(text).map((sentence) => ({ text: sentence, wav: this.synthesize(sentence) })));
    if (this.isBusy || this.lines.length === 0) return;
    this.isBusy = true;
    void this.run();
  }

  /** What the ear can have heard of her: it is late, and the room rings. */
  get lately(): string {
    const recent = this.said.filter(({ endedAt }) => Date.now() - endedAt < LATE_MS).map(({ text }) => text);
    return [...recent, this.current].join(" ");
  }

  chime(): void {
    if (CHIME) spawn(PLAYER, CHIME, { stdio: "ignore" }).on("error", () => {});
  }

  /** Returns what was not said to its end. */
  stop(): string[] {
    const rest = [this.current, ...this.lines.map(({ text }) => text)].filter(Boolean);
    this.lines = [];
    this.player?.kill();
    return rest;
  }

  dispose(): void {
    this.isDisposed = true;
    this.stop();
    this.synth?.kill();
    rmSync(this.folder, { recursive: true, force: true });
  }

  private async run(): Promise<void> {
    for (let line = this.lines[0]; line; line = this.lines[0]) {
      try {
        const path = await line.wav;
        // Stopped while it was made.
        if (this.lines[0] !== line) continue;
        this.lines.shift();
        this.current = line.text;
        this.events.onSay(line.text);
        await this.play(path);
        this.said = [...this.said.slice(-3), { text: line.text, endedAt: Date.now() }];
        rmSync(path, { force: true });
      } catch (error) {
        this.lines = [];
        // What was on its way when she was turned off fails, and that is no news.
        if (!this.isDisposed) this.events.onError((error as Error).message);
      }
    }
    this.current = "";
    this.isBusy = false;
    if (!this.isDisposed) this.events.onIdle();
  }

  private start(): ChildProcess {
    const [command, ...args] = SPEAKER;
    const synth = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    let errors = "";
    synth.stderr.on("data", (chunk) => (errors = (errors + chunk).slice(-500)));
    createInterface({ input: synth.stdout }).on("line", (line) => {
      // A library can print something of its own.
      if (!line.startsWith("{")) return;
      const { error } = JSON.parse(line) as { error?: string };
      const job = this.waiting.shift();
      if (error) job?.reject(new Error(error));
      else job?.resolve(job.path);
    });
    const fail = (reason: string) => {
      this.synth = undefined;
      this.waiting.splice(0).forEach((job) => job.reject(new Error(`Kokoro ended, ${reason}: ${errors.trim()}`)));
    };
    synth.on("error", (error) => fail(error.message));
    synth.on("exit", (code) => fail(`code ${code}`));
    synth.stdin.on("error", () => {});
    return synth;
  }

  private synthesize(text: string): Promise<string> {
    this.synth ??= this.start();
    const path = join(this.folder, `${(this.count += 1)}.wav`);
    const wav = new Promise<string>((resolve, reject) => this.waiting.push({ path, resolve, reject }));
    // A stopped sentence has nobody who waits for it.
    wav.catch(() => {});
    this.synth.stdin?.write(`${JSON.stringify({ text, path })}\n`);
    return wav;
  }

  private play(path: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.player = spawn(PLAYER, [path], { stdio: "ignore" });
      this.player.on("error", reject);
      this.player.on("exit", () => resolve());
    });
  }
}
