import assert from "node:assert/strict";
import { test } from "node:test";

import { load } from "./setup.mjs";

const { initTheme } = await import("@earendil-works/pi-coding-agent");
initTheme("dark");
const theme = { fg: (_color, text) => text, bold: (text) => text };

const { matchOptions } = await load("voice/lib/words.ts");
const { parseCommand, stripWakeWord, SayLines, summarize } = await load("voice/lib/phrases.ts");
const { toSpoken } = await load("voice/lib/spoken.ts");
const { findPrompt, offerPrompt } = await load("shared/open-prompts.ts");
const { askInDialog } = await load("shared/question-dialog.ts");
const { QuestionForm } = await load("ask/lib/form.ts");
const { Conversation } = await load("voice/lib/conversation.ts");

test("an option is picked by its number, its name or its start", () => {
  const options = ["Delete the file", "Keep it", "Rename it"];
  assert.deepEqual(matchOptions("Two.", options), [1]);
  assert.deepEqual(matchOptions("the second one", options), [1]);
  assert.deepEqual(matchOptions("options one and three", options), [0, 2]);
  assert.deepEqual(matchOptions("keep it", options), [1]);
  assert.deepEqual(matchOptions("delete", options), [0]);
  assert.deepEqual(matchOptions("I have two cats", options), []);
  assert.deepEqual(matchOptions("four", options), []);
});

test("what stands alone is a command, the same word in a sentence is not", () => {
  const commands = ["team", "skill:snapshot-mac"];
  assert.equal(parseCommand("Stop.", commands).kind, "abort");
  assert.equal(parseCommand("stop the server", commands).kind, "send");
  assert.deepEqual(parseCommand("Po anglicky", commands), { kind: "language", language: "en" });
  assert.deepEqual(parseCommand("Slash snapshot mac now", commands), { kind: "send", text: "/skill:snapshot-mac now", delivery: "command" });
  assert.equal(parseCommand("slash nothing", commands).delivery, "steer");
});

test("the wake word and what sounds like it", () => {
  assert.equal(stripWakeWord("Pi, show the diff"), "show the diff");
  assert.equal(stripWakeWord("Hey buy show the diff"), "show the diff");
  assert.equal(stripWakeWord("buy some milk"), undefined);
  assert.equal(stripWakeWord("pick a file"), undefined);
});

test("only the Say lines of a streamed reply are spoken", () => {
  const lines = new SayLines();
  assert.deepEqual(lines.take("Say: Do"), []);
  assert.deepEqual(lines.take("ne.\nDetails\nSay: Bye"), ["Done."]);
  assert.deepEqual(lines.end(), ["Bye"]);
  const fence = "```";
  const reply = ["# Result", fence, "ls", fence, "All 3.5 tests pass. See [it](https://x.y). More."].join("\n");
  assert.equal(summarize(reply), "Result All 3.5 tests pass. See it.");
});

function askPermission(detail) {
  const chosen = [];
  const prompt = toSpoken({ kind: "permission", title: "Fetch?", detail, approve: () => chosen.push("yes"), deny: () => chosen.push("no") });
  return { prompt, chosen, word: /allow (\w+)"/.exec(prompt.say())?.[1] };
}

test("a permission needs its own word, said alone", () => {
  const { prompt, chosen, word } = askPermission("https://example.com");
  for (const said of ["yes", "allow", "please allow " + word, "allow it"]) prompt.hear(said);
  assert.deepEqual(chosen, []);
  prompt.hear("Allow " + word + ".");
  assert.deepEqual(chosen, ["yes"]);
});

test("a request that was not read out cannot be allowed by voice", () => {
  const { prompt, chosen, word } = askPermission("x".repeat(500));
  assert.equal(word, undefined);
  for (const said of ["allow river", "allow maple", "yes"]) prompt.hear(said);
  assert.deepEqual(chosen, []);
  prompt.hear("deny");
  assert.deepEqual(chosen, ["no"]);
});

test("a dialog offers only a yes that is no broader than the request", async () => {
  const offerOf = async (question) => {
    let offer;
    let pick;
    const custom = (factory) =>
      new Promise((resolve) => {
        factory({ terminal: { rows: 40 }, requestRender() {} }, theme, { matches: () => false }, resolve);
        offer = findPrompt();
        pick = offer.approve ?? offer.deny;
      });
    const choice = askInDialog({ mode: "tui", ui: { custom } }, { title: "T", detail: "d", safeOption: "No", ...question });
    pick();
    const { option } = await choice;
    assert.equal(findPrompt(), undefined, "withdrawn");
    return [Boolean(offer.approve), option];
  };
  assert.deepEqual(await offerOf({ options: ["Yes", "No"] }), [true, "Yes"]);
  assert.deepEqual(await offerOf({ options: ["All", "Yes", "No"], preselected: "Yes" }), [true, "Yes"]);
  assert.deepEqual(await offerOf({ options: ["Yes", "No", "Why"], reasonOption: "Why" }), [true, "Yes"]);
  assert.deepEqual(await offerOf({ options: ["All of the site", "Yes", "No"] }), [false, "No"]);
});

function askForm(questions) {
  const result = {};
  const form = new QuestionForm(questions, theme, (answers) => (result.answers = answers));
  const spoken = toSpoken({ kind: "question", read: () => form.read(), answer: (...given) => form.answer(...given), cancel: () => form.dismiss?.() });
  return { spoken, result };
}

test("the questions of the ask form are answered by voice", () => {
  const { spoken, result } = askForm([
    { question: "Which?", options: ["Red", "Blue"], select: "single" },
    { question: "Any of these?", options: ["a", "b", "c"], select: "multi" },
    { question: "Or else?", options: ["a", "b"], select: "multi" },
    { question: "Up to you?", options: ["a", "b"], select: "single" },
    { question: "Why?", select: "single" },
  ]);
  assert.match(spoken.say(), /Which\? 1: Red\. 2: Blue\./);
  assert.match(spoken.hear("mumble"), /did not catch/);
  assert.match(spoken.hear("blue"), /Any of these/);
  assert.match(spoken.hear("one and three"), /Or else/);
  assert.match(spoken.hear("Note, something new"), /Up to you/);
  assert.match(spoken.hear("you decide"), /Why/);
  assert.equal(spoken.hear("Because it is."), "Got it.");
  assert.deepEqual(result.answers, [
    { picked: ["Blue"] },
    { picked: ["a", "c"] },
    { picked: [], custom: "something new" },
    { picked: [], skipped: true },
    { picked: [], custom: "Because it is." },
  ]);
});

test("words can steer, wait for the end, or replace the run", () => {
  const deliver = (text) => {
    const { text: sent, delivery } = parseCommand(text, []);
    return [sent, delivery];
  };
  assert.deepEqual(deliver("Use Postgres"), ["Use Postgres", "steer"]);
  assert.deepEqual(deliver("Stop. Use Postgres instead."), ["Use Postgres instead.", "replace"]);
  assert.deepEqual(deliver("Stop the server"), ["Stop the server", "steer"]);
  assert.deepEqual(deliver("When you're done, run the tests"), ["run the tests", "followUp"]);
});

function converse() {
  const log = [];
  const speaker = { isBusy: false, warmUp() {}, say: (text) => log.push(["say", text]), stop: () => log.push(["hush"]), dispose() {} };
  let events;
  let speech;
  const parts = {
    listen: (_locale, _words, given) => {
      events = given;
      return { send: (command) => log.push([command]), close: () => log.push(["close"]) };
    },
    speak: (given) => ((speech = given), speaker),
  };
  const host = {
    send: (text) => log.push(["send", text]),
    noteInput() {},
    abort: () => log.push(["abort"]),
    compact() {},
    listCommands: () => [],
    listWords: () => [],
    showStatus() {},
    warn() {},
  };
  return { log, conversation: new Conversation(host, parts), hear: (text) => events.onUtterance(text), partial: (text) => events.onPartial(text), speaker, speech };
}

test("hands-free takes only what is meant for pi", () => {
  const { log, conversation, hear } = converse();
  conversation.start("hands-free");
  hear("we should buy milk");
  hear("Hey pi, show the diff");
  assert.deepEqual(log, [["send", "show the diff"]]);
});

test("the talk key listens for one utterance, and nothing is spoken over it", () => {
  const { log, conversation, hear } = converse();
  conversation.talk();
  conversation.say("Working.");
  assert.deepEqual(log, []);
  hear("show the diff");
  assert.deepEqual(log, [["close"], ["send", "show the diff"]], "what was held is stale by then");
});

function offerQuestion(heard) {
  const read = () => ({ title: "Which?", options: ["a", "b"], isMulti: false });
  return offerPrompt({ kind: "question", read, answer: (picked) => (heard.push(...picked), true), cancel() {} });
}

test("an open dialog gets the words instead of the model", () => {
  const { log, conversation, hear } = converse();
  conversation.start("hands-free");
  const heard = [];
  const withdraw = offerQuestion(heard);
  hear("two");
  assert.deepEqual(heard, [], "long after pi spoke, the room does not answer");
  hear("Pi, two");
  withdraw();
  assert.deepEqual(heard, [1]);
  assert.deepEqual(log, [["say", "Got it."]]);
});

test("a dialog that opens while the user speaks is not answered by those words", () => {
  const { log, conversation, hear } = converse();
  conversation.talk();
  const heard = [];
  const withdraw = offerQuestion(heard);
  hear("two");
  withdraw();
  assert.deepEqual(heard, []);
  assert.deepEqual(log.slice(0, 2), [["close"], ["send", "two"]]);
  assert.match(log[2][1], /Which/, "and then it is read out");
});

test("hey pi stops pi while it speaks, and its own voice does not", () => {
  const { log, conversation, hear, partial, speaker, speech } = converse();
  conversation.start("hands-free");
  speaker.isBusy = true;
  speech.onBusy();
  partial("the tests passed but");
  hear("the tests passed but one file");
  assert.deepEqual(log, [], "still open, and nothing taken from the echo");
  partial("still has changes hey pi");
  assert.deepEqual(log, [["hush"]]);
  speaker.isBusy = false;
  speech.onIdle();
  conversation.say("held while the user speaks");
  hear("still has changes. Hey pi, stop. Use Postgres.");
  assert.deepEqual(log.slice(1), [["send", "Use Postgres."]], "not muted in between");
});

test("what pi reads out of a dialog cannot answer it", () => {
  const { log, conversation, hear, speaker, speech } = converse();
  conversation.start("hands-free");
  const heard = [];
  const withdraw = offerQuestion(heard);
  speaker.isBusy = true;
  speech.onBusy();
  hear("hey pi two");
  withdraw();
  assert.deepEqual(heard, []);
  assert.deepEqual(log, [["mute"]]);
});
