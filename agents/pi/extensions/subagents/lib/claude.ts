// A member that is Claude Code without a terminal. The JSON stream is documented:
// https://code.claude.com/docs/en/headless. The control records are not: they carry the
// permission requests and the answers, and the Agent SDK uses them behind
// "--permission-prompt-tool stdio". Tried with version 2.1.358 on 2026-12-26.
import { listClaudeSessions } from "../../peers/lib/claude.ts";
import { MAX_CONTEXT_TOKENS } from "../config.ts";
import { waitForAddress } from "./address.ts";
import { startJsonl } from "./jsonl-process.ts";
import { describeTool } from "./tools.ts";
import type { Ask, Emit, LaunchOptions, Runner, MemberSpec, UiCommand } from "./types.ts";

// No MCP servers, claude.ai connectors or output style: every member would pay for them in
// context, and the lead reads its reports. No caveman, because its hook takes words such as
// "be brief" in a message as the command to start its mode. Compaction is on even if the user
// turned it off: in a member that runs alone, a full context is a dead end.
const SETTINGS = JSON.stringify({
  outputStyle: "default",
  disableClaudeAiConnectors: true,
  enabledPlugins: { "caveman@skills-dir": false },
  autoCompactEnabled: true,
  autoCompactWindow: MAX_CONTEXT_TOKENS,
});
const EDIT_TOOLS = ["Edit", "Write", "NotebookEdit"];
const ALLOW = "Allow";
const DENY = "Deny";
const DENY_WITH_REASON = "Deny with a reason";

// As the user would read it: JSON would show a script as one line full of \n.
function describeInput(input: unknown): string {
  return Object.entries(input ?? {})
    .map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      // Indented, so that no line of a value can look like another key.
      return text.includes("\n") ? `${key}:\n  ${text.replaceAll("\n", "\n  ")}` : `${key}: ${text}`;
    })
    .join("\n");
}

interface Block {
  type: string;
  name?: string;
  input?: unknown;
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
  request_id?: string;
  request?: { subtype: string; tool_name: string; input: unknown; decision_reason?: string };
  result?: string;
  is_error?: boolean;
  errors?: string[];
}

const HEADLESS = [
  "--print",
  "--input-format", "stream-json",
  "--output-format", "stream-json",
  "--verbose",
  "--permission-prompt-tool", "stdio",
];

function argvFor(spec: MemberSpec, { intro, isResume }: LaunchOptions): string[] {
  // AskUserQuestion would arrive as a permission request, with nowhere to put the answer.
  const disallowed = ["AskUserQuestion", ...(spec.access === "read" ? EDIT_TOOLS : [])];
  return [
    "--strict-mcp-config",
    "--settings", SETTINGS,
    "--disallowedTools", disallowed.join(","),
    "--name", spec.name,
    ...(spec.model ? ["--model", spec.model] : []),
    ...(spec.effort ? ["--effort", spec.effort] : []),
    "--append-system-prompt", intro,
    isResume ? "--resume" : "--session-id", spec.sessionId,
  ];
}

/** The same session in Claude Code's own UI. */
export function openClaude(spec: MemberSpec, intro: string, prompt?: string): UiCommand {
  return { command: "claude", args: [...argvFor(spec, { intro, isResume: true }), ...(prompt ? [prompt] : [])] };
}

function countContext(usage: Usage): number {
  return (
    usage.input_tokens + usage.output_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
  );
}

export function startClaude(spec: MemberSpec, options: LaunchOptions, emit: Emit): Runner {
  const ended = new AbortController();

  const child = startJsonl("claude", [...HEADLESS, ...argvFor(spec, options)], spec.cwd, {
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
      title: describeTool(request.tool_name, request.input, spec.cwd),
      detail: [request.decision_reason, describeInput(request.input)].filter(Boolean).join("\n\n"),
      options: [ALLOW, DENY, DENY_WITH_REASON],
      safeOption: DENY,
      reasonOption: DENY_WITH_REASON,
      answer: (option, reason) =>
        respond(
          option === ALLOW
            ? { behavior: "allow", updatedInput: request.input }
            : { behavior: "deny", message: reason ? `The user denied this: ${reason}` : "The user denied this." },
        ),
    };
  }

  function onControlRequest(requestId: string, request: NonNullable<ClaudeRecord["request"]>): void {
    if (request.subtype === "can_use_tool") {
      emit({ type: "ask", ask: toAsk(requestId, request) });
      return;
    }
    // Without an answer the member would wait for good.
    const error = `${request.subtype} is not supported`;
    child.write({ type: "control_response", response: { subtype: "error", request_id: requestId, error } });
  }

  function onAssistant({ message }: ClaudeRecord): void {
    if (!Array.isArray(message?.content)) return;
    for (const block of message.content) {
      if (block.type === "tool_use" && block.name) emit({ type: "tool", name: block.name, input: block.input });
    }
    // Every model has at least this much, so it is the window that SETTINGS asks for.
    if (message.usage) emit({ type: "context", tokens: countContext(message.usage), window: MAX_CONTEXT_TOKENS });
  }

  function onToolResults({ message }: ClaudeRecord): void {
    if (!Array.isArray(message?.content)) return;
    message.content.filter((block) => block.type === "tool_result").forEach(() => emit({ type: "tool_done" }));
  }

  function onResult(record: ClaudeRecord): void {
    const isFailed = record.subtype !== "success" || record.is_error;
    emit({ type: "idle", outcome: isFailed ? "failed" : "done", text: record.result ?? record.errors?.join("\n") ?? record.subtype ?? "" });
  }

  function onRecord(record: ClaudeRecord): void {
    if (record.parent_tool_use_id) return;
    switch (record.type) {
      case "system":
        // It comes again at the start of every turn, one that a teammate started included.
        if (record.subtype === "init") emit({ type: "working" });
        if (record.subtype === "compact_boundary") emit({ type: "compacted" });
        break;
      case "assistant":
        onAssistant(record);
        break;
      case "user":
        onToolResults(record);
        break;
      case "result":
        onResult(record);
        break;
      case "control_request":
        if (record.request_id && record.request) onControlRequest(record.request_id, record.request);
        break;
      case "control_cancel_request":
        if (record.request_id) emit({ type: "ask_cancelled", id: record.request_id });
        break;
    }
  }

  return {
    address: waitForAddress(`claude-${child.pid}`, listClaudeSessions, ended.signal),
    send: async (text) => child.write({ type: "user", message: { role: "user", content: text } }),
    stop: child.stop,
  };
}
