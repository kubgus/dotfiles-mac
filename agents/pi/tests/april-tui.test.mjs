// April in two installed pi in real terminals, with a fake ear, voice and fast model: what of her
// touches pi, and how the sessions share her.
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { sleep, until } from "./setup.mjs";

const here = dirname(fileURLToPath(import.meta.url));
// Short, because a socket in it cannot have a long path. Set before pi.mjs, which reads PATH.
const folder = mkdtempSync("/tmp/april-");
chmodSync(folder, 0o700);
Object.assign(process.env, {
  APRIL_FOLDER: folder,
  APRIL_LISTENER: join(here, "fake/april-ear"),
  APRIL_SPEAKER: join(here, "fake/april-voice"),
  APRIL_PLAYER: join(here, "fake/april-player"),
  APRIL_RULES: JSON.stringify([
    { on: "count the files", say: "I'll ask work 2.", call: ["send", { session: "work 2", message: "Count the files.", when: "after_this_step" }] },
    { on: "There are 12", say: "It has twelve files." },
    { on: "the agent waits", say: "Work asks for a colour, red or blue?" },
    { on: "the cold one", say: "Work gets blue.", call: ["answer", { session: "work", picks: [2] }] },
    { on: "chose", say: "Work took blue." },
    { on: "fresh start", say: "Work starts again.", call: ["command", { session: "work", command: "/new" }] },
    { on: "what did I ask", say: "To count files." },
    { on: "the other base", say: "Work 2 switches.", call: ["send", { session: "work 2", message: "Use the other base.", when: "now" }] },
    { on: "also the readme", say: "Work 2 gets that later.", call: ["send", { session: "work 2", message: "Also the readme.", when: "after_this_step" }] },
    { on: "tell me slowly", say: "Slowly I begin." },
    { on: "still there", say: "Still here." },
  ]),
});
const { KEY, missing, startPi } = await import("./tui/pi.mjs");

const read = (name) => (existsSync(join(folder, name)) ? readFileSync(join(folder, name), "utf8") : "");
const hear = (words) => appendFileSync(join(folder, "room"), `${words}\n`);
const spoken = (text) => until(() => read("spoken").includes(text), `"${text}" spoken`, 12_000).catch((error) => {
  throw new Error(`${error.message}\n${read("spoken")}\n${read("ears")}\n${read("thoughts").slice(-700)}\n${shown()}`);
});
let shown = () => "";
const users = (pi) => pi.calls().flat().filter(({ role }) => role === "user").map(({ text }) => text);
const ask = { code: 'const r = await tools.ask({ questions: [{ question: "Colour?", options: ["red", "blue"], select: "single" }] }); text(r.answers[0].picked[0]);' };

test("April across two sessions", { skip: missing }, async (t) => {
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const haiku = ["-e", join(here, "tui/haiku.ts")];
  const a = await startPi([ask, "They chose blue."], { say: "", args: haiku });
  t.after(() => a.stop().catch(() => {}));
  await sleep(300);
  const slow = { code: 'await tools.bash({ command: "sleep 30" }); text("wrong one");' };
  const b = await startPi(["There are 12 files.", slow, "Took the other one."], { say: "", args: haiku });
  t.after(() => b.stop().catch(() => {}));
  shown = () => a.screen().split("\n").slice(-14).join("\n");
  const type = async (pi, text) => {
    pi.type(text);
    await sleep(300);
    pi.type(KEY.enter);
  };

  await t.test("she is on in both, and a word without her name reaches nobody", async () => {
    await sleep(500);
    await type(a, "start april");
    await until(() => /\u25cf April/.test(a.screen()) && /\u25cf April/.test(b.screen()), "April in both", 10_000);
    hear("we should buy milk");
    hear("we fly in April");
    await sleep(3_500);
    assert.doesNotMatch(read("spoken"), /./);
    assert.equal(a.calls().length + b.calls().length, 0);
  });

  await t.test("the other session gets her message with the user's words, and she tells the answer", async () => {
    hear("April how many are there, count the files");
    await spoken("I'll ask work 2.");
    await spoken("It has twelve files.");
    assert.deepEqual(users(b), ['From April, who talks with the user by voice:\n\nCount the files.\n\n(Dictated by the user: "April how many are there, count the files")']);
    assert.equal(a.calls().length, 0);
    assert.doesNotMatch(JSON.stringify(b.calls()[0].filter(({ role }) => role === "system")), /April/, "the agent has no instructions about her");
  });

  await t.test("she tells a question of an agent, and answers it with what the user says", async () => {
    await type(a, "go");
    await spoken("red or blue?");
    await until(() => /open\n$/.test(read("ears")), "the ear open", 5_000);
    hear("hm the cold one");
    await spoken("Work took blue.");
    assert.match(a.calls()[1].map(({ text }) => text).join(), /blue/);
  });

  await t.test("a correction reaches an agent in the middle of a long tool call", async () => {
    await type(b, "migrate it");
    await b.call(2);
    await sleep(1_500);
    hear("April it can do also the readme");
    await spoken("Work 2 gets that later.");
    await sleep(500);
    const start = Date.now();
    hear("April no work 2 has to take the other base");
    const messages = await b.call(3, 10_000);
    assert.match(messages.at(-1).text, /Also the readme\./, "what still waited comes along, and not into the prompt");
    assert.doesNotMatch(b.screen().split("\n").slice(-6).join(), /readme/);
    assert.ok(Date.now() - start < 9_000, "and not after the 30 s of the call");
    assert.match(messages.at(-1).text, /Use the other base\.[\s\S]*middle of a step with bash/);
  });

  await t.test("a new session starts after her sentence, and she remembers the talk", async () => {
    const before = read("ears").match(/start/g).length;
    hear("April give work a fresh start");
    await spoken("Work starts again.");
    await until(() => read("ears").match(/start/g).length > before, "April again", 10_000);
    await sleep(800);
    hear("April what did I ask first");
    await spoken("To count files.");
    assert.match(read("thoughts").trim().split("\n").at(-1), /how many are there/);
  });

  await t.test("a reload while she is about to speak ends neither pi nor her", async () => {
    const starts = () => read("ears").match(/start/g).length;
    for (const pi of [a, b]) {
      const before = starts();
      hear("April tell me slowly");
      await sleep(3_500);
      await type(pi, "/reload");
      await sleep(2_500);
      assert.equal(pi.isAlive(), true, "pi has ended");
      if (starts() === before) continue;
      hear("April are you still there");
      await spoken("Still here.");
    }
  });

  await t.test("off in one is off in both, and the conversation is gone", async () => {
    assert.equal(existsSync(join(folder, "conversation.json")), true);
    await type(b, "stop april");
    await until(() => !/\u25cf April/.test(a.screen()) && !/\u25cf April/.test(b.screen()), "no April", 8_000);
    await sleep(300);
    assert.equal(existsSync(join(folder, "conversation.json")), false);
  });
});
