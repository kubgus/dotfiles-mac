// What April remembers. The conversation lives as long as she is on: in a file, because another
// session can take over the lead in the middle of it. Notes stay until the user has them removed.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Message } from "@earendil-works/pi-ai";

import { FOLDER, type Language } from "../config.ts";
import type { Microphone } from "./listener.ts";

const CONVERSATION = join(FOLDER, "conversation.json");
const NOTES = join(FOLDER, "notes.txt");

export interface Conversation {
  messages: Message[];
  language: Language;
  microphone: Microphone;
}

function writeOwn(path: string, text: string): void {
  mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
  // Moved into place, so that a crash leaves no half file.
  writeFileSync(`${path}.new`, text, { mode: 0o600 });
  renameSync(`${path}.new`, path);
}

export function loadConversation(): Conversation | undefined {
  return existsSync(CONVERSATION) ? (JSON.parse(readFileSync(CONVERSATION, "utf8")) as Conversation) : undefined;
}

export function saveConversation(conversation: Conversation): void {
  writeOwn(CONVERSATION, JSON.stringify(conversation));
}

/** She was turned off. */
export function forgetConversation(): void {
  rmSync(CONVERSATION, { force: true });
}

export function readNotes(): string[] {
  return existsSync(NOTES) ? readFileSync(NOTES, "utf8").split("\n").filter(Boolean) : [];
}

export function writeNotes(notes: string[]): void {
  writeOwn(NOTES, notes.map((note) => `${note}\n`).join(""));
}
