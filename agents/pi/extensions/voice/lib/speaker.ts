// Says texts one after another: Kokoro in a process that stays loaded makes a wav for each, and
// the player plays it.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { PLAYER, SPEAKER } from "../config.ts";

export interface SpeakerEvents {
  onBusy(): void;
  onIdle(): void;
  onError(message: string): void;
}

export class Speaker {
  private readonly events: SpeakerEvents;
  private synth: ChildProcess | undefined;
  private player: ChildProcess | undefined;
  private answer: ((line: string) => void) | undefined;
  private texts: string[] = [];
  private folder = "";
  private count = 0;
  /** A stop makes what is on its way stale. */
  private round = 0;
  isBusy = false;

  constructor(events: SpeakerEvents) {
    this.events = events;
  }

  /** Loads the model, so that the first text does not wait for it. */
  warmUp(): void {
    this.synth ??= this.start();
  }

  say(text: string): void {
    if (!text) return;
    this.texts.push(text);
    if (this.isBusy) return;
    this.isBusy = true;
    this.events.onBusy();
    void this.run();
  }

  stop(): void {
    this.round += 1;
    this.texts = [];
    this.player?.kill();
  }

  dispose(): void {
    this.stop();
    this.synth?.kill();
    if (this.folder) rmSync(this.folder, { recursive: true, force: true });
    this.folder = "";
  }

  private async run(): Promise<void> {
    try {
      while (this.texts.length > 0) {
        const { round } = this;
        const path = await this.synthesize(this.texts.shift() as string);
        if (round === this.round) await this.play(path);
        rmSync(path, { force: true });
      }
    } catch (error) {
      this.texts = [];
      this.events.onError((error as Error).message);
    }
    this.isBusy = false;
    this.events.onIdle();
  }

  private start(): ChildProcess {
    const [command, ...args] = SPEAKER;
    const synth = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    let errors = "";
    synth.stderr.on("data", (chunk) => (errors = (errors + chunk).slice(-500)));
    createInterface({ input: synth.stdout }).on("line", (line) => this.answer?.(line));
    const fail = (reason: string) => {
      this.synth = undefined;
      this.answer?.(JSON.stringify({ error: `Kokoro ended, ${reason}: ${errors.trim()}` }));
    };
    synth.on("error", (error) => fail(error.message));
    synth.on("exit", (code) => fail(`code ${code}`));
    synth.stdin.on("error", () => {});
    return synth;
  }

  private synthesize(text: string): Promise<string> {
    this.folder ||= mkdtempSync(join(tmpdir(), "pi-voice-"));
    this.warmUp();
    const path = join(this.folder, `${(this.count += 1)}.wav`);
    return new Promise((resolve, reject) => {
      this.answer = (line) => {
        this.answer = undefined;
        const { error } = JSON.parse(line) as { error?: string };
        if (error) reject(new Error(error));
        else resolve(path);
      };
      this.synth?.stdin?.write(`${JSON.stringify({ text, path })}\n`);
    });
  }

  private play(path: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.player = spawn(PLAYER, [path], { stdio: "ignore" });
      this.player.on("error", reject);
      this.player.on("exit", () => resolve());
    });
  }
}
