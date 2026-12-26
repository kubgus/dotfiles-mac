export type ProviderId = "claude" | "pi";
export type Access = "read" | "write";

/** A member is a session. This is what the lead saves of it. */
export interface MemberSpec {
  name: string;
  role: string;
  /** One line that every teammate sees. */
  goal: string;
  cwd: string;
  provider: ProviderId;
  /** Without them, the session goes on with what it had: one that was adopted. */
  model?: string;
  effort?: string;
  access: Access;
  sessionId: string;
  /** Its first task, until its first turn begins. Before that there is no session to resume. */
  pending?: string;
  /** The lead wrote to it and has heard nothing since. Saved, because the lead can end before the answer. */
  owesReport?: boolean;
  worktree?: Worktree;
}

/** A checkout of its own, in which cwd is. */
export interface Worktree {
  /** The top directory of the checkout it was made from. */
  repo: string;
  path: string;
  branch: string;
}

export type MemberState = "starting" | "working" | "asking" | "idle" | "open" | "stopped" | "failed";

export interface Question {
  title: string;
  detail: string;
  options: string[];
  /** The option that takes a reason from the user, if there is one. */
  reasonOption?: string;
  /** The option that changes nothing. */
  safeOption?: string;
}

/** Something only the user can answer. */
export interface Ask extends Question {
  id: string;
  /** No option means that the user dismissed it. */
  answer(option?: string, reason?: string): void;
}

export type RunnerEvent =
  | { type: "working" }
  | { type: "tool"; name: string; input: unknown }
  | { type: "tool_done" }
  | { type: "context"; tokens?: number; window?: number }
  | { type: "compacted" }
  | { type: "ask"; ask: Ask }
  | { type: "ask_cancelled"; id: string }
  | { type: "session_changed" }
  | { type: "idle"; outcome: "done" | "failed"; text: string }
  | { type: "exit"; reason: string };

export type Emit = (event: RunnerEvent) => void;

export interface Runner {
  /** Where teammates reach it, as "uds:/path". Rejects if the member ends before it has one. */
  address: Promise<string>;
  /** Reaches a busy member between two tool calls, and wakes an idle one. */
  send(text: string): Promise<void>;
  stop(): Promise<void>;
}

export interface UiCommand {
  command: string;
  args: string[];
}

export interface LaunchOptions {
  intro: string;
  isResume: boolean;
}

export interface Member {
  spec: MemberSpec;
  state: MemberState;
  since: number;
  activity: string;
  contextTokens?: number;
  contextWindow?: number;
  /** What it asked the user, each with what takes the question back. */
  asks: { id: string; cancel(): void }[];
  isInTurn: boolean;
  /** Tool calls that run now. */
  openTools: number;
  address?: string;
  runner?: Runner;
  /** It runs in a terminal of the user, and pi only writes to it. Otherwise pi runs it. */
  isAttached: boolean;
  /** News of the team for a member that was not working. They go out with its next message. */
  notices: string[];
  /** The end of what was last asked of it: see Team.enqueue. */
  queue: Promise<unknown>;
}
