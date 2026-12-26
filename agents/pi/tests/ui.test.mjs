import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { extensions, load, sleep } from "./setup.mjs";

const { initTheme } = await import("@earendil-works/pi-coding-agent");
const { visibleWidth } = await import("@earendil-works/pi-tui");
initTheme("dark");
const theme = { fg: (_color, text) => text, bold: (text) => text };
const { DIALOG_GUARD_MS } = await load("subagents/config.ts");
const hasDialogs = existsSync(join(extensions, "subagents/ui/dialogs.ts"));

const KEYS = { "tui.select.up": "\x1b[A", "tui.select.down": "\x1b[B", "tui.select.confirm": "\r", "tui.select.cancel": "\x1b" };
const keybindings = { matches: (data, key) => KEYS[key] === data };
const LINES_BELOW = 4;

function makeDialogs(rows = 30) {
  let shown;
  const tui = { terminal: { rows }, requestRender() {} };
  const custom = (factory) =>
    new Promise((resolve) => {
      const dialog = factory(tui, theme, keybindings, (choice) => {
        shown = undefined;
        resolve(choice);
      });
      shown = dialog;
    });
  return { ctx: { mode: "tui", ui: { custom } }, tui, get shown() { return shown; } };
}
const question = (detail) => ({ title: "Bob asks: Bash", detail, options: ["Allow", "Deny", "Deny with a reason"], reasonOption: "Deny with a reason", safeOption: "Deny" });
const ENTER = "\r";
const pause = () => sleep(DIALOG_GUARD_MS + 30);

async function open(detail, rows) {
  const { Dialogs } = await load("subagents/ui/dialogs.ts");
  const screen = makeDialogs(rows);
  const dialogs = new Dialogs(screen.ctx);
  const answer = dialogs.ask(question(detail));
  await sleep(0);
  return { screen, dialogs, answer };
}

test("keys meant for the prompt do not answer, also not after 0.7 s of typing", { skip: !hasDialogs }, async () => {
  const { screen, answer } = await open("command: rm x");
  screen.shown.render(80);
  for (let i = 0; i < 6; i += 1) {
    screen.shown.handleInput("a");
    await sleep(DIALOG_GUARD_MS / 4);
  }
  screen.shown.handleInput(ENTER);
  assert.ok(screen.shown, "still open");
  await pause();
  screen.shown.handleInput(ENTER);
  assert.deepEqual(await answer, { option: "Allow" });
});

test("typing on after a pause does not answer either", { skip: !hasDialogs }, async () => {
  const { screen, answer } = await open("command: rm x");
  screen.shown.render(80);
  await pause();
  for (const key of [" ", "t", "h", "e", ENTER, "x", ENTER]) screen.shown.handleInput(key);
  assert.ok(screen.shown, "still open");
  await pause();
  screen.shown.handleInput(ENTER);
  assert.deepEqual(await answer, { option: "Allow" });
});

test("what stops fitting, or never fits, is not approved by an enter", { skip: !hasDialogs }, async () => {
  const detail = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
  const shrinking = await open(detail, 40);
  shrinking.screen.shown.render(80);
  shrinking.screen.tui.terminal.rows = 20;
  shrinking.screen.shown.render(80);
  const tiny = await open("command: rm x", 11);
  tiny.screen.shown.render(80);
  await pause();
  shrinking.screen.shown.handleInput(ENTER);
  tiny.screen.shown.handleInput(ENTER);
  assert.deepEqual(await shrinking.answer, { option: "Deny" });
  assert.deepEqual(await tiny.answer, { option: "Deny" });
});

test("a long detail: the choices fit, Deny is preselected, space shows the rest", { skip: !hasDialogs }, async () => {
  const detail = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n");
  const { screen, answer } = await open(detail, 30);
  const first = screen.shown.render(80);
  assert.ok(first.length + LINES_BELOW <= 30, `${first.length} lines`);
  assert.ok(first.some((line) => line.includes("Allow")) && first.some((line) => /lines 1 to \d+ of 60/.test(line)));
  await pause();
  let seen = "";
  for (let i = 0; i < 6; i += 1) {
    seen += screen.shown.render(80).join("\n");
    screen.shown.handleInput(" ");
  }
  assert.ok(seen.includes("line 60"));
  screen.shown.handleInput(ENTER);
  assert.deepEqual(await answer, { option: "Deny" });
});

test("a question waits until the terminal is free, and its guard starts then", { skip: !hasDialogs }, async () => {
  const { Dialogs } = await load("subagents/ui/dialogs.ts");
  const screen = makeDialogs();
  const dialogs = new Dialogs(screen.ctx);
  let quit;
  dialogs.runAlone(() => new Promise((resolve) => (quit = resolve)));
  const answer = dialogs.ask(question("x"));
  await pause();
  assert.equal(screen.shown, undefined);
  quit();
  await sleep(5);
  screen.shown.handleInput(ENTER);
  assert.ok(screen.shown, "still open");
  await pause();
  screen.shown.handleInput(ENTER);
  assert.deepEqual(await answer, { option: "Allow" });
});

test("a question that is taken back closes, open or not", { skip: !hasDialogs }, async () => {
  const { Dialogs } = await load("subagents/ui/dialogs.ts");
  const screen = makeDialogs();
  const dialogs = new Dialogs(screen.ctx);
  const [first, second] = [new AbortController(), new AbortController()];
  const answers = [dialogs.ask(question("1"), first.signal), dialogs.ask(question("2"), second.signal)];
  await sleep(0);
  second.abort();
  first.abort();
  assert.deepEqual(await Promise.all(answers), [undefined, undefined]);
  assert.equal(screen.shown, undefined);
});

test("no line is wider than the terminal", { skip: !hasDialogs }, async () => {
  const { screen } = await open("日本語 ".repeat(200) + "\u202e\u001b[31m", 12);
  for (let width = 4; width <= 200; width += 7) {
    for (const line of screen.shown.render(width)) {
      assert.ok(visibleWidth(line) <= width, `${visibleWidth(line)} at ${width}`);
      assert.doesNotMatch(line, /\u202e/);
    }
  }
});

const { renderPanel } = await load("subagents/ui/panel.ts");
const member = (extra) => ({ spec: { name: "Ana", role: "Reviewer" }, state: "working", since: Date.now(), activity: "Bash: x".repeat(100), asks: [], ...extra });

test("the panel fits every width", () => {
  for (let width = 1; width <= 200; width += 1) {
    for (const line of renderPanel({ members: [member(), member({ activity: "日本語".repeat(99) })], messageCount: 1 }, theme, width)) {
      assert.ok(visibleWidth(line) <= width, `${visibleWidth(line)} at ${width}`);
    }
  }
});

const { TeamStatus } = await load("subagents/ui/program-status.ts");
// No model: then the rule of the extension decides.
function makeStatus(members) {
  const sent = [];
  class Terminal {
    setProgramStatus(status) {
      sent.push(status.state);
    }
  }
  const terminal = new Terminal();
  const status = new TeamStatus({ isIdle: () => true, model: undefined }, { members }, terminal);
  return { sent, terminal, status };
}

test("done waits for the team, and is said once", async () => {
  const members = [member()];
  const { sent, terminal, status } = makeStatus(members);
  status.onRunStart(false);
  terminal.setProgramStatus({ state: "working" });
  terminal.setProgramStatus({ state: "done" });
  await sleep(20);
  assert.equal(sent.at(-1), "working");
  members[0].state = "idle";
  status.onTeamChange();
  status.onTeamChange();
  await sleep(150);
  assert.equal(sent.filter((state) => state === "done").length, 1);
});

test("a dialog on top of a withheld done", async () => {
  const { sent, terminal, status } = makeStatus([member()]);
  status.onRunStart(false);
  terminal.setProgramStatus({ state: "done" });
  await sleep(20);
  terminal.setProgramStatus({ state: "blocked" });
  terminal.setProgramStatus({ state: "done" });
  assert.equal(sent.at(-1), "working");
});

test("a reload does not leave the tab at working", async () => {
  const { sent, terminal, status } = makeStatus([member()]);
  status.onRunStart(false);
  terminal.setProgramStatus({ state: "done" });
  await sleep(20);
  status.dispose();
  assert.equal(sent.at(-1), "done");
});
