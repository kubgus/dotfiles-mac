// The commands of pi, by voice. pi gives an extension no way to run its own ones, such as /new, so
// they are typed into the prompt, and a draft in there comes back. The model and the thinking
// level have an API, which also tells whether it worked.
//
// Trust boundary: the fast model picks the command, so only what is listed here or registered in
// this session runs. Not listed is what cannot be taken back or sends something away: /share,
// /bug, /login, /logout, /trust, /import, /quit.
import { setTimeout as sleep } from "node:timers/promises";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { toLine } from "../../peers/lib/text.ts";
import { findPrompt } from "../../shared/open-prompts.ts";
import { findModel, isLevel, LEVELS, listModels } from "../tools/set-model.ts";

const BUILT_IN: Record<string, string> = {
  new: "start a new, empty session in place of this one",
  compact: "summarize the conversation to free context",
  resume: "open the list of earlier sessions",
  name: "name the session, with the name behind it",
  reload: "reload extensions, skills and settings, and April with them",
  copy: "copy the last answer to the clipboard",
  export: "save the session as a web page",
  fork: "branch off from an earlier message",
  clone: "duplicate the session",
  tree: "show the tree of the session",
  session: "show statistics of the session",
  settings: "open the settings",
  hotkeys: "show the keyboard shortcuts",
};
const MAX_DESCRIPTION_CHARS = 70;
const DRAFT_MS = 400;
const ECHO_MS = 30;

/** For the fast model, one line each. Without the skills, which the main agent finds by itself. */
export function listCommands(pi: ExtensionAPI, ctx: ExtensionContext): string[] {
  const own = pi.getCommands().filter(({ name, source }) => name !== "april" && source !== "skill");
  return [
    `/model with one of: ${listModels(ctx).map(({ id }) => id).join(", ")}`,
    `/thinking with one of: ${LEVELS.join(", ")}`,
    ...Object.entries(BUILT_IN).map(([name, description]) => `/${name} - ${description}`),
    ...own.map(({ name, description = "" }) => `/${name} - ${toLine(description).slice(0, MAX_DESCRIPTION_CHARS)}`),
  ];
}

/** False if a menu has the keys: the enter would pick something in it. */
async function type(ctx: ExtensionContext, command: string): Promise<boolean> {
  const draft = ctx.ui.getEditorText();
  ctx.ui.setEditorText(command);
  // pi does not tell what has the focus. A space changes nothing in a command, and shows it.
  process.stdin.emit("data", Buffer.from(" "));
  await sleep(ECHO_MS);
  if (ctx.ui.getEditorText() !== `${command} `) {
    ctx.ui.setEditorText(draft);
    return false;
  }
  process.stdin.emit("data", Buffer.from("\r"));
  if (!draft) return true;
  setTimeout(() => {
    try {
      if (ctx.ui.getEditorText() === "") ctx.ui.setEditorText(draft);
    } catch {
      // The command has replaced the session, and this context with it.
    }
  }, DRAFT_MS);
  return true;
}

/** Returns what to say about it, if there is anything. words: the whole sentence of the user. */
export async function runCommand(pi: ExtensionAPI, ctx: ExtensionContext, command: string, words: string): Promise<string | undefined> {
  const [, name = "", rest = ""] = /^\/(\S+)\s*(.*)$/.exec(toLine(command)) ?? [];
  if (name === "model") {
    const { model, id } = findModel(ctx, rest);
    return (await pi.setModel(model)) ? undefined : `There is no login for ${id}.`;
  }
  if (name === "thinking" && isLevel(rest)) {
    pi.setThinkingLevel(rest);
    return undefined;
  }
  const own = pi.getCommands().find((known) => known.name === name && name !== "april");
  if (!own && !Object.hasOwn(BUILT_IN, name)) return "I do not have that command.";
  // The enter would answer it.
  if (findPrompt()) return "There is a question open. Let us do that first.";
  // What a skill or a template gives to the agent is what the user said.
  const isForAgent = own !== undefined && own.source !== "extension";
  // A path that the model heard could overwrite a file.
  const behind = isForAgent ? toLine(words) : name === "export" ? "" : rest;
  return (await type(ctx, `/${name} ${behind}`.trim())) ? undefined : "There is a menu open. Please close it first.";
}
