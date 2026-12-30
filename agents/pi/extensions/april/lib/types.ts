// What the sessions tell each other: see link.ts.

export interface OpenQuestion {
  title: string;
  options: string[];
  isMulti: boolean;
}

/** Whole, at the start and at each change. */
export interface SessionState {
  /** As in the terminal, if that has names, and else the folder. */
  name: string;
  folder: string;
  /** Its main model runs on this Mac, so nothing of it may reach a hosted one. */
  isLocal: boolean;
  isBusy: boolean;
  /** The latest steps, the oldest first: see activity.ts. */
  activity?: string[];
  /** The tool call that runs. pi hands over no message before its end. */
  tool?: { name: string; since: number };
  /** When the user last wrote or spoke to it. */
  usedAt: number;
  /** The last thing the user wrote or said there, and the last answer of the agent. */
  lastUser?: string;
  lastAgent?: string;
  /** What waits for the user. say: a permission, word for word as it is read out. */
  prompt?: { id: number; question?: OpenQuestion; say?: string };
}

/** Something that plays sound. The kind says how it is connected. */
export interface Output {
  name: string;
  kind: string;
}

export type Up =
  | { state: SessionState }
  /** A run has ended. */
  | { done: { text: string; hasFailed: boolean } }
  /** What an agent says between its steps. */
  | { progress: string }
  /** What pi or a dialog says to something that April did. */
  | { event: string }
  /** Said word for word. */
  | { says: string }
  /** Words that the ear has to be told about. */
  | { learned: string };

/** What the user decided about a question. Neither picks nor a note leaves it to the agent. */
export interface Answer {
  picked: number[];
  note?: string;
  isCancel?: boolean;
}

/** What April is doing, for the line in every session. text: the words of whoever speaks. */
export interface Status {
  mode: "starting" | "idle" | "listening" | "thinking" | "speaking" | "waiting";
  text?: string;
}

export type Down =
  | { status: Status }
  | { stop: true }
  /** What April made of it, and the user's own words. isNow: the agent is stopped for it. */
  | { message: string; said: string; isNow?: boolean }
  /** Withdraws a request. It never stops the agent. */
  | { takeBack: string; said: string }
  /** One of pi, such as "/new", and the sentence that asked for it. */
  | { command: string; said: string }
  /** Both count only while that question is still open. */
  | { answer: Answer; prompt: number }
  | { permission: "approve" | "deny"; prompt: number };
