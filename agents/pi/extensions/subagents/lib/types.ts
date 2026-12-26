export type ProviderId = "claude" | "pi";
export type Access = "read" | "write";

interface Identity {
  name: string;
  role: string;
  /** One line that every teammate sees. */
  goal: string;
  cwd: string;
}

export interface StartedSpec extends Identity {
  kind: "started";
  provider: ProviderId;
  model: string;
  effort: string;
  access: Access;
  sessionId: string;
}

/** A session that the user started, pulled into the team. */
export interface AdoptedSpec extends Identity {
  kind: "adopted";
  peerId: string;
}

export type MemberSpec = StartedSpec | AdoptedSpec;

export type MemberState = "starting" | "working" | "asking" | "idle" | "stopped" | "failed";

/** Something only the user can answer. */
export interface Ask {
  id: string;
  title: string;
  detail: string;
  options: string[];
  /** The option that takes a reason from the user, if there is one. */
  reasonOption?: string;
  /** No option means that the user dismissed it. */
  answer(option?: string, reason?: string): void;
}

export type Item =
  | { kind: "message"; from: string; text: string }
  | { kind: "reply"; text: string }
  | { kind: "tool"; id: string; name: string; input: unknown; result?: string; isError?: boolean };

export type RunnerEvent =
  | { type: "working" }
  | { type: "item"; item: Item }
  | { type: "tool_result"; id: string; text: string; isError: boolean }
  | { type: "context"; tokens?: number; window?: number }
  | { type: "ask"; ask: Ask }
  | { type: "ask_cancelled"; id: string }
  | { type: "idle"; outcome: "done" | "interrupted" | "failed"; text: string }
  | { type: "exit"; reason: string };

export type Emit = (event: RunnerEvent) => void;

export interface Runner {
  /** Where teammates reach it, as "uds:/path". Rejects if the member ends before it has one. */
  address: Promise<string>;
  /** Reaches a busy member between two tool calls, and wakes an idle one. */
  send(text: string): Promise<void>;
  interrupt(): void;
  stop(): Promise<void>;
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
  items: Item[];
  asks: Ask[];
  address?: string;
  runner?: Runner;
  /** News of the team for a member that was not working. They go out with its next message. */
  notices: string[];
}
