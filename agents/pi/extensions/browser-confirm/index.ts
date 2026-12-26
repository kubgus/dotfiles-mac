// Asks before the Playwright MCP server starts a browser: on its first use in a session, and
// again after the browser was closed. New tabs in a running one do not ask.
//
// Trust boundary: a page the model read can plant instructions, pi asks before no tool
// call, and a browser can write to any site the user logs in to there. The question is only
// about the start: once the browser runs, every click in it is allowed. With no interface to
// ask in, as in pi -p, the browser does not start. A browser started through bash is not seen.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { askInDialog, toDenial } from "../shared/question-dialog.ts";
import { isBrowserRunning } from "./lib/processes.ts";

const BROWSER_TOOL = /^mcp__playwright__browser_(?!close$)/;
const YES = "Yes";
const NO = "No";

export default function (pi: ExtensionAPI) {
  // The open question or its yes, until a call returns: calls that a script makes at once
  // share it.
  let approval: Promise<boolean> | undefined;

  pi.on("tool_call", async (event, ctx) => {
    if (!BROWSER_TOOL.test(event.toolName) || (await isBrowserRunning())) return;
    if (!ctx.hasUI) {
      return { block: true, reason: "Starting a browser needs the user's approval, and no one can be asked here." };
    }
    const target = (event.input as { url?: unknown }).url;
    const question = {
      title: "Open a browser window?",
      detail: typeof target === "string" ? target : event.toolName,
      options: [YES, NO],
      safeOption: NO,
      tool: event.toolName,
    };
    approval ??= askInDialog(ctx, question, ctx.signal).then(({ option }) => option === YES);
    try {
      if (!(await approval)) throw toDenial(question);
    } catch (err) {
      approval = undefined;
      return { block: true, reason: (err as Error).message };
    }
  });

  pi.on("tool_result", (event) => {
    if (BROWSER_TOOL.test(event.toolName)) approval = undefined;
  });
}
