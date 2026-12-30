// The ear: one run of dotfiles-april, see agents/pi/april/listen.swift. It gives only words that
// are for April.
import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { LISTENER } from "../config.ts";

export interface ListenerEvents {
  onReady(): void;
  onStatus(text: string): void;
  /** April's name was said. */
  onWake(): void;
  onPartial(text: string): void;
  onUtterance(text: string): void;
  onError(message: string): void;
}

export type Microphone = "mac" | "headphones";

export interface ListenerOptions {
  locale: string;
  words: string[];
  microphone: Microphone;
}

export class Listener {
  private readonly process: ChildProcess;
  private isClosed = false;

  constructor({ locale, words, microphone }: ListenerOptions, events: ListenerEvents) {
    const args = ["--locale", locale, "--words", words.join(","), ...(microphone === "headphones" ? ["--headphones"] : [])];
    this.process = spawn(LISTENER, args, { stdio: ["pipe", "pipe", "ignore"] });
    this.process.stdin?.on("error", () => {});
    createInterface({ input: this.process.stdout! }).on("line", (line) => {
      if (this.isClosed) return;
      const { ready, status, wake, partial, utterance, error } = JSON.parse(line) as Record<string, string>;
      if (ready) events.onReady();
      if (status !== undefined) events.onStatus(status);
      if (wake) events.onWake();
      if (partial !== undefined) events.onPartial(partial);
      if (utterance !== undefined) events.onUtterance(utterance);
      if (error !== undefined) events.onError(error);
    });
    this.process.on("error", (error) => !this.isClosed && events.onError(`${LISTENER}: ${error.message}`));
    this.process.on("exit", (code, signal) => {
      if (!this.isClosed) events.onError(`the recognizer ended: ${signal ?? `code ${code}`}`);
    });
  }

  /** open: also takes words without the name, until close. flush: the user has finished. */
  send(command: "mute" | "unmute" | "flush" | "open" | "close"): void {
    this.process.stdin?.write(`${command}\n`);
  }

  close(): void {
    this.isClosed = true;
    this.process.kill();
  }
}
