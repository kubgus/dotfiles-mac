// A member that is Claude Code without a terminal. The JSON stream is documented:
// https://code.claude.com/docs/en/headless. The control records are not: they carry the
// permission requests, the answers and the interrupt, and the Agent SDK uses them behind
// "--permission-prompt-tool stdio". Tried with version 2.1.358 on 2026-12-26.
import { listClaudeSessions } from "../../peers/lib/claude.ts";
import { waitForAddress } from "./address.ts";
import { startJsonl } from "./jsonl-process.ts";
import { describeTool, toText } from "./tools.ts";
import type { Ask, Emit, LaunchOptions, Runner, StartedSpec } from "./types.ts";

// No MCP servers, claude.ai connectors or output style: every member would pay for them in
// context, and the lead reads its reports. No caveman, because its hook takes words such as
// "be brief" in a message as the command to start its mode.
const LEAN_SETTINGS = '{"outputStyle":"default","disableClaudeAiConnectors":true,"enabledPlugins":{"caveman@skills-dir":false}}';
const EDIT_TOOLS = ["Edit", "Write", "NotebookEdit"];
const ALLOW = "Allow";
const DENY = "Deny";
const DENY_WITH_REASON = "Deny with a reason";

interface Block {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

interface ClaudeRecord {
  type: string;
  subtype?: string;
  /** Set on what a subagent of the member does. */
  parent_tool_use_id?: string | null;
  message?: { content: string | Block[]; usage?: Usage };
  origin?: { kind: string; name?: string; body?: string };
  request_id?: string;
  request?: { subtype: string; tool_name: string; input: unknown; decision_reason?: string };
  result?: string;
  is_error?: boolean;
  errors?: string[];
  modelUsage?: Record<string, { contextWindow?: number }>;
}

function argvFor(spec: StartedSpec, { intro, isResume }: LaunchOptions): string[] {
  // AskUserQuestion would arrive as a permission request, with nowhere to put the answer.
  const disallowed = ["AskUserQuestion", ...(spec.access === "read" ? EDIT_TOOLS : [])];
  return [
    "--print",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    // Also shows what teammates send, which never passes through here.
    "--replay-user-messages",
    "--permission-prompt-tool", "stdio",
    "--strict-mcp-config",
    "--settings", LEAN_SETTINGS,
    "--disallowedTools", disallowed.join(","),
    "--name", spec.name,
    "--model", spec.model,
    "--effort", spec.effort,
    "--append-system-prompt", intro,
    isResume ? "--resume" : "--session-id", spec.sessionId,
  ];
}

function countContext(usage: Usage): number {
  return (
    usage.input_tokens + usage.output_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
  );
}

export function startClaude(spec: StartedSpec, options: LaunchOptions, emit: Emit): Runner {
  const ended = new AbortController();
  let isInterrupted = false;

  const child = startJsonl("claude", argvFor(spec, options), spec.cwd, {
    onRecord: (record) => onRecord(record as ClaudeRecord),
    onExit: (reason) => {
      ended.abort(new Error(reason));
      emit({ type: "exit", reason });
    },
  });

  function toAsk(requestId: string, request: NonNullable<ClaudeRecord["request"]>): Ask {
    const respond = (response: unknown) =>
      child.write({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });
    return {
      id: requestId,
      title: describeTool(request.tool_name, request.input),
      detail: [request.decision_reason, JSON.stringify(request.input, null, 2)].filter(Boolean).join("\n\n"),
      options: [ALLOW, DENY, DENY_WITH_REASON],
      reasonOption: DENY_WITH_REASON,
      answer: (option, reason) =>
        respond(
          option === ALLOW
            ? { behavior: "allow", updatedInput: request.input }
            : { behavior: "deny", message: reason ? `The user denied this: ${reason}` : "The user denied this." },
        ),
    };
  }

  function onUser({ message, origin }: ClaudeRecord): void {
    if (origin?.kind === "peer") {
      emit({ type: "item", item: { kind: "message", from: origin.name ?? "unknown", text: origin.body ?? "" } });
      return;
    }
    if (!Array.isArray(message?.content)) return;
    for (const block of message.content) {
      if (block.type === "tool_result" && block.tool_use_id) {
        emit({ type: "tool_result", id: block.tool_use_id, text: toText(block.content), isError: block.is_error ?? false });
      }
    }
  }

  function onAssistant({ message }: ClaudeRecord): void {
    if (!Array.isArray(message?.content)) return;
    for (const block of message.content) {
      if (block.type === "text" && block.text) {
        emit({ type: "item", item: { kind: "reply", text: block.text } });
      }
      if (block.type === "tool_use" && block.id && block.name) {
        emit({ type: "item", item: { kind: "tool", id: block.id, name: block.name, input: block.input } });
      }
    }
    if (message.usage) emit({ type: "context", tokens: countContext(message.usage) });
  }

  function onResult(record: ClaudeRecord): void {
    const windows = Object.values(record.modelUsage ?? {}).map((usage) => usage.contextWindow ?? 0);
    if (windows.length > 0) emit({ type: "context", window: Math.max(...windows) });
    const isFailed = record.subtype !== "success" || record.is_error;
    const outcome = isInterrupted ? "interrupted" : isFailed ? "failed" : "done";
    isInterrupted = false;
    emit({ type: "idle", outcome, text: record.result ?? record.errors?.join("\n") ?? record.subtype ?? "" });
  }

  function onRecord(record: ClaudeRecord): void {
    if (record.parent_tool_use_id) return;
    switch (record.type) {
      case "system":
        // It comes again at the start of every turn, one that a teammate started included.
        if (record.subtype === "init") emit({ type: "working" });
        break;
      case "user":
        onUser(record);
        break;
      case "assistant":
        onAssistant(record);
        break;
      case "result":
        onResult(record);
        break;
      case "control_request":
        if (record.request?.subtype === "can_use_tool" && record.request_id) {
          emit({ type: "ask", ask: toAsk(record.request_id, record.request) });
        }
        break;
      case "control_cancel_request":
        if (record.request_id) emit({ type: "ask_cancelled", id: record.request_id });
        break;
    }
  }

  return {
    address: waitForAddress(`claude-${child.pid}`, listClaudeSessions, ended.signal),
    send: async (text) => child.write({ type: "user", message: { role: "user", content: text } }),
    interrupt: () => {
      isInterrupted = true;
      child.write({ type: "control_request", request_id: "interrupt", request: { subtype: "interrupt" } });
    },
    stop: child.stop,
  };
}
