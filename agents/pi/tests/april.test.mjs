import assert from "node:assert/strict";
import { test } from "node:test";

import { load, sleep } from "./setup.mjs";

const { initTheme } = await import("@earendil-works/pi-coding-agent");
initTheme("dark");
const theme = { fg: (_color, text) => text, bold: (text) => text };

const { matchOptions } = await load("april/lib/words.ts");
const { findFixed, isCalled, SayLines, stripName, summarize } = await load("april/lib/phrases.ts");
const { answerPrompt, describePrompt } = await load("april/lib/dialog.ts");
const { describeSessions, findFastModel, parseDecision, parseReading } = await load("april/lib/router.ts");
const { silenceReports } = await load("april/lib/quiet-terminal.ts");
const { Leader } = await load("april/lib/leader.ts");
const { runCommand } = await load("april/lib/commands.ts");
const { ECHO_MS, FINISHED_MS, SETTLE_MS } = await load("april/config.ts");
const { findPrompt } = await load("shared/open-prompts.ts");
const { askInDialog } = await load("shared/question-dialog.ts");
const { QuestionForm } = await load("ask/lib/form.ts");

const settle = () => sleep(FINISHED_MS + 40);

test("an option is picked by its number, its name or its start", () => {
  const options = ["Delete the file", "Keep it", "Rename it"];
  assert.deepEqual(matchOptions("Two.", options), [1]);
  assert.deepEqual(matchOptions("the second one", options), [1]);
  assert.deepEqual(matchOptions("options one and three", options), [0, 2]);
  assert.deepEqual(matchOptions("keep it", options), [1]);
  assert.deepEqual(matchOptions("I have two cats", options), []);
});

test("a fixed phrase is one only if nothing else was said", () => {
  assert.equal(findFixed("Stop."), "stop");
  assert.equal(findFixed("stop the server"), undefined);
  assert.equal(findFixed("Approve"), "approve");
  assert.equal(findFixed("don't approve"), undefined);
  assert.equal(findFixed("Po anglicky"), "en");
});

test("the name goes, and with an echo everything in front of it", () => {
  assert.equal(stripName("Hey April, show the diff", false), "show the diff");
  assert.equal(stripName("What do you think, April?", false), "What do you think,");
  assert.equal(stripName("the tests passed but April, stop", true), "stop");
  assert.equal(isCalled("April, go"), true);
  assert.equal(isCalled("is it right, April?"), true);
  assert.equal(isCalled("we fly in April to Rome"), false);
});

test("only the Say lines of a streamed reply are spoken", () => {
  const lines = new SayLines();
  assert.deepEqual(lines.take("Say: Do"), []);
  assert.deepEqual(lines.take("ne.\nDetails\nSay: Bye"), ["Done."]);
  assert.deepEqual(lines.end(), ["Bye"]);
  assert.equal(summarize("# Result\nAll 3.5 tests pass. See [it](https://x.y). More."), "Result All 3.5 tests pass. See it.");
});

const session = (name, more = {}) => ({ name, folder: "~/" + name, isLocal: false, isBusy: false, usedAt: 0, asked: [], ...more });

test("a decision names a route and a session, and nothing after its line counts", () => {
  const sessions = [session("web"), session("api"), session("api")];
  assert.deepEqual(parseDecision("SEND api | On it.\nWait, I meant web", sessions, 0), { route: "send", session: 1, say: "On it." });
  assert.equal(parseDecision("SEND api 2 | On it.", sessions, 0).session, 2);
  assert.equal(parseDecision("SEND nowhere | On it.", sessions, 1).session, 1);
  assert.deepEqual(parseDecision("IGNORE web |", sessions, 0), { route: "ignore", session: 0, say: "" });
  assert.throws(() => parseDecision("I think web", sessions, 0));
});

test("a permission is not shown to the fast model", () => {
  const prompt = { id: 1, say: "Permission needed. secret detail", isPermission: true };
  assert.doesNotMatch(describeSessions([session("web", { prompt })], 0), /secret/);
});

test("the newest Haiku is used, whatever pi lists first", () => {
  const ids = ["claude-haiku-5-5", "claude-haiku-4-5-20251001", "claude-haiku-6-0", "claude-opus-7-0", "claude-haiku-5-10"];
  const ctx = (list) => ({ modelRegistry: { getAvailable: () => list.map((id) => ({ provider: "anthropic", id })) } });
  assert.equal(findFastModel(ctx(ids)).id, "claude-haiku-6-0");
  assert.equal(findFastModel(ctx(["claude-haiku-5-5", "claude-haiku-5-10"])).id, "claude-haiku-5-10");
  assert.throws(() => findFastModel(ctx(["claude-opus-7-0"])), /no login/);
});

test("the reading of an answer", () => {
  assert.deepEqual(parseReading("PICK 2 NOTE", 3), { kind: "answer", picked: [1], hasNote: true });
  assert.deepEqual(parseReading("PICK 1 3", 3), { kind: "answer", picked: [0, 2], hasNote: false });
  assert.deepEqual(parseReading("PICK 9", 3), { kind: "unclear" });
  assert.deepEqual(parseReading("SKIP", 3), { kind: "skip" });
});

const nobody = () => assert.fail("no model may read this");

function permission(detail) {
  const chosen = [];
  return { chosen, prompt: { kind: "permission", title: "Fetch?", detail, approve: () => chosen.push("yes"), deny: () => chosen.push("no") } };
}

test("a permission takes approve, said alone, and no model reads it", async () => {
  const { chosen, prompt } = permission("https://pay-pal.com/x");
  assert.match(describePrompt(prompt), /pay dash pal dot com slash x\. Approve, or deny/);
  for (const said of ["yes", "sure go ahead", "don't approve", "I would approve that"]) await answerPrompt(prompt, said, nobody);
  assert.deepEqual(chosen, []);
  await answerPrompt(prompt, "Approve.", nobody);
  assert.deepEqual(chosen, ["yes"]);
});

test("what the ear cannot tell apart needs the keyboard", async () => {
  for (const detail of ["rm -rf $HOME; ls", "https://p\u0430ypal.com", "x".repeat(400)]) {
    const { chosen, prompt } = permission(detail);
    assert.match(describePrompt(prompt), /look at the screen/);
    await answerPrompt(prompt, "approve", nobody);
    assert.deepEqual(chosen, []);
    await answerPrompt(prompt, "deny", nobody);
    assert.deepEqual(chosen, ["no"]);
  }
});

test("a dialog offers only a yes that is no broader than the request", async () => {
  const offerOf = async (question) => {
    let offer;
    const custom = (factory) =>
      new Promise((resolve) => {
        factory({ terminal: { rows: 40 }, requestRender() {} }, theme, { matches: () => false }, resolve);
        offer = findPrompt();
      });
    const choice = askInDialog({ mode: "tui", ui: { custom } }, { title: "T", detail: "d", safeOption: "No", ...question });
    (offer.approve ?? offer.deny)();
    const { option } = await choice;
    assert.equal(findPrompt(), undefined, "withdrawn");
    return [Boolean(offer.approve), option];
  };
  assert.deepEqual(await offerOf({ options: ["Yes", "No"] }), [true, "Yes"]);
  assert.deepEqual(await offerOf({ options: ["All", "Yes", "No"], preselected: "Yes" }), [true, "Yes"]);
  assert.deepEqual(await offerOf({ options: ["Allow", "No", "Why"], reasonOption: "Why" }), [true, "Allow"]);
  assert.deepEqual(await offerOf({ options: ["All of the site", "Yes", "No"] }), [false, "No"]);
  assert.deepEqual(await offerOf({ options: ["Postgres", "No"] }), [false, "No"], "not a plain yes, so it would have to be read out");
});

test("the form of ask gets picks, notes and skips", async () => {
  let answers;
  const questions = [
    { question: "Which?", options: ["Red", "Blue"], select: "single" },
    { question: "Any of these?", options: ["a", "b", "c"], select: "multi" },
    { question: "Up to you?", options: ["a", "b"], select: "single" },
    { question: "Why?", select: "single" },
  ];
  const form = new QuestionForm(questions, theme, (done) => (answers = done));
  const prompt = { kind: "question", read: () => form.read(), answer: (...given) => form.answer(...given), cancel() {} };
  const readings = {
    "the blue one but darker": { kind: "answer", picked: [1], hasNote: true },
    "whatever you like": { kind: "skip" },
    "because it is": { kind: "answer", picked: [], hasNote: true },
  };
  const read = async (words) => readings[words] ?? { kind: "unclear" };
  assert.match(describePrompt(prompt), /Which\? 1: Red\. 2: Blue\./);
  assert.match(await answerPrompt(prompt, "mumble", read), /I heard "mumble"/);
  for (const words of ["the blue one but darker", "one and three", "whatever you like", "because it is"]) await answerPrompt(prompt, words, read);
  assert.deepEqual(answers, [
    { picked: ["Blue"], comment: "the blue one but darker" },
    { picked: ["a", "c"] },
    { picked: [], skipped: true },
    { picked: [], custom: "because it is" },
  ]);
});

test("the terminal hears no reason to notify", () => {
  const esc = "\x1b";
  const report = (fields) => esc + "]7501;" + fields + esc + "\\";
  assert.equal(silenceReports("a" + report("state=blocked:kind=permission:msg=eA==") + "b"), "a" + report("state=idle") + "b");
  assert.equal(silenceReports(report("state=done")), report("state=idle"));
  assert.equal(silenceReports(report("state=working")), report("state=working"));
});

/** April with a fake ear, voice and model. decisions: what the model says to which words. */
function wake(t, sessions, decisions = {}) {
  const log = [];
  const asked = [];
  const microphones = [];
  let ear;
  let voice;
  const speaker = {
    isBusy: false,
    current: "",
    ended: "",
    get lately() {
      return speaker.ended + " " + speaker.current;
    },
    say: (text) => log.push(["say", text]),
    chime() {},
    stop() {
      const rest = speaker.current ? [speaker.current] : [];
      Object.assign(speaker, { isBusy: false, current: "" });
      return rest;
    },
    dispose() {},
  };
  const host = {
    down: (to, message) => log.push([to, message]),
    decide: async (words) => {
      asked.push(words);
      const decision = decisions[words];
      if (!decision) throw new Error("too slow");
      return { session: 0, say: "", ...decision };
    },
    listWords: () => [],
    listCommands: () => [],
    warmUp() {},
    listOutputs: async () => [{ name: "MacBook Air Speakers", kind: "built into the Mac" }, { name: "AirPods", kind: "Bluetooth" }],
    useOutput: async (name) => log.push(["output", name]),
    turnOff: () => log.push(["off"]),
    showStatus() {},
    warn() {},
  };
  // The ear answers a flush with the whole sentence.
  const send = (command) => {
    log.push([command]);
    if (command === "flush") ear.onUtterance("the whole sentence");
  };
  const parts = {
    listen: ({ microphone }, events) => (microphones.push(microphone), (ear = events), { send, close() {} }),
    speak: (events) => ((voice = events), speaker),
  };
  const leader = new Leader(host, parts);
  t.after(() => leader.close());
  sessions.forEach((state) => leader.hearMember(state.name, { state }));
  const speak = (text) => Object.assign(speaker, { isBusy: true, current: text });
  const finish = () => {
    Object.assign(speaker, { isBusy: false, current: "" });
    voice.onIdle();
  };
  const hear = (text) => {
    ear.onWake();
    ear.onPartial(text);
  };
  return { log, asked, microphones, leader, speaker, hear, speak, finish, ear: () => ear };
}

test("words go to the session that they fit, exactly as said, with what April said about it", async (t) => {
  const { log, hear } = wake(t, [session("web", { usedAt: 2 }), session("api", { usedAt: 1 })], {
    "April, run the api tests": { route: "send", session: 1, say: "On it." },
  });
  hear("April, run the api tests");
  await settle();
  assert.deepEqual(log[0], ["flush"], "and the ear is told that this was all");
  assert.equal(log[1][0], "api");
  assert.equal(log[1][1].words, "April, run the api tests");
  assert.match(log[1][1].note, /On it/);
  assert.deepEqual(log[2], ["say", "On it."]);
});

test("what is not for her reaches no agent", async (t) => {
  const { log, asked, hear } = wake(t, [session("web")], { "we fly to Rome in April": { route: "ignore" } });
  hear("we fly to Rome in April");
  await settle();
  assert.deepEqual(log, [["flush"]]);
  assert.deepEqual(asked, ["we fly to Rome in April"], "the model sees the name in its place");
});

test("she goes on after an interruption that was not for her", async (t) => {
  const { log, hear, speak } = wake(t, [session("web")], {
    "April is what we call her": { route: "ignore" },
  });
  speak("The tests passed.");
  hear("the tests April is what we call her");
  await settle();
  assert.deepEqual(log, [["flush"], ["say", "The tests passed."]]);
});

test("without the model only a name at the start or the end counts", async (t) => {
  for (const [words, isSent] of [["April, use Postgres", true], ["we fly in April to Rome", false]]) {
    const { log, hear } = wake(t, [session("web")]);
    hear(words);
    await settle();
    assert.equal(log.some(([to]) => to === "web"), isSent, words);
  }
});

test("while a session is local, no word goes to the model", async (t) => {
  const { log, asked, hear } = wake(t, [session("web", { usedAt: 5 }), session("api", { isLocal: true })]);
  hear("April, use Postgres");
  await settle();
  assert.deepEqual(asked, []);
  assert.deepEqual(log.at(-1), ["web", { words: "April, use Postgres" }]);
});

test("a pause to think does not end a sentence, but stop is quick", async (t) => {
  const { log, hear, ear } = wake(t, [session("web", { isBusy: true })], {
    "April, use Postgres": { route: "send" },
    "April, use Postgres for the tests only": { route: "send" },
  });
  hear("April, use Postgres");
  await sleep(FINISHED_MS - 200);
  ear().onPartial("April, use Postgres for the tests only");
  await sleep(FINISHED_MS - 200);
  assert.deepEqual(log, []);
  await sleep(250);
  assert.deepEqual(log.filter(([to]) => to === "web").map(([, { words }]) => words), ["April, use Postgres for the tests only"]);
  const other = wake(t, [session("web", { isBusy: true })]);
  other.hear("April, stop");
  await sleep(SETTLE_MS + 40);
  assert.deepEqual(other.log.at(-1), ["web", { stop: true }]);
});

test("more words replace what was decided about fewer", async (t) => {
  const { log, hear, ear } = wake(t, [session("web")], {
    "April, stop using": { route: "wait" },
    "April, stop using Redis": { route: "send", say: "On it." },
  });
  hear("April, stop using");
  await settle();
  assert.deepEqual(log, [], "a sentence that is not finished waits");
  ear().onPartial("April, stop using Redis");
  await settle();
  assert.equal(log[1][1].words, "April, stop using Redis");
});

test("each session hears only what April said about it", async (t) => {
  const { log, hear } = wake(t, [session("web"), session("api")], {
    "April, how is web": { route: "answer", session: 0, say: "Fine." },
    "April, test api": { route: "send", session: 1 },
    "April, test web": { route: "send", session: 0 },
  });
  for (const words of ["April, how is web", "April, test api", "April, test web"]) {
    hear(words);
    await settle();
  }
  const sent = log.filter(([, message]) => message?.words);
  assert.deepEqual(sent[0], ["api", { words: "April, test api" }]);
  assert.match(sent[1][1].note, /how is web.*Fine/);
});

test("an interruption stops the run first", async (t) => {
  const { log, hear } = wake(t, [session("web", { isBusy: true })], { "April, not that table": { route: "interrupt", say: "Stopping." } });
  hear("April, not that table");
  await settle();
  assert.deepEqual(log.slice(1, 3).map(([to, message]) => [to, Object.keys(message)]), [["web", ["stop"]], ["web", ["words", "note"]]]);
});

test("stop means her voice while she speaks, and else the agent", async (t) => {
  const { log, hear, speak } = wake(t, [session("web", { isBusy: true })]);
  speak("A long story.");
  hear("a long April stop");
  await settle();
  assert.deepEqual(log, [["flush"]]);
  const other = wake(t, [session("web", { isBusy: true })]);
  other.hear("April, stop.");
  await settle();
  assert.deepEqual(other.log, [["flush"], ["web", { stop: true }]]);
});

test("she starts on the Mac's microphone, and uses the headphones only on request", async (t) => {
  const { log, microphones, hear, ear } = wake(t, [session("web")], { "April, listen to me on the AirPods": { route: "listen_headphones" } });
  hear("April, listen to me on the AirPods");
  await settle();
  hear("April, use the Mac microphone");
  await settle();
  hear("April, listen through my headphones.");
  await settle();
  ear().onError("the microphone was disconnected");
  assert.deepEqual(microphones, ["mac", "headphones", "mac", "headphones", "mac"]);
  assert.match(log.at(-1)[1], /cannot reach your headphones/);
});

test("the sound moves to an output that is there, and else she asks", async (t) => {
  const { log, hear } = wake(t, [session("web")], {
    "April, use my headphones": { route: "output", output: "AirPods" },
    "April, use the kitchen": { route: "output" },
  });
  hear("April, use my headphones");
  await settle();
  assert.deepEqual(log.slice(1), [["output", "AirPods"], ["say", "The sound is on AirPods now."]]);
  hear("April, use the kitchen");
  await settle();
  assert.match(log.findLast(([kind]) => kind === "say")[1], /There is: MacBook Air Speakers, AirPods/);
  const outputs = [{ name: "device 2", kind: "Bluetooth" }, { name: "LG TV", kind: "screen" }];
  const outputOf = (reply) => parseDecision(reply, [session("web")], 0, outputs).output;
  assert.equal(outputOf("OUTPUT device 2 (headphones) | ok"), "device 2");
  assert.equal(outputOf("OUTPUT headphones | ok"), "device 2");
  assert.equal(parseDecision("OUTPUT Toaster | ok", [session("web")], 0, [{ name: "AirPods", kind: "Bluetooth" }]).output, undefined);
});

test("a command goes to its session once she has said so", async (t) => {
  const { log, hear, speak, finish } = wake(t, [session("web"), session("api")], {
    "April, start over in api": { route: "command", session: 1, command: "/new", say: "A fresh start." },
  });
  hear("April, start over in api");
  await settle();
  assert.deepEqual(log.slice(1), [["say", "A fresh start."], ["api", { command: "/new", words: "April, start over in api" }]]);
  assert.deepEqual(parseDecision("COMMAND api /model anthropic/opus | Opus.", [session("web"), session("api")], 0), {
    route: "command", session: 1, say: "Opus.", command: "/model anthropic/opus",
  });
  assert.throws(() => parseDecision("COMMAND api | Hm.", [session("api")], 0));
});

test("only listed commands run, and a skill gets what the user said", async () => {
  const typed = [];
  let text = "a draft";
  let hasFocus = true;
  const listen = (key) => {
    if (!hasFocus) return;
    if (String(key) === " ") text += " ";
    else (typed.push(text.trim()), (text = ""));
  };
  process.stdin.on("data", listen);
  const model = { provider: "anthropic", id: "claude-opus-5-6" };
  const set = [];
  const pi = {
    getCommands: () => [{ name: "skill:snapshot-mac", source: "skill" }, { name: "team", source: "extension" }],
    setModel: async ({ id }) => set.push(id) > 0,
    setThinkingLevel: (level) => set.push(level),
  };
  const ctx = { scopedModels: [{ model }], ui: { getEditorText: () => text, setEditorText: (value) => (text = value) } };
  const run = (command) => runCommand(pi, ctx, command, "April, save my settings");
  assert.equal(await run("/new"), undefined);
  await sleep(450);
  assert.equal(text, "a draft", "it comes back");
  await run("/skill:snapshot-mac made up by the model");
  await run("/team Ana");
  await run("/model opus");
  await run("/thinking high");
  hasFocus = false;
  assert.match(await run("/new"), /menu open/);
  for (const command of ["/share", "/quit", "/logout", "/april", "rm -rf"]) assert.match(await run(command), /do not have/);
  process.stdin.off("data", listen);
  process.stdin.pause();
  assert.deepEqual(typed, ["/new", "/skill:snapshot-mac April, save my settings", "/team Ana"]);
  assert.deepEqual(set, ["claude-opus-5-6", "high"]);
});

test("her own sentence with her name does not wake her, also just after it", async (t) => {
  const { log, hear, speaker } = wake(t, [session("web", { prompt: { id: 1, say: "Approve?", isPermission: true } })]);
  speaker.ended = "Approve it, April.";
  hear("Approve it, April.");
  await settle();
  assert.equal(log.some(([, message]) => message?.answer), false);
});

test("approve waits for the end of the sentence", async (t) => {
  const { log, hear, ear } = wake(t, [session("web", { prompt: { id: 1, say: "Approve?", isPermission: true } })]);
  hear("April, approve");
  await sleep(SETTLE_MS + 300);
  ear().onPartial("April, approve no wait");
  await settle();
  assert.equal(log.some(([, message]) => message?.answer === "approve"), false);
});

test("an answer without the name is not cut, and nothing she says is taken for one", async (t) => {
  const { log, leader, ear, speak, finish } = wake(t, [session("web", { prompt: { id: 1, say: "Which?", isPermission: false } }), session("api")]);
  await sleep(ECHO_MS + 40);
  assert.deepEqual(log.at(-1), ["open"]);
  leader.hearMember("api", { say: "The build is done." });
  assert.deepEqual(log.slice(-2).map(([kind]) => kind), ["close", "say"]);
  speak("The build is done.");
  finish();
  await sleep(ECHO_MS + 40);
  ear().onPartial("the");
  assert.notDeepEqual(log.at(-1), ["close"]);
  ear().onPartial("the second one");
  await settle();
  assert.equal(log.find(([, message]) => message?.answer)[1].answer, "the second one");
});

test("stop cancels a command that waits for her to finish", async (t) => {
  const { log, hear, speak, finish } = wake(t, [session("web")]);
  speak("Something long.");
  hear("Something April new session");
  await settle();
  speak("A new session.");
  hear("A new April stop");
  await settle();
  finish();
  assert.equal(log.filter(([, message]) => message?.command).length, 1, "only the one that ran before");
});

test("when she asks which session, the first sentence goes there", async (t) => {
  const { log, hear, ear, speak, finish } = wake(t, [session("web"), session("api")], {
    "April, is the invoice ready": { route: "unsure", say: "Web, or api?" },
    "April, the api one": { route: "that", session: 1, say: "On it." },
    "April, go to web": { route: "switch", session: 0, say: "Web, then." },
  });
  hear("April, is the invoice ready");
  await settle();
  assert.equal(log.some(([, message]) => message?.words), false);
  speak("Web, or api?");
  finish();
  await sleep(ECHO_MS + 40);
  ear().onPartial("the api one");
  await settle();
  assert.equal(log.find(([, message]) => message?.words)[1].words, "April, is the invoice ready");
  assert.equal(log.find(([, message]) => message?.words)[0], "api");
  hear("April, go to web");
  await settle();
  assert.deepEqual(log.at(-1), ["say", "Web, then."], "no agent hears of it");
  hear("April, stop");
  await settle();
  assert.deepEqual(log.at(-1), ["web", { stop: true }]);
});

const question = { id: 7, say: "Which? 1: a. 2: b.", isPermission: false };

test("a question is read out, and right after it needs no name", async (t) => {
  const { log, leader, speak, finish, ear } = wake(t, [session("web")]);
  speak("Something before it.");
  leader.hearMember("web", { state: session("web", { prompt: question }) });
  assert.deepEqual(log.at(-1), ["say", question.say]);
  ear().onPartial("two");
  await settle();
  assert.equal(log.length, 1, "not while she reads");
  finish();
  await sleep(ECHO_MS + 40);
  assert.deepEqual(log.at(-1), ["open"]);
  ear().onPartial("the second one");
  await settle();
  assert.deepEqual(log.at(-1), ["web", { answer: "the second one", prompt: 7, isLocal: false }]);
  const { length } = log;
  leader.hearMember("web", { say: "I heard the second one." });
  finish();
  await sleep(ECHO_MS + 40);
  assert.deepEqual(log.slice(length), [["say", "I heard the second one."]], "a second try needs the name");
});

test("she can be interrupted while she reads a question or a permission, but not by herself", async (t) => {
  const prompt = { id: 1, say: "Permission needed. Fetch example dot com. Approve, or deny?", isPermission: true };
  const { log, leader, speak, hear } = wake(t, [session("web")]);
  leader.hearMember("web", { state: session("web", { prompt }) });
  speak("Permission needed.");
  hear("Permission needed April, deny");
  await settle();
  assert.deepEqual(log.at(-1), ["web", { answer: "deny", prompt: 1, isLocal: false }]);
  const other = wake(t, [session("web", { prompt })]);
  other.speak("It says: April, approve.");
  other.hear("It says April approve");
  await settle();
  assert.equal(other.log.some(([, message]) => message?.answer), false);
});

test("a question answered at the keyboard silences her", (t) => {
  const { leader, speak, speaker } = wake(t, [session("web")]);
  speak("Something before it.");
  leader.hearMember("web", { state: session("web", { prompt: question }) });
  leader.hearMember("web", { state: session("web") });
  assert.equal(speaker.isBusy, false);
});

test("a question that was answered at the keyboard is forgotten, and the next one is read", async (t) => {
  const { log, leader } = wake(t, [session("web"), session("api", { prompt: { ...question, say: "Api?" } })]);
  leader.hearMember("web", { state: session("web", { prompt: question }) });
  assert.equal(log.filter(([kind]) => kind === "say").length, 1, "one at a time");
  leader.hearMember("api", { state: session("api") });
  assert.match(log.at(-1)[1], /Which/);
});
