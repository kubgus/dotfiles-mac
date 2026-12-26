// A member that is another pi, in RPC mode. pi asks before no command, so a member with
// "read" gets no bash either: without a prompt in the way, bash could change anything.
import type { PeerMessage } from "../../peers/lib/claude.ts";
import { listPiSessions } from "../../peers/lib/registry.ts";
import { waitForAddress } from "./address.ts";
import { startJsonl } from "./jsonl-process.ts";
import { toText } from "./tools.ts";
import type { Ask, Emit, LaunchOptions, Runner, StartedSpec } from "./types.ts";

// ask would need a form that RPC mode cannot show, and a team has one lead.
const NEVER = ["ask", "subagent_*"];
const CHANGING_TOOLS = ["bash", "powershell", "edit", "write"];
const YES = "Yes";
const NO = "No";

interface PiMessage {
  role: string;
  customType?: string;
  content: unknown;
  details?: unknown;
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
  toolCallId?: string;
  toolName?: string;
  args?: unknown;
  result?: { content?: unknown };
  isError?: boolean;
  aborted?: boolean;
  // extension_ui_request, where message is a string
  method?: string;
  title?: string;
  options?: string[];
}

function argvFor(spec: StartedSpec, { intro }: LaunchOptions): string[] {
  const excluded = [...NEVER, ...(spec.access === "read" ? CHANGING_TOOLS : [])];
  return [
    "--mode", "rpc",
    // Opens the session if it exists, so a resume needs nothing else.
    "--session-id", spec.sessionId,
    "--name", spec.name,
    "--model", spec.model,
    "--thinking", spec.effort,
    "--no-mcp",
    "--tools", "+grep,+find,+ls",
    "--exclude-tools", excluded.join(","),
    "--append-system-prompt", intro,
  ];
}

export function startPi(spec: StartedSpec, options: LaunchOptions, emit: Emit): Runner {
  const ended = new AbortController();
  let lastReply = "";
  let error: string | undefined;

  const child = startJsonl("pi", argvFor(spec, options), spec.cwd, {
    onRecord: (record) => onRecord(record as PiRecord),
    onExit: (reason) => {
      ended.abort(new Error(reason));
      emit({ type: "exit", reason });
    },
  });

  function toAsk(id: string, record: PiRecord): Ask {
    const isConfirm = record.method === "confirm";
    const respond = (response: object) => child.write({ type: "extension_ui_response", id, ...response });
    return {
      id,
      title: record.title ?? "Question",
      detail: typeof record.message === "string" ? record.message : "",
      options: isConfirm ? [YES, NO] : (record.options ?? []),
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
    if (message.customType === "peer-message") {
      const { fromName, text } = message.details as PeerMessage;
      emit({ type: "item", item: { kind: "message", from: fromName ?? "unknown", text } });
    }
    if (message.role !== "assistant" || !Array.isArray(message.content)) return;
    error = message.stopReason === "error" ? (message.errorMessage ?? "unknown error") : undefined;
    const text = toText((message.content as { type: string }[]).filter((block) => block.type === "text")).trim();
    if (!text) return;
    lastReply = text;
    emit({ type: "item", item: { kind: "reply", text } });
  }

  function onResponse(record: PiRecord): void {
    if (record.command === "prompt" && !record.success) {
      emit({ type: "idle", outcome: "failed", text: record.error ?? "pi refused the message" });
    }
    const usage = record.data?.contextUsage;
    if (usage) emit({ type: "context", tokens: usage.tokens ?? undefined, window: usage.contextWindow });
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
        emit({ type: "item", item: { kind: "tool", id: record.toolCallId ?? "", name: record.toolName ?? "", input: record.args } });
        break;
      case "tool_execution_end":
        emit({
          type: "tool_result",
          id: record.toolCallId ?? "",
          text: toText(record.result?.content),
          isError: record.isError ?? false,
        });
        break;
      case "turn_end":
        child.write({ type: "get_session_stats" });
        break;
      case "agent_settled": {
        const outcome = record.aborted ? "interrupted" : error ? "failed" : "done";
        emit({ type: "idle", outcome, text: error ?? lastReply });
        lastReply = "";
        break;
      }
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
    send: async (text) => child.write({ type: "prompt", message: text, streamingBehavior: "steer" }),
    interrupt: () => child.write({ type: "abort" }),
    stop: child.stop,
  };
}
