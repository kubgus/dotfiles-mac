import assert from "node:assert/strict";
import { test } from "node:test";

import { load, sleep } from "./setup.mjs";

const { initTheme } = await import("@earendil-works/pi-coding-agent");
const { visibleWidth } = await import("@earendil-works/pi-tui");
initTheme("dark");
const theme = { fg: (_color, text) => text, bold: (text) => text };
const { DIALOG_GUARD_MS } = await load("shared/typing-guard.ts");
const { Dialogs } = await load("subagents/ui/dialogs.ts");

const KEYS = { "tui.select.up": "\x1b[A", "tui.select.down": "\x1b[B", "tui.select.confirm": "\r", "tui.select.cancel": "\x1b" };
const keybindings = { matches: (data, key) => KEYS[key] === data };
const LINES_BELOW = 5;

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
  const screen = makeDialogs(rows);
  const dialogs = new Dialogs(screen.ctx);
  const answer = dialogs.ask(question(detail));
  await sleep(0);
  return { screen, dialogs, answer };
}

test("keys meant for the prompt do not answer, also not after 0.7 s of typing", async () => {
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

test("typing on after a pause does not answer either", async () => {
  const { screen, answer } = await open("command: rm x");
  screen.shown.render(80);
  await pause();
  for (const key of [" ", "t", "h", "e", ENTER, "x", ENTER]) screen.shown.handleInput(key);
  assert.ok(screen.shown, "still open");
  await pause();
  screen.shown.handleInput(ENTER);
  assert.deepEqual(await answer, { option: "Allow" });
});

test("what stops fitting, or never fits, is not approved by an enter", async () => {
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

test("a long detail: the choices fit, Deny is preselected, space shows the rest", async () => {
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

test("a question waits until the terminal is free, and its guard starts then", async () => {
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

test("a dialog that comes back from under another one is guarded again", async () => {
  const { screen, answer } = await open("command: rm x");
  screen.shown.render(80);
  await pause();
  // What pi does when the dialog on top closes.
  screen.shown.invalidate();
  screen.shown.handleInput(ENTER);
  assert.ok(screen.shown, "still open");
  await pause();
  screen.shown.handleInput(ENTER);
  assert.deepEqual(await answer, { option: "Allow" });
});

const { confirmFetch } = await load("web-search/lib/confirm.ts");
const LONG_URL = `https://a.example/${"x".repeat(300)}?d=secret`;
function openFetch(signal) {
  const screen = makeDialogs();
  return { screen, answer: confirmFetch(LONG_URL, { ...screen.ctx, hasUI: true }, signal) };
}

test("the whole URL is on the screen before a fetch is allowed", async () => {
  const { screen, answer } = openFetch();
  const text = screen.shown.render(80).map((line) => line.trim()).join("");
  assert.ok(text.includes(LONG_URL), text);
  await pause();
  screen.shown.handleInput(ENTER);
  assert.equal(await answer, "url");
});

test("typing does not allow a fetch, and least of all the whole host", async () => {
  const { screen, answer } = openFetch();
  screen.shown.render(80);
  await pause();
  for (const key of ["o", "k", ENTER]) screen.shown.handleInput(key);
  assert.ok(screen.shown, "still open");
  await pause();
  screen.shown.handleInput(KEYS["tui.select.up"]);
  screen.shown.handleInput(ENTER);
  assert.equal(await answer, "host");
});

test("a fetch that was cancelled leaves no approval", async () => {
  const cancelling = new AbortController();
  const { screen, answer } = openFetch(cancelling.signal);
  cancelling.abort();
  await assert.rejects(answer, { name: "AbortError" });
  assert.equal(screen.shown, undefined);
});

test("a browser start asks again after a cancelled call, and shows no control characters", async () => {
  const handlers = {};
  const { default: confirmBrowser } = await load("browser-confirm/index.ts");
  confirmBrowser({ on: (name, act) => (handlers[name] = act) });
  const screen = makeDialogs();
  const call = (signal) =>
    handlers.tool_call(
      { toolName: "mcp__playwright__browser_navigate", input: { url: "https://a.example/\u001b]52;c;eA==\u0007" } },
      { ...screen.ctx, hasUI: true, signal },
    );
  const cancelling = new AbortController();
  const first = call(cancelling.signal);
  while (!screen.shown) await sleep(5);
  assert.doesNotMatch(screen.shown.render(80).join(""), /[\u001b\u0007]\]52|\u0007/);
  cancelling.abort();
  assert.equal((await first).block, true);
  const second = call();
  while (!screen.shown) await sleep(5);
  await pause();
  screen.shown.handleInput(ENTER);
  assert.equal(await second, undefined);
});

const { QuestionForm } = await load("ask/lib/form.ts");
test("the ask form takes no key before the first pause, also when it comes back", async () => {
  let answers;
  const form = new QuestionForm([{ question: "Delete it?", options: ["Delete", "Keep"], select: "single" }], theme, (done) => (answers = done));
  for (const key of ["f", "i", "x", ENTER]) form.handleInput(key);
  assert.equal(answers, undefined);
  await pause();
  form.handleInput(KEYS["tui.select.down"]);
  form.invalidate();
  form.handleInput(ENTER);
  assert.equal(answers, undefined);
  await pause();
  form.handleInput(ENTER);
  assert.deepEqual(answers, [{ picked: ["Keep"] }]);
});

test("a question that is taken back closes, open or not", async () => {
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

test("no line is wider than the terminal", async () => {
  const { screen } = await open("日本語 ".repeat(200) + "\u202e\u001b[31m", 12);
  for (let width = 4; width <= 200; width += 7) {
    for (const line of screen.shown.render(width)) {
      assert.ok(visibleWidth(line) <= width, `${visibleWidth(line)} at ${width}`);
      assert.doesNotMatch(line, /\u202e/);
    }
  }
});

const { renderPanel } = await load("subagents/ui/panel.ts");
const ana = { name: "Ana", role: "Reviewer", provider: "claude", access: "read", cwd: "/repo" };
const member = (extra) => ({ spec: ana, state: "working", since: Date.now(), activity: "Bash: x".repeat(100), asks: [], notices: [], ...extra });

test("the panel fits every width", () => {
  for (let width = 1; width <= 200; width += 1) {
    for (const line of renderPanel({ members: [member(), member({ activity: "日本語".repeat(99) })], messageCount: 1 }, theme, width, "/repo")) {
      assert.ok(visibleWidth(line) <= width, `${visibleWidth(line)} at ${width}`);
    }
  }
});

test("the panel shows model and effort, and a dash where it does not know them", () => {
  const spec = { ...ana, model: "anthropic/claude-opus-5-5", effort: "medium" };
  const members = [member({ spec }), member()];
  const [, known, unknown] = renderPanel({ members, messageCount: 0 }, theme, 120, "/repo");
  assert.match(known, /Reviewer +✻ +opus-5-5 +medium +working/);
  assert.match(unknown, /Reviewer +✻ +- +- +working/);
});

test("the panel marks what is special about a member", () => {
  const row = (extra, spec, cwd = "/repo") =>
    renderPanel({ members: [member({ ...extra, spec: { ...ana, ...spec } })], messageCount: 0 }, theme, 130, cwd)[1];
  assert.doesNotMatch(row(), /[π∩✎⌂⇱⇠⋯⎇]/);
  const all = row(
    { isAttached: true, notices: ["news"] },
    { provider: "pi", caveman: true, access: "write", cwd: "/other", owesReport: true },
  );
  assert.match(all, /π∩✎⌂ .*working +⇱⇠⋯/);
  const worktree = { repo: "/repo", path: "/trees/a", branch: "a" };
  assert.match(row({}, { cwd: "/trees/a", worktree }, "/repo/sub"), /✻ +- .*⎇ Bash/);
  assert.doesNotMatch(row({}, { cwd: "/trees/a", worktree }, "/repo/sub"), /⌂/);
});

const { TeamStatus } = await load("subagents/ui/program-status.ts");
// No model: then the rule of the extension decides.
function makeStatus(members) {
  const sent = [];
  const messages = [];
  class Terminal {
    setProgramStatus(status) {
      sent.push(status.state);
      messages.push(status.message);
    }
  }
  const terminal = new Terminal();
  const status = new TeamStatus({ isIdle: () => true, model: undefined }, { members }, terminal);
  return { sent, messages, terminal, status };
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

test("a verdict or a change of the team does not hide a dialog", async () => {
  const members = [member()];
  const { sent, terminal, status } = makeStatus(members);
  status.onRunStart(false);
  terminal.setProgramStatus({ state: "done" });
  // Before the verdict is there.
  terminal.setProgramStatus({ state: "blocked" });
  await sleep(20);
  members[0].state = "idle";
  status.onTeamChange();
  await sleep(150);
  assert.equal(sent.at(-1), "blocked");
  terminal.setProgramStatus({ state: "done" });
  assert.equal(sent.at(-1), "done");
});

test("the tab gets the new name of the session", async () => {
  const { messages, terminal, status } = makeStatus([member()]);
  status.onRunStart(true);
  terminal.setProgramStatus({ state: "done", message: "old" });
  await sleep(20);
  terminal.setProgramStatus({ state: "done", message: "new" });
  assert.equal(messages.at(-1), "new");
});

const { openMember } = await load("subagents/ui/open.ts");
test("Ctrl+C while a member has the terminal does not end the lead", async () => {
  const tui = { stop() {}, start() {}, requestRender() {} };
  const ctx = {
    mode: "tui",
    ui: { custom: (factory) => new Promise((resolve) => factory(tui, theme, keybindings, resolve)), notify() {}, setTitle() {} },
    sessionManager: { getSessionName() {}, getCwd: () => "/" },
  };
  const before = process.listenerCount("SIGINT");
  let during;
  const team = {
    members: [member()],
    whenReady: async () => ({ openTools: 0 }),
    open: (_name, run) => run({ command: "/bin/sleep", args: ["0.3"] }, "/", () => (during = process.listenerCount("SIGINT"))),
  };
  await openMember(ctx, team, new Dialogs(ctx), "Ana");
  // Without a listener of its own, the signal ends the process.
  assert.equal(during, before + 1);
  assert.equal(process.listenerCount("SIGINT"), before);
});

test("a reload does not leave the tab at working", async () => {
  const { sent, terminal, status } = makeStatus([member()]);
  status.onRunStart(false);
  terminal.setProgramStatus({ state: "done" });
  await sleep(20);
  status.dispose();
  assert.equal(sent.at(-1), "done");
});
