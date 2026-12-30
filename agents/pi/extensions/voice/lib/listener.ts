// The microphone: one run of dotfiles-voice-listen, see agents/pi/voice/listen.swift.
import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { LISTENER } from "../config.ts";

export interface ListenerEvents {
  onReady(): void;
  onStatus(text: string): void;
  onPartial(text: string): void;
  onUtterance(text: string): void;
  onError(message: string): void;
}

export class Listener {
  private readonly process: ChildProcess;
  private isClosed = false;

  constructor(locale: string, words: string[], events: ListenerEvents) {
    this.process = spawn(LISTENER, ["--locale", locale, "--words", words.join(",")], { stdio: ["pipe", "pipe", "ignore"] });
    this.process.stdin?.on("error", () => {});
    createInterface({ input: this.process.stdout! }).on("line", (line) => {
      if (this.isClosed) return;
      const { ready, status, partial, utterance, error } = JSON.parse(line) as Record<string, string>;
      if (ready) events.onReady();
      if (status !== undefined) events.onStatus(status);
      if (partial !== undefined) events.onPartial(partial);
      if (utterance !== undefined) events.onUtterance(utterance);
      if (error !== undefined) events.onError(error);
    });
    this.process.on("error", (error) => !this.isClosed && events.onError(`${LISTENER}: ${error.message}`));
    this.process.on("exit", (code, signal) => {
      if (!this.isClosed) events.onError(`the recognizer ended: ${signal ?? `code ${code}`}`);
    });
  }

  send(command: "mute" | "unmute" | "flush"): void {
    this.process.stdin?.write(`${command}\n`);
  }

  close(): void {
    this.isClosed = true;
    this.process.kill();
  }
}
