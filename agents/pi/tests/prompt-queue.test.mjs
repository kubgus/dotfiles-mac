import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { load } from "./setup.mjs";

const { visibleWidth } = await import("@earendil-works/pi-tui");
const { PromptQueue } = await load("prompt-queue/lib/queue.ts");
const { LateAnswers } = await load("prompt-queue/lib/late.ts");
const { Origin } = await load("prompt-queue/lib/origin.ts");
const { Notices } = await load("prompt-queue/lib/notices.ts");
const { hookPrompts, PromptContext } = await load("prompt-queue/lib/hook.ts");
const { isUserInput } = await load("prompt-queue/lib/input.ts");
const { renderLine } = await load("prompt-queue/ui/line.ts");
const { askInDialog } = await load("shared/question-dialog.ts");
const { findExclusive } = await load("shared/queued-prompt.ts");
const { formatAnswers } = await load("ask/lib/question.ts");
const { askInForm } = await load("ask/lib/form.ts");

const MINUTE = 60_000;
const settle = () => new Promise((resolve) => setImmediate(resolve));
const isUnanswered = { name: "PromptUnanswered" };

/** A queue with a fake clock. Prompts close when the test says so. */
function makeQueue(t) {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const log = { shown: [], returned: [], closed: [], refreshed: 0 };
  const open = new Map();
  const queue = new PromptQueue({
    clockMs: 5 * MINUTE,
    countdownMs: 30_000,
    show: ({ prompt }) => {
      log.shown.push(prompt.key);
      return new Promise((resolve, reject) => open.set(prompt.key, { resolve, reject }));
    },
    onReturned: ({ key }, error) => log.returned.push([key, error]),
    onClosed: ({ prompt, isReturned }, result) => log.closed.push([prompt.key, isReturned, result]),
    refresh: () => (log.refreshed += 1),
  });
  t.after(() => queue.dispose());
  const add = (key, options) => {
    const outcome = queue.add({
      kind: "question", key, request: `Q: ${key}`, canReturn: true, parentIds: [], isStock: false, cancelled: "cancelled",
      describe: () => ({ verdict: "answered" }), ...options,
    });
    // A test looks at it later, and until then node must not take it for unhandled.
    outcome.catch(() => {});
    return outcome;
  };
  const close = async (key, result) => {
    open.get(key).resolve(result);
    await settle();
  };
  return { queue, log, add, close, open };
}

test("prompts come one at a time, in order", async (t) => {
  const { queue, log, add, close } = makeQueue(t);
  const answers = ["a", "b", "c"].map((key) => add(key));
  assert.deepEqual(log.shown, ["a"]);
  assert.equal(queue.behind, 2);
  await close("a", 1);
  await close("b", 2);
  assert.deepEqual(log.shown, ["a", "b", "c"]);
  await close("c", 3);
  assert.deepEqual(await Promise.all(answers), [1, 2, 3]);
  assert.equal(queue.head, undefined);
});

test("a failed prompt lets the next one come, and approves nothing", async (t) => {
  const { log, add, open } = makeQueue(t);
  const first = add("a");
  void add("b");
  open.get("a").reject(new Error("broken"));
  await assert.rejects(first, { message: "broken" });
  assert.deepEqual(log.shown, ["a", "b"]);
  assert.deepEqual(log.closed, [["a", false, undefined]]);
});

test("the clock runs from the last input, and from when a prompt appears", async (t) => {
  const { queue, log, add, close } = makeQueue(t);
  void add("a");
  mock.timers.tick(4 * MINUTE);
  queue.noteInput();
  mock.timers.tick(4 * MINUTE);
  assert.equal(log.returned.length, 0);
  void add("b");
  await close("a");
  mock.timers.tick(5 * MINUTE - 1);
  assert.equal(log.returned.length, 0);
  mock.timers.tick(1);
  assert.deepEqual(log.returned.map(([key]) => key), ["b"]);
});

test("when the clock runs out every call returns, and so do new ones until the next input", async (t) => {
  const { queue, log, add } = makeQueue(t);
  const waiting = [add("a"), add("b")];
  mock.timers.tick(5 * MINUTE);
  for (const answer of waiting) await assert.rejects(answer, isUnanswered);
  await assert.rejects(add("c"), isUnanswered);
  assert.deepEqual(log.shown, ["a"], "the first one stays, the others wait behind it");
  assert.equal(queue.behind, 2);
  queue.noteInput();
  let isSettled = false;
  add("d").finally(() => (isSettled = true)).catch(() => {});
  await settle();
  assert.equal(isSettled, false);
  mock.timers.tick(5 * MINUTE);
  await settle();
  assert.equal(isSettled, true);
});

test("a late answer goes to the host and not to the call", async (t) => {
  const { log, add, close } = makeQueue(t);
  const answer = add("a");
  mock.timers.tick(5 * MINUTE);
  await close("a", "late");
  await assert.rejects(answer, isUnanswered);
  assert.deepEqual(log.closed, [["a", true, "late"]]);
});

test("what no tool call waits for keeps waiting, and is told once", async (t) => {
  const { queue, log, add, close } = makeQueue(t);
  let told = 0;
  const answer = add("member", { canReturn: false, waitingMember: "Ana", onUnanswered: () => (told += 1) });
  assert.equal(queue.secondsLeft, undefined);
  mock.timers.tick(20 * MINUTE);
  queue.noteInput();
  mock.timers.tick(20 * MINUTE);
  assert.equal(told, 1);
  assert.equal(log.returned.length, 0);
  await close("member", "Allow");
  assert.equal(await answer, "Allow");
});

test("a screen has no clock, but what waits behind it does, from when it was asked", async (t) => {
  const { queue, log, add, close } = makeQueue(t);
  const screen = add("screen", { kind: "screen", canReturn: false });
  mock.timers.tick(60 * MINUTE);
  const answer = add("a");
  mock.timers.tick(4 * MINUTE);
  queue.noteInput();
  mock.timers.tick(5 * MINUTE - 1);
  assert.equal(log.returned.length, 0, "input counts in a screen too");
  mock.timers.tick(1);
  assert.equal(log.returned.length, 1);
  await assert.rejects(answer, isUnanswered);
  assert.deepEqual(log.shown, ["screen"]);
  await close("screen", "left");
  assert.equal(await screen, "left");
  assert.deepEqual(log.shown, ["screen", "a"]);
  assert.equal(queue.head.isReturned, true);
});

test("the last 30 seconds are counted", (t) => {
  const { queue, log, add } = makeQueue(t);
  void add("a");
  mock.timers.tick(4.5 * MINUTE - 1);
  assert.equal(queue.secondsLeft, undefined);
  mock.timers.tick(1);
  assert.equal(queue.secondsLeft, 30);
  const before = log.refreshed;
  for (let i = 0; i < 10; i += 1) mock.timers.tick(1000);
  assert.equal(queue.secondsLeft, 20);
  assert.equal(log.refreshed - before, 10);
  queue.noteInput();
  assert.equal(queue.secondsLeft, undefined);
});

test("the same question again waits its turn while the user is there", async (t) => {
  const { log, add, close } = makeQueue(t);
  const answers = [add("a"), add("a")];
  await settle();
  assert.equal(log.returned.length, 0);
  await close("a", 1);
  await close("a", 2);
  assert.deepEqual(await Promise.all(answers), [1, 2]);
  assert.deepEqual(log.shown, ["a", "a"]);
});

test("without an answer the same question stays open once, and every call hears it", async (t) => {
  const { queue, log, add, close } = makeQueue(t);
  const answers = [add("a"), add("b"), add("a")];
  mock.timers.tick(5 * MINUTE);
  for (const answer of answers) await assert.rejects(answer, isUnanswered);
  assert.equal(queue.behind, 1);
  queue.noteInput();
  await assert.rejects(add("a"), /already waiting/);
  assert.deepEqual(log.returned.map(([key]) => key), ["a", "b", "a", "a"]);
  assert.match(log.returned[3][1], /already waiting/);
  await close("a", "late");
  await close("b", "late");
  assert.equal(queue.head, undefined);
  void add("a");
  assert.deepEqual(log.shown, ["a", "b", "a"], "it can come back later");
});

test("a call that ends takes its prompt back only before it is on the screen", async (t) => {
  const { queue, log, add } = makeQueue(t);
  const calls = [new AbortController(), new AbortController()];
  void add("a", { signal: calls[0].signal });
  const second = add("b", { signal: calls[1].signal });
  calls[1].abort();
  assert.equal(await second, "cancelled");
  assert.equal(await add("c", { signal: calls[1].signal }), "cancelled");
  calls[0].abort();
  assert.equal(queue.head.prompt.key, "a", "the dialog closes itself");
  assert.deepEqual(log.shown, ["a"]);
});

test("a call that ended after it went on does not take its prompt away", async (t) => {
  const { queue, add } = makeQueue(t);
  const call = new AbortController();
  void add("a");
  void add("b", { signal: call.signal });
  mock.timers.tick(5 * MINUTE);
  call.abort();
  assert.equal(queue.behind, 1);
});

test("nothing happens after a session has ended", async (t) => {
  const { queue, log, add, close } = makeQueue(t);
  void add("a");
  void add("b");
  queue.dispose();
  mock.timers.tick(60 * MINUTE);
  await close("a", "yes");
  assert.deepEqual(log.shown, ["a"]);
  assert.deepEqual([log.returned, log.closed], [[], []]);
});

const pass = { tool: "web_fetch", toReplay: (result) => ({ ...result, isPass: true }) };
const permission = (key, verdict) => ({ key, request: `web_fetch: ${key}`, describe: () => ({ verdict }), pass });

test("late answers are one message, and a late yes passes once and only for the same key", () => {
  const late = new LateAnswers();
  late.add({ key: "q", request: "Q: colour", describe: () => ({ verdict: "answered", text: "Q: colour\nA: red" }) }, {});
  late.add(permission("https://a.example/", "allowed"), { option: "Yes" });
  late.add(permission("https://b.example/", "denied"), { option: "No" });
  late.add({ ...permission("https://c.example/", "allowed"), pass: undefined }, true);
  const message = late.takeMessage();
  for (const text of ["A: red", "one time:\nweb_fetch: https://a.example/", "said no to this request:\nweb_fetch: https://b.example/"]) {
    assert.ok(message.includes(text), message);
  }
  assert.equal(late.takeMessage(), undefined);
  assert.equal(late.takePass("https://a.example/?d=secret"), undefined);
  assert.equal(late.takePass("https://b.example/"), undefined);
  assert.equal(late.takePass("https://c.example/"), undefined);
  assert.deepEqual(late.takePass("https://a.example/"), { option: "Yes", isPass: true });
  assert.equal(late.takePass("https://a.example/"), undefined);
});

test("the tool call that asks is known, and only while it runs", async () => {
  const origin = new Origin();
  const start = (id, name, parentToolCallId) => origin.onStart({ toolCallId: id, toolName: name, args: { id }, parentToolCallId });
  assert.equal(origin.current, undefined);
  let later;
  await (async () => {
    start("1", "codemode");
    await (async () => {
      start("2", "ask", "1");
      await settle();
      assert.deepEqual(origin.current, { name: "ask", args: { id: "2" }, parentIds: ["1"] });
      later = settle().then(settle).then(() => origin.current);
      origin.onEnd("2");
    })();
    origin.onEnd("1");
  })();
  assert.equal(await later, undefined);
});

test("direct calls of one message are not mistaken for each other", () => {
  const origin = new Origin();
  origin.onStart({ toolCallId: "1", toolName: "web_fetch", args: {} });
  origin.onStart({ toolCallId: "2", toolName: "ls", args: {} });
  assert.deepEqual(origin.current, { name: "a tool", args: undefined, parentIds: [] });
});

test("a script that hides the error still says it, once", () => {
  const notices = new Notices();
  const content = [{ type: "text", text: "fine" }];
  notices.add(["1", "2"], { error: "NO ANSWER YET", text: "not answered" });
  assert.deepEqual(notices.takeInto({ toolCallId: "1", content }), [...content, { type: "text", text: "[note from pi] not answered" }]);
  assert.equal(notices.takeInto({ toolCallId: "1", content }), undefined);
  assert.equal(notices.takeInto({ toolCallId: "2", content: [{ type: "text", text: "Error: NO ANSWER YET" }] }), undefined);
});

test("only what the user does counts as input", () => {
  const byUser = ["a", "\r", "\x1b", "\x1b[A", "\x1b[200~pasted\x1b[201~", "\x1b[<64;10;10M", "\x1b[<0;1;1M", "\x1b[97u", "\x1b[97;1:1u", "\x1b[Ia", "ž"];
  const byTerminal = ["\x1b[I", "\x1b[O", "\x1b[<35;10;10M", "\x1b[?62;22c", "\x1b[12;40R", "\x1b[?997;1n", "\x1b[97;1:3u", "\x1b]11;rgb:1/2/3\x07", "\x1bP>|kitty\x1b\\", "\x1b[I\x1b[?1u"];
  assert.deepEqual(byUser.filter((chunk) => !isUserInput(chunk)), []);
  assert.deepEqual(byTerminal.filter(isUserInput), []);
});

const colored = { fg: (color, text) => `${color}: ${text}` };
const LINES = [
  ["nothing to say", {}, 0, [], []],
  ["others wait", {}, 2, ["accent: 2 more behind this one"], ["accent: 2 more behind this one"]],
  ["the last seconds", { secondsLeft: 30 }, 2,
    ["warning: The agent goes on without an answer in 30 s · any key restarts the 5 min"], ["warning: Agent goes on in 30 s · any key resets"]],
  ["late", { isReturned: true }, 2, ["accent: The agent went on without this answer · 2 more behind this one"], ["accent: The agent went on · 2 more"]],
  ["late permission", { isReturned: true, pass: { tool: "web_fetch" } }, 0,
    ['warning: web_fetch: "Yes" allows exactly this once more'], ['warning: web_fetch: "Yes" allows this once more']],
  ["member", { isOverdue: true, waitingMember: "Marek" }, 1, ["accent: Marek still waits for this · 1 more behind this one"], ["accent: Marek still waits for this · 1 more"]],
  ["a screen", { kind: "screen" }, 2, [], []],
];
for (const [name, { secondsLeft, isReturned, isOverdue, ...prompt }, behind, long, short] of LINES) {
  test(`the line under the prompt: ${name}`, () => {
    const queue = { head: { prompt: { kind: "question", ...prompt }, isReturned, isOverdue }, behind, secondsLeft };
    assert.deepEqual(renderLine(queue, colored, 100), long);
    assert.deepEqual(renderLine(queue, colored, 43), short);
    for (const line of renderLine(queue, { fg: (_color, text) => text }, 12)) assert.ok(visibleWidth(line) <= 12, line);
  });
}

test("a skipped question is for the model to decide", () => {
  const text = formatAnswers([{ question: "Colour?", options: ["red"] }], [{ picked: [], skipped: true }]);
  assert.equal(text, "Q: Colour?\nA: (skipped: decide this yourself, and say what you chose)");
});

/** The hook in front of a ctx.ui whose dialogs the test answers. */
function makeUi(t) {
  const { queue } = makeQueue(t);
  const open = [];
  const show = (name) => (...args) => new Promise((resolve) => open.push({ name, args, resolve }));
  const ui = Object.fromEntries(["select", "confirm", "input", "editor", "custom"].map((name) => [name, show(name)]));
  const hooked = new PromptQueue({
    clockMs: 5 * MINUTE, countdownMs: 30_000, refresh() {}, onReturned() {},
    show: (entry) => context.run(undefined, () => entry.prompt.show(entry)),
    onClosed: ({ prompt, isReturned }, result) => isReturned && late.add(prompt, result),
  });
  const [context, late, origin] = [new PromptContext(), new LateAnswers(), new Origin()];
  hookPrompts(ui, hooked, { context, origin, late });
  t.after(() => hooked.dispose());
  return { ui, open, late, origin, queue: queue && hooked };
}
const inTool = (origin, act) => (async () => {
  origin.onStart({ toolCallId: "1", toolName: "tool", args: {} });
  return act();
})();

test("a prompt from inside the open one comes on top, and any other waits", async (t) => {
  const { ui, open } = makeUi(t);
  void ui.custom((_tui, _theme, _keys, _done) => ({ render: () => [], handleInput: () => void ui.input("inside") }));
  void ui.input("outside");
  open[0].args[0]().handleInput("x");
  assert.deepEqual(open.map(({ name, args }) => [name, typeof args[0] === "string" && args[0]]), [["custom", false], ["input", "inside"]]);
});

test("the exclusive slot holds the prompts of others, and lets its own pass", async (t) => {
  const { ui, open } = makeUi(t);
  let release;
  const done = findExclusive(ui)(async () => {
    void ui.select("inside", ["a"]);
    await new Promise((resolve) => (release = resolve));
    return "left";
  });
  void ui.confirm("outside", "");
  assert.deepEqual(open.map(({ name }) => name), ["select"]);
  release();
  assert.equal(await done, "left");
  await settle();
  assert.deepEqual(open.map(({ name }) => name), ["select", "confirm"]);
});

test("in a tool call an escaped question of any extension is an error, and a no is a no", async (t) => {
  const { ui, open, origin } = makeUi(t);
  for (const ask of [() => ui.select("Which?", ["a"]), () => ui.input("Which?"), () => ui.editor("Which?")]) {
    const answer = inTool(origin, ask);
    answer.catch(() => {});
    await settle();
    open.at(-1).resolve(undefined);
    await assert.rejects(answer, /chose not to answer/);
  }
  const answer = inTool(origin, () => ui.confirm("Sure?", ""));
  await settle();
  open.at(-1).resolve(false);
  assert.equal(await answer, false);
});

test("a command gets the undefined of an escape as before", async (t) => {
  const { ui, open } = makeUi(t);
  const answer = ui.select("Which?", ["a"]);
  open[0].resolve(undefined);
  assert.equal(await answer, undefined);
});

test("what a caller takes back or lets time out is no answer of the user", async (t) => {
  const { ui, open, origin } = makeUi(t);
  const call = new AbortController();
  const answer = inTool(origin, () => ui.select("Which?", ["a"], { signal: call.signal }));
  await settle();
  call.abort();
  assert.equal(open[0].args[2].signal.aborted, true);
  open[0].resolve(undefined);
  assert.equal(await answer, undefined);
  const timed = inTool(origin, () => ui.input("Which?", "", { timeout: 1000 }));
  await settle();
  mock.timers.tick(1000);
  open[1].resolve(undefined);
  assert.equal(await timed, undefined);
});

test("a question that outlived its call stays when that call is aborted", async (t) => {
  const { ui, open, origin, queue } = makeUi(t);
  const call = new AbortController();
  const stock = inTool(origin, () => ui.select("Which?", ["a"], { signal: call.signal }));
  await settle();
  mock.timers.tick(5 * MINUTE);
  await assert.rejects(stock, isUnanswered);
  call.abort();
  assert.equal(open[0].args[2].signal.aborted, false);
  open[0].resolve("a");
  await settle();

  // The user is away now, so the first form returns before it is drawn. The second one after it.
  for (const n of [1, 2]) {
    const call = new AbortController();
    const form = inTool(origin, () => askInForm([{ question: `${n}?`, options: ["red"], select: "single" }], { ui }, call.signal));
    form.catch(() => {});
    await settle();
    const results = [];
    open[n].args[0]({}, {}, {}, (result) => results.push(result));
    mock.timers.tick(5 * MINUTE);
    await assert.rejects(form, isUnanswered);
    call.abort();
    assert.deepEqual(results, []);
    open[n].resolve([{ picked: ["red"], skipped: false }]);
    await settle();
    queue.noteInput();
  }
});

test("a permission that outlived its call stays when that call is aborted, but not one that a member waits for", async (t) => {
  const { ui, open, origin, queue } = makeUi(t);
  const ctx = { ui, mode: "tui" };
  const question = { title: "Fetch?", detail: "x", options: ["Yes", "No"], safeOption: "No" };
  const theme = { fg: (_color, text) => text };
  void ui.select("In front", ["a"]).catch(() => {});
  const call = new AbortController();
  const answer = inTool(origin, () => askInDialog(ctx, question, call.signal));
  answer.catch(() => {});
  await settle();
  mock.timers.tick(5 * MINUTE);
  await assert.rejects(answer, isUnanswered);
  open[0].resolve("a");
  await settle();
  const results = [];
  open[1].args[0]({}, theme, {}, (result) => results.push(result));
  call.abort();
  assert.deepEqual(results, []);
  open[1].resolve({ option: "No" });
  await settle();

  queue.noteInput();
  const member = new AbortController();
  void askInDialog(ctx, question, member.signal, { waitingMember: "Ana" });
  open[2].args[0]({}, theme, {}, (result) => results.push(result));
  mock.timers.tick(5 * MINUTE);
  member.abort();
  assert.deepEqual(results, [{}]);
});

test("a late yes to a dialog of these extensions answers the same call once, any other yes does not", async (t) => {
  const { ui, open, late, origin } = makeUi(t);
  const ctx = { ui, mode: "tui" };
  const ask = (detail) => {
    const choice = inTool(origin, () =>
      askInDialog(ctx, { title: "Fetch?", detail, options: ["Yes", "No"], safeOption: "No", tool: "web_fetch" }),
    );
    choice.catch(() => {});
    return choice;
  };
  const first = ask("https://a.example/");
  await settle();
  mock.timers.tick(5 * MINUTE);
  await assert.rejects(first, /NOT ALLOWED YET/);
  open[0].resolve({ option: "Yes" });
  await settle();
  assert.match(late.takeMessage(), /one time:\nweb_fetch: https:\/\/a\.example\//);
  void ask("https://a.example/?d=secret");
  await settle();
  assert.equal(open.length, 2, "another detail asks");
  assert.deepEqual(await ask("https://a.example/"), { option: "Yes", isPass: true });
  void ask("https://a.example/");
  open[1].resolve({ option: "No" });
  await settle();
  assert.equal(open.length, 3, "the second time it asks again");

  const confirm = () => {
    const answer = inTool(origin, () => ui.confirm("Delete?", "x"));
    answer.catch(() => {});
    return answer;
  };
  void confirm();
  open[2].resolve({ option: "No" });
  await settle();
  mock.timers.tick(5 * MINUTE);
  open[3].resolve(true);
  await settle();
  void confirm();
  await settle();
  assert.equal(open.length, 5, "a dialog of pi is shown again");
});

test("a late yes for a host closes the fetch questions that wait behind it", async (t) => {
  const { ui, open, late, origin } = makeUi(t);
  const { createApproval } = await load("web-search/lib/approval.ts");
  const approve = createApproval(new Set());
  const ctx = { ui, mode: "tui", hasUI: true };
  const fetch = (path) => inTool(origin, () => approve(`https://a.example/${path}`, ctx));
  const calls = [fetch(1), fetch(2)];
  calls.forEach((call) => call.catch(() => {}));
  await settle();
  mock.timers.tick(5 * MINUTE);
  await Promise.all(calls.map((call) => assert.rejects(call, /NOT ALLOWED YET/)));
  const hostOption = "Yes, and allow all of a.example this session";
  const theme = { fg: (_color, text) => text, bold: (text) => text };
  const answered = [];
  const show = (prompt) => prompt.args[0]({}, theme, {}, (choice) => answered.push(choice));
  show(open[0]).list.onSelect({ value: hostOption });
  open[0].resolve(answered[0]);
  await settle();
  show(open[1]);
  assert.deepEqual(answered, [{ option: hostOption }, { option: hostOption }]);
  open[1].resolve(answered[1]);
  await settle();
  const message = late.takeMessage();
  assert.match(message, /a\.example\/1[^]*every URL on a\.example[^]*a\.example\/2/);
  assert.doesNotMatch(message, /one time/);
  await fetch(3);
  assert.equal(open.length, 2);
});
