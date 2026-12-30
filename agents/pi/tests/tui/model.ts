// Loaded into the pi under test: a model that answers from TUI_ANSWERS, tools that ask with pi's
// own dialogs, and two files for the test: the screen, and what the model was called with.
import { appendFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { type Context, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { Type } from "typebox";

type Answer = string | { code: string } | { calls: { name: string; args: Record<string, unknown> }[] };

const DIR = process.env.TUI_DIR ?? "";
const SCREEN_MS = 40;
const STYLES = /\x1b\[[0-9;:?]*[a-zA-Z]|\x1b[_\]][^\x07\x1b]*(?:\x07|\x1b\\)/g;

function toMessage(answer: Answer | undefined) {
  if (answer === undefined) return fauxAssistantMessage("nothing left to do");
  if (typeof answer === "string") return fauxAssistantMessage(answer);
  const calls = "code" in answer ? [{ name: "codemode", args: { code: answer.code } }] : answer.calls;
  return fauxAssistantMessage([fauxText("working"), ...calls.map(({ name, args }) => fauxToolCall(name, args as Parameters<typeof fauxToolCall>[1]))], {
    stopReason: "toolUse",
  });
}

function registerModel(pi: ExtensionAPI): void {
  const answers: Answer[] = JSON.parse(process.env.TUI_ANSWERS ?? "[]");
  const faux = fauxProvider({ provider: "faux", models: [{ id: "faux-1" }] });
  let known = 0;
  const answer = ({ messages }: Context) => {
    appendFileSync(join(DIR, "calls.jsonl"), `${JSON.stringify(messages.slice(known))}\n`);
    // The answer of the model itself is the next one in there.
    known = messages.length + 1;
    faux.appendResponses([answer]);
    return toMessage(answers.shift());
  };
  faux.setResponses([answer]);
  pi.registerProvider(faux.provider);
}

function noteRun(run: { name: string; text?: string; answer?: unknown }): void {
  appendFileSync(join(DIR, "ran.jsonl"), `${JSON.stringify(run)}\n`);
}

function registerTool(pi: ExtensionAPI, name: string, ask: (text: string, ctx: ExtensionContext) => Promise<unknown>): void {
  pi.registerTool({
    name,
    label: name,
    description: name,
    parameters: Type.Object({ text: Type.String() }),
    async execute(_id, { text }, _signal, _onUpdate, ctx) {
      const answer = await ask(text, ctx);
      noteRun({ name, text, answer });
      return { content: [{ type: "text", text: `got ${answer}` }], details: {} };
    },
  });
}

function writeScreen(tui: TUI): void {
  const lines = tui.render(tui.terminal.columns).map((line) => line.replace(STYLES, "").trimEnd());
  writeFileSync(join(DIR, "screen.tmp"), lines.join("\n"));
  renameSync(join(DIR, "screen.tmp"), join(DIR, "screen"));
}

export default function (pi: ExtensionAPI) {
  registerModel(pi);
  registerTool(pi, "stock_select", (text, { ui }) => ui.select(text, ["red", "blue"]));
  registerTool(pi, "stock_confirm", (text, { ui }) => ui.confirm(text, "Are you sure?"));
  registerTool(pi, "stock_input", (text, { ui }) => ui.input(text));
  registerTool(pi, "plain", async (text) => text);
  registerTool(pi, "slow", async () => new Promise((resolve) => setTimeout(resolve, 1500)));
  pi.registerTool({
    name: "mcp__playwright__browser_navigate",
    label: "browser",
    description: "browser",
    parameters: Type.Object({ url: Type.String() }),
    async execute(_id, { url }) {
      noteRun({ name: "browser", text: url });
      return { content: [{ type: "text", text: `opened ${url}` }], details: {} };
    },
  });
  // A command holds up nothing, so its prompt has no reason to end.
  pi.registerCommand("pick", {
    handler: async (_args, { ui }) => noteRun({ name: "pick", answer: await ui.select("Pick for the command", ["red", "blue"]) }),
  });

  let timer: NodeJS.Timeout | undefined;
  pi.on("session_start", (_event, { ui }) => {
    ui.setWidget("tui-test", (tui) => {
      timer = setInterval(() => writeScreen(tui), SCREEN_MS);
      return { render: () => [], invalidate() {} };
    });
  });
  pi.on("session_shutdown", () => clearInterval(timer));
}
