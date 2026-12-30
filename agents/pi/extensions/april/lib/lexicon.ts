// The words that the user taught April, one per line. Not in the repo: they name projects and people.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { FOLDER } from "../config.ts";

const FILE = join(FOLDER, "words.txt");

export function readLexicon(): string[] {
  return existsSync(FILE) ? readFileSync(FILE, "utf8").split("\n").map((line) => line.trim()).filter(Boolean) : [];
}

/** "ReyJam, Bratislava". Returns what is new. */
export function learn(text: string): string[] {
  const known = readLexicon();
  const words = [...new Set(text.split(/[,\n]/).map((word) => word.trim()).filter(Boolean))].filter((word) => !known.includes(word));
  mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
  if (words.length > 0) appendFileSync(FILE, `${words.join("\n")}\n`);
  return words;
}
