// What the sessions tell each other: see link.ts.

/** Whole, at the start and at each change. */
export interface SessionState {
  name: string;
  folder: string;
  /** Its main model runs on this Mac, so nothing of it may reach a hosted one. */
  isLocal: boolean;
  isBusy: boolean;
  /** When the user last typed in it. */
  usedAt: number;
  /** What the user asked for there, the newest first. It tells what the session is about. */
  asked: string[];
  lastSaid?: string;
  /** The question that waits in it, as it is read out. */
  prompt?: { id: number; say: string; isPermission: boolean };
}

/** Something that plays sound. The kind says how it is connected. */
export interface Output {
  name: string;
  kind: string;
}

/** learned: words that the ear has to be told about. */
export type Up = { state: SessionState } | { say: string } | { learned: string };

export type Down =
  | { stop: true }
  /** One of pi, such as "/new", and the sentence that asked for it. */
  | { command: string; words: string }
  /** The exact words of the user, and what April did and said since the last ones. */
  | { words: string; note?: string }
  /** Counts only while that question is still open. isLocal: no hosted model may read it. */
  | { answer: string; prompt: number; isLocal: boolean };
