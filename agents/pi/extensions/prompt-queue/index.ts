// One queue for every prompt that an extension shows, and a clock on it. A prompt that nobody
// answers for 5 minutes stops holding up the agent: its tool call fails with "no answer yet", the
// prompt stays on the screen, and a late answer reaches the model as a message.
//
// pi has no hook for prompts, so this stands in front of ctx.ui: see lib/hook.ts. Only in the
// terminal UI. In RPC mode nobody may ever answer, and one prompt would hold up all others. It
// has to load first: see lib/origin.ts.
//
// Trust boundary: a prompt can guard an action that a planted text wants. Time never approves:
// the clock, an abort and a failed prompt all end in an error for the call that asked. A late yes
// opens the way for the same request once, compared by its whole text, and for more only if the
// chosen option names it. Only dialogs that describe themselves get that. What a prompt of another
// extension answers is told to the model and runs nothing. Nothing of this outlives the session.
//
// Known gaps: a prompt from a shortcut of an extension passes the queue, because pi gives it a
// ctx.ui of its own. What the user types in the terminal of a member does not count as input.
// Time asleep counts towards the clock. As of 2026-12-29 not tried: Linux, a real Claude Code
// member, a real browser start, /mcp, /llama, and a compaction while a prompt is open.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";

import { createMessenger } from "../peers/lib/messenger.ts";
import { formatDeclined, formatDenied } from "../shared/queued-prompt.ts";
import { DIALOG_GUARD_MS } from "../shared/typing-guard.ts";
import { CLOCK_MS, COUNTDOWN_MS } from "./config.ts";
import { canHook, hookPrompts, PromptContext } from "./lib/hook.ts";
import { isUserInput } from "./lib/input.ts";
import { LateAnswers } from "./lib/late.ts";
import { Notices } from "./lib/notices.ts";
import { Origin } from "./lib/origin.ts";
import { type Entry, PromptQueue } from "./lib/queue.ts";
import { formatNoticeUnanswered } from "./lib/texts.ts";
import { renderLine } from "./ui/line.ts";

export default function (pi: ExtensionAPI) {
  const sendMessage = createMessenger(pi);
  const origin = new Origin();
  const notices = new Notices();
  let stop = () => {};
  let noteInput = () => {};

  // From an extension that takes input of the user in another way than by keys.
  pi.events.on("user-input", () => noteInput());

  pi.on("tool_execution_start", (event) => origin.onStart(event));
  pi.on("tool_execution_end", (event) => origin.onEnd(event.toolCallId));
  pi.on("tool_result", (event) => {
    const content = notices.takeInto(event);
    // pi drops the structured content when only the content comes back.
    return content && { content, structuredContent: event.structuredContent };
  });

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    const { ui } = ctx;
    if (!canHook(ui)) {
      ui.notify("prompt-queue: this pi has other dialog methods, so prompts work as without it", "error");
      return;
    }
    const context = new PromptContext();
    const late = new LateAnswers();
    let closedAt = 0;
    let refresh = () => {};

    const noteRefusal = ({ prompt }: Entry, result: unknown) => {
      if (prompt.signal?.aborted) return;
      const { verdict } = prompt.describe(result);
      // The no to a dialog of pi is a plain false, and only the extension knows what it stopped.
      if (verdict !== "declined" && (verdict !== "denied" || prompt.isStock)) return;
      const error = verdict === "declined" ? formatDeclined(prompt.request) : formatDenied(prompt.request);
      notices.add(prompt.parentIds, { error, text: `About this script: ${error}` });
    };
    const queue: PromptQueue = new PromptQueue({
      clockMs: CLOCK_MS,
      countdownMs: COUNTDOWN_MS,
      show: (entry) => context.run(undefined, async () => entry.prompt.show(entry)),
      onReturned: ({ parentIds, request }, error) => notices.add(parentIds, { error, text: formatNoticeUnanswered(request) }),
      onClosed: (entry, result) => {
        closedAt = Date.now();
        if (entry.isReturned) {
          late.add(entry.prompt, result);
        } else if (entry.prompt.canReturn) {
          noteRefusal(entry, result);
        }
        const content = queue.hasReturned ? undefined : late.takeMessage();
        if (content) {
          sendMessage({ customType: "late-answers", content, display: true }, { triggerTurn: true, deliverAs: "steer" });
        }
      },
      refresh: () => refresh(),
    });
    noteInput = () => queue.noteInput();
    hookPrompts(ui, queue, { context, origin, late });

    // Mounted once: pi puts a widget that is set again behind the others.
    ui.setWidget(
      "prompt-queue",
      (tui, theme) => {
        refresh = () => tui.requestRender();
        return { render: (width) => renderLine(queue, theme, width), invalidate() {} };
      },
      { placement: "belowEditor" },
    );
    // A key can be one too many for the prompt that just closed. The next one must not take it for
    // an answer, and behind the last one an escape would stop the agent. The dialogs of these
    // extensions guard themselves.
    ui.onTerminalInput((data) => {
      if (Date.now() - closedAt >= DIALOG_GUARD_MS) return;
      const isStray = queue.head ? queue.head.prompt.isStock : matchesKey(data, "escape");
      return isStray ? { consume: true } : undefined;
    });
    // pi scrolls before it offers a key to an extension, so this reads along at the source. It
    // comes first, so that the user is back before the key does anything.
    const onInput = (chunk: Buffer | string) => {
      if (isUserInput(String(chunk))) queue.noteInput();
    };
    process.stdin.prependListener("data", onInput);
    stop = () => {
      process.stdin.removeListener("data", onInput);
      queue.dispose();
    };
  });

  pi.on("session_shutdown", () => stop());
}
