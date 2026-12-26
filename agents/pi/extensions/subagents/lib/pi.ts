// A member that is another pi, in RPC mode. pi asks before no command, so a member with
// "read" gets no bash either: without a prompt in the way, bash could change anything.
import { randomUUID } from "node:crypto";

import { listPiSessions } from "../../peers/lib/registry.ts";
import { MAX_CONTEXT_TOKENS } from "../config.ts";
import { waitForAddress } from "./address.ts";
import { NOTHING_TO_REPORT } from "./intro.ts";
import { startJsonl } from "./jsonl-process.ts";
import { toText } from "./tools.ts";
import type { Ask, Emit, LaunchOptions, MemberSpec, Runner, RunnerEvent, UiCommand } from "./types.ts";

// ask would need a form that RPC mode cannot show, and a team has one lead.
const NEVER = ["ask", "subagent_*"];
const CHANGING_TOOLS = ["bash", "powershell", "edit", "write"];
const REFUSED_WHILE_COMPACTING = /compaction is in progress/;
const YES = "Yes";
const NO = "No";

interface PiMessage {
  role: string;
  content: unknown;
  stopReason?: string;
  errorMessage?: string;
}

interface PiRecord {
  type: string;
  id?: string;
  // response
  command?: string;
  success?: boolean;
  error?: string;
  data?: { contextUsage?: { tokens: number | null; contextWindow: number } };
  // events
  message?: PiMessage;
  toolName?: string;
  args?: unknown;
  result?: unknown;
  // extension_ui_request, where message is a string
  method?: string;
  title?: string;
  options?: string[];
}

function joinReplies(replies: string[]): string {
  return replies.filter((reply) => reply !== NOTHING_TO_REPORT).join("\n\n");
}

function toIdle(answer: string, error?: string): RunnerEvent {
  if (!error) return { type: "idle", outcome: "done", text: answer };
  const text = answer ? `${error}\n\nBefore that, the member wrote:\n${answer}` : error;
  return { type: "idle", outcome: "failed", text };
}

function argvFor(spec: MemberSpec, intro: string): string[] {
  const excluded = [...NEVER, ...(spec.access === "read" ? CHANGING_TOOLS : [])];
  return [
    // Opens the session if it exists, so a resume needs nothing else.
    "--session-id", spec.sessionId,
    "--name", spec.name,
    ...(spec.model ? ["--model", spec.model] : []),
    ...(spec.effort ? ["--thinking", spec.effort] : []),
    "--no-mcp",
    "--tools", "+grep,+find,+ls",
    "--exclude-tools", excluded.join(","),
    "--append-system-prompt", intro,
  ];
}

/** The same session in pi's own UI. */
export function openPi(spec: MemberSpec, intro: string, prompt?: string): UiCommand {
  return { command: "pi", args: [...argvFor(spec, intro), ...(prompt ? [prompt] : [])] };
}

export function startPi(spec: MemberSpec, { intro }: LaunchOptions, emit: Emit): Runner {
  const ended = new AbortController();
  let replies: string[] = [];
  let error: string | undefined;
  let contextTokens = 0;
  let isCompacting = false;
  let held: string[] = [];
  const sent = new Map<string, string>();

  const child = startJsonl("pi", ["--mode", "rpc", ...argvFor(spec, intro)], spec.cwd, {
    onRecord: (record) => onRecord(record as PiRecord),
    onExit: (reason) => {
      ended.abort(new Error(reason));
      emit({ type: "exit", reason });
    },
  });

  function toAsk(id: string, record: PiRecord): Ask {
    const isConfirm = record.method === "confirm";
    // A select has only a title, and what it asks about can be on the lines after the first.
    const [title, ...rest] = (record.title ?? "Question").split("\n");
    const respond = (response: object) => child.write({ type: "extension_ui_response", id, ...response });
    return {
      id,
      title,
      detail: [...rest, ...(typeof record.message === "string" ? [record.message] : [])].join("\n"),
      options: isConfirm ? [YES, NO] : (record.options ?? []),
      safeOption: isConfirm ? NO : record.options?.at(-1),
      answer: (option) => {
        if (option === undefined) return respond({ cancelled: true });
        respond(isConfirm ? { confirmed: option === YES } : { value: option });
      },
    };
  }

  function onUiRequest(record: PiRecord): void {
    if (!record.id) return;
    if (record.method === "confirm" || record.method === "select") {
      emit({ type: "ask", ask: toAsk(record.id, record) });
    } else if (record.method === "input" || record.method === "editor") {
      child.write({ type: "extension_ui_response", id: record.id, cancelled: true });
    }
  }

  function onMessage(message: PiMessage): void {
    if (message.role !== "assistant" || !Array.isArray(message.content)) return;
    error = message.stopReason === "error" ? (message.errorMessage ?? "unknown error") : undefined;
    const text = toText((message.content as { type: string }[]).filter((block) => block.type === "text")).trim();
    // A run can hold several answers: what arrives while it ends goes into the same run. Text next
    // to a tool call is not one.
    const hasToolCall = (message.content as { type: string }[]).some((block) => block.type === "toolCall");
    if (text && !hasToolCall) replies.push(text);
  }

  function prompt(text: string): void {
    const id = randomUUID();
    sent.set(id, text);
    child.write({ id, type: "prompt", message: text, streamingBehavior: "steer" });
  }

  // pi refuses messages while it compacts, so they wait here.
  function setCompacting(value: boolean): void {
    isCompacting = value;
    if (isCompacting) return;
    const texts = held;
    held = [];
    texts.forEach(prompt);
  }

  function onPromptResponse({ id = "", success, error: reason = "pi refused the message" }: PiRecord): void {
    const text = sent.get(id);
    sent.delete(id);
    if (success) return;
    if (text !== undefined && REFUSED_WHILE_COMPACTING.test(reason)) {
      held.push(text);
      isCompacting = true;
      return;
    }
    emit({ type: "idle", outcome: "failed", text: reason });
  }

  function onResponse(record: PiRecord): void {
    // When it is refused, no compaction_end follows.
    if (record.command === "compact" && !record.success) setCompacting(false);
    if (record.command === "prompt") onPromptResponse(record);
    const usage = record.data?.contextUsage;
    if (!usage) return;
    contextTokens = usage.tokens ?? 0;
    emit({ type: "context", tokens: usage.tokens ?? undefined, window: Math.min(MAX_CONTEXT_TOKENS, usage.contextWindow) });
  }

  function onRecord(record: PiRecord): void {
    switch (record.type) {
      case "agent_start":
        emit({ type: "working" });
        break;
      case "message_end":
        if (record.message) onMessage(record.message);
        break;
      case "tool_execution_start":
        if (record.toolName) emit({ type: "tool", name: record.toolName, input: record.args });
        break;
      case "tool_execution_end":
        emit({ type: "tool_done" });
        break;
      case "compaction_start":
        setCompacting(true);
        break;
      case "compaction_end":
        // Without a result, it failed or was aborted.
        if (record.result) {
          contextTokens = 0;
          emit({ type: "compacted" });
        }
        setCompacting(false);
        break;
      case "turn_end":
        child.write({ type: "get_session_stats" });
        break;
      case "agent_settled":
        // pi itself waits until the window of the model is full. Before the report goes out,
        // because an answer to it would cancel the compaction.
        if (contextTokens >= MAX_CONTEXT_TOKENS) {
          setCompacting(true);
          child.write({ type: "compact" });
        }
        emit(toIdle(joinReplies(replies), error));
        replies = [];
        break;
      case "response":
        onResponse(record);
        break;
      case "extension_ui_request":
        onUiRequest(record);
        break;
    }
  }

  return {
    address: waitForAddress(`pi-${child.pid}`, listPiSessions, ended.signal),
    send: async (text) => {
      if (isCompacting) {
        held.push(text);
      } else {
        prompt(text);
      }
    },
    stop: child.stop,
  };
}
