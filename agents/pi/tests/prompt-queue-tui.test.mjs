// The prompt queue in the installed pi, in a real terminal: it stands in front of methods that pi
// promises to nobody, so a new version of pi has to pass this.
import assert from "node:assert/strict";
import { test } from "node:test";

import { sleep, until } from "./setup.mjs";
import { KEY, missing, runOnce, startPi } from "./tui/pi.mjs";

const options = { skip: missing, concurrency: 4 };
const CLOCK_MS = 3000;
// The form of ask wants the escape twice.
const CANCEL = [KEY.escape, KEY.escape];
const ask = (question, extra = "") => `tools.ask({ questions: [{ question: "${question}", options: ["red", "blue"], select: "single" }] })${extra}`;
const ADOPT = "await tools.subagent_adopt({ session: 'other', name: 'Ben', role: 'Tester', goal: 'tests', message: 'hello' })";

test("the prompt queue in a real terminal", options, async (t) => {
  /** Each one has a pi of its own. */
  const inPi = (name, answers, settings, act) =>
    t.test(name, async () => {
      const pi = await startPi(answers, settings);
      try {
        await act(pi);
      } finally {
        await pi.stop();
      }
    });

  await Promise.all([
    inPi(
      "a question without an answer stays, keeps what is typed, and its answer comes as a message",
      [{ code: `const { answers } = await ${ask("Colour?")}; text(answers[0].picked[0]); await tools.plain({ text: "used it" });` }, "I wait", "thanks"],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.see("Colour?");
        await pi.see("goes on without an answer in");
        await pi.press(KEY.down, KEY.down, "gre");
        // Those were input, so the clock starts again.
        await sleep(CLOCK_MS / 2);
        assert.equal(pi.calls().length, 1);
        const [result] = await pi.call(2);
        assert.equal(result.isError, true);
        assert.match(result.text, /NO ANSWER YET. This is not a no/);
        await pi.see("The agent went on without this answer");
        assert.match(pi.screen(), /gre/);
        pi.type("en");
        await sleep(100);
        pi.type(KEY.enter);
        const [late] = await pi.call(3);
        assert.match(late.text, /answered what you asked earlier:\nQ: Colour\?\nOwn answer: green\n/);
        assert.deepEqual(pi.ran(), [], "the script did not go on");
      },
    ),

    inPi(
      "escaped or unanswered, no script goes on with data, and none can hide it",
      [
        { code: `const r = await ${ask("One?")}; await tools.plain({ text: JSON.stringify(r) });` },
        { code: `const r = await Promise.all([${ask("Two?")}, tools.plain({ text: "other" })]); await tools.plain({ text: JSON.stringify(r) });` },
        { code: `const r = await Promise.allSettled([${ask("Three?")}]); text(r[0].status + (r[0].value ?? ""));` },
        { code: `try { await ${ask("Four?")}; await tools.plain({ text: "went on" }); } catch {} text("fine");` },
        { code: `const r = await ${ask("Five?")}; await tools.plain({ text: JSON.stringify(r) });` },
        { code: `const r = await Promise.all([${ask("Six?")}, ${ask("Seven?")}]); await tools.plain({ text: JSON.stringify(r) });` },
        { code: `const r = await Promise.allSettled([${ask("Eight?")}]); text(r[0].status + (r[0].value ?? ""));` },
        { code: `try { await ${ask("Nine?")}; await tools.plain({ text: "went on" }); } catch {} text("fine");` },
        "I wait",
        "thanks",
      ],
      { clockMs: CLOCK_MS },
      async (pi) => {
        for (const [i, question] of ["One?", "Two?", "Three?", "Four?"].entries()) {
          await pi.see(question);
          await pi.press(...CANCEL);
          const [result] = await pi.call(i + 2);
          assert.match(result.text, /chose not to answer:\nQ: /, question);
          assert.equal(result.isError, i < 2, question);
        }
        for (const i of [0, 1, 2, 3]) {
          const [result] = await pi.call(i + 6);
          assert.match(result.text, /not answered/, `script ${i + 5}`);
          assert.equal(result.isError, i < 2);
        }
        assert.match(pi.calls()[3][0].text, /rejected[^]*\[note from pi\]/);
        assert.match(pi.calls()[8][0].text, /fine[^]*\[note from pi\] In this script, the user has not answered yet:\nQ: Nine\?/);
        assert.deepEqual(pi.ran().map(({ text }) => text), ["other"]);
        // The user was away for all of them after the first, and answers them now.
        await pi.see("The agent went on without this answer · 4 more behind this one");
        for (const question of ["Five?", "Six?", "Seven?", "Eight?"]) {
          await pi.see(question);
          await pi.press(KEY.enter);
        }
        await pi.see("Nine?");
        await pi.press(...CANCEL);
        const [late, ...more] = await pi.call(10);
        assert.equal(more.length, 0);
        assert.equal(late.text.match(/A: red/g).length, 4);
        assert.match(late.text, /Q: Nine\?\nA: \(the user chose not to answer: do not decide it yourself\)/);
      },
    ),

    inPi(
      "an escape too many closes nothing else, and does not stop the agent",
      [{ code: `await ${ask("Colour?")}` }, { code: "await tools.slow({ text: '' }); text('still here')" }, "done"],
      {},
      async (pi) => {
        await pi.see("Colour?");
        await pi.press(...CANCEL, KEY.escape);
        const [result] = await pi.call(3);
        assert.match(result.text, /still here/);
      },
    ),

    inPi(
      "dialogs of other extensions: no data for an escape, and a late yes runs nothing",
      [
        { code: "const r = await tools.stock_select({ text: 'Select?' }); await tools.plain({ text: 'went on ' + r });" },
        { code: "text(await tools.stock_confirm({ text: 'Confirm?' }));" },
        { code: "text(await tools.stock_confirm({ text: 'Confirm?' }));" },
        "I wait",
        { code: "text(await tools.stock_confirm({ text: 'Confirm?' }));" },
        "done",
      ],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.see("Select?");
        await pi.press(KEY.escape);
        assert.match((await pi.call(2))[0].text, /chose not to answer:\nQ: Select\?/);
        await pi.see("Confirm?");
        await pi.press(KEY.escape);
        assert.match((await pi.call(3))[0].text, /got false/);
        assert.match((await pi.call(4))[0].text, /NOT ALLOWED YET[^]*stock_confirm: Confirm\?/);
        await pi.see("The agent went on without this answer");
        await pi.press(KEY.enter);
        assert.match((await pi.call(5))[0].text, /has NOT run[^]*will be asked again/);
        await pi.see("Confirm?");
        await pi.press(KEY.enter);
        assert.match((await pi.call(6))[0].text, /got true/);
        assert.deepEqual(pi.ran().map(({ name }) => name), ["stock_confirm", "stock_confirm"]);
      },
    ),

    inPi(
      "a late yes lets the same fetch through once",
      [
        { code: "await tools.web_fetch({ url: 'https://a.invalid/x' })" },
        "I wait",
        { code: "await tools.web_fetch({ url: 'https://a.invalid/x' })" },
        { code: "await tools.web_fetch({ url: 'https://a.invalid/x' })" },
        "done",
      ],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.see("Fetch a URL the model wrote?");
        assert.match(pi.screen(), /→ Yes\n/);
        assert.match((await pi.call(2))[0].text, /NOT ALLOWED YET[^]*web_fetch: https:\/\/a\.invalid\/x/);
        await pi.see('web_fetch: "Yes" allows exactly this once more');
        assert.match(pi.screen(), /→ No\n/);
        await pi.press(KEY.up, KEY.enter);
        assert.match((await pi.call(3))[0].text, /allows this, one time:\nweb_fetch: https:\/\/a\.invalid\/x/);
        const [fetched] = await pi.call(4);
        assert.doesNotMatch(fetched.text, /user|ALLOWED/, "it was let through, and there is no such host");
        await pi.see("Fetch a URL the model wrote?");
        await pi.press(KEY.escape);
        assert.match((await pi.call(5))[0].text, /said no to this request:\nweb_fetch/);
      },
    ),

    inPi(
      "a late yes for a host answers the fetch that waits behind it",
      [
        { code: "await Promise.allSettled([1, 2].map((n) => tools.web_fetch({ url: 'https://a.invalid/' + n })))" },
        "I wait",
        "done",
      ],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.see("Fetch a URL the model wrote?");
        await pi.call(2);
        await pi.see('web_fetch: "Yes" allows exactly this once more');
        await pi.press(KEY.up, KEY.up, KEY.enter);
        const late = (await pi.call(3))[0].text;
        assert.match(late, /web_fetch: https:\/\/a\.invalid\/1[^]*web_fetch: https:\/\/a\.invalid\/2/);
        assert.doesNotMatch(pi.screen(), /→/, "no question is left");
      },
    ),

    inPi(
      "a browser start without an answer blocks the call, and a late yes opens it",
      [
        { code: "await tools.mcp__playwright__browser_navigate({ url: 'https://a.example/' }); await tools.plain({ text: 'went on' })" },
        "I wait",
        { code: "text(await tools.mcp__playwright__browser_navigate({ url: 'https://a.example/' }))" },
        { code: "text(await tools.mcp__playwright__browser_navigate({ url: 'https://a.example/' }))" },
        "done",
      ],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.see("Open a browser window?");
        assert.match((await pi.call(2))[0].text, /NOT ALLOWED YET/);
        await pi.see('"Yes" allows exactly this once more');
        await pi.press(KEY.up, KEY.enter);
        assert.match((await pi.call(4))[0].text, /opened https:\/\/a\.example\//);
        await pi.see("Open a browser window?");
        await pi.press(KEY.escape);
        const [refused] = await pi.call(5);
        assert.equal(refused.isError, true);
        assert.match(refused.text, /said no to this request/);
        assert.deepEqual(pi.ran().map(({ name }) => name), ["browser"]);
      },
    ),

    inPi(
      "a session is not pulled into the team without an answer, and a no is an error",
      [
        { code: `${ADOPT}; await tools.plain({ text: "went on" })` },
        "I wait",
        { code: `try { ${ADOPT}; await tools.plain({ text: "went on" }) } catch {}` },
        "done",
      ],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.see("Pull a session into the team as Ben?");
        assert.match((await pi.call(2))[0].text, /NOT ALLOWED YET[^]*subagent_adopt: session: other/);
        await pi.see('subagent_adopt: "Yes" allows exactly this once more');
        await pi.press(KEY.enter);
        assert.match((await pi.call(3))[0].text, /said no to this request:\nsubagent_adopt/);
        await pi.see("Pull a session into the team as Ben?");
        await pi.press(KEY.escape);
        assert.match((await pi.call(4))[0].text, /\[note from pi\][^]*said no to this request:\nsubagent_adopt/);
        assert.deepEqual(pi.ran(), []);
      },
    ),

    inPi(
      "messages that come while a question holds up the agent arrive after it, in order",
      [{ code: `await ${ask("One?")}` }, { code: `text((await ${ask("Two?")}).answers[0].picked[0])` }, { code: `await ${ask("Three?")}` }, "done", "done", "done"],
      { clockMs: 6000 },
      async (pi) => {
        const closings = [["One?", CANCEL], ["Two?", [KEY.enter]], ["Three?"]];
        for (const [i, [question, keys]] of closings.entries()) {
          await pi.see(question);
          for (const n of [1, 2, 3]) await pi.message(`news ${i}-${n}`);
          await sleep(300);
          assert.equal(pi.calls().length, i + 1, "the agent still waits");
          if (keys) await pi.press(...keys);
          const [, ...messages] = await pi.call(i + 2, 15_000);
          assert.deepEqual(messages.map(({ text }) => text.match(/news \d-\d/)[0]), [1, 2, 3].map((n) => `news ${i}-${n}`));
        }
      },
    ),

    inPi(
      "messages wake the agent while an old question stays open, and none is lost beside a late answer",
      [{ code: `await ${ask("Colour?")}` }, "I wait", "one", "two", "three", "four"],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.see("Colour?");
        await pi.press(KEY.down, KEY.down, "gre");
        await pi.call(2);
        await sleep(300);
        await pi.message("news 1");
        assert.match((await pi.call(3))[0].text, /news 1/);
        assert.match(pi.screen(), /Colour\?[^]*gre/);
        await sleep(300);
        pi.type(KEY.enter);
        await Promise.all([pi.message("news 2"), pi.message("news 3")]);
        await sleep(1500);
        const texts = pi.calls().slice(3).flat().map(({ text }) => text);
        for (const text of ["news 2", "news 3", "Own answer: gre"]) {
          assert.equal(texts.filter((got) => got.includes(text)).length, 1, `${text} in ${JSON.stringify(texts)}`);
        }
      },
    ),

    inPi(
      "a member and a command keep waiting, and the lead hears of the member",
      [
        { code: "await tools.subagent_create({ name: 'Ana', role: 'Tester', goal: 'tests', instructions: 'Try it', deliverable: 'then ASK', provider: 'claude', model: 'haiku', effort: 'low', access: 'write' })" },
        "created", "noted", "reported", "done",
      ],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.see("Ana, the Tester, asks");
        await pi.see("Ana still waits for this");
        const told = () => pi.calls().flat().filter(({ text }) => /Ana is waiting for the user's permission/.test(text));
        await until(() => told().length === 1, "the lead was told");
        await pi.press(KEY.up, KEY.enter);
        await until(() => pi.calls().flat().some(({ text }) => /answer: allow/.test(text)), "the member went on");
        assert.equal(told().length, 1);
        pi.type("/pick");
        await sleep(300);
        pi.type(KEY.enter);
        await pi.see("Pick for the command");
        await sleep(CLOCK_MS + 500);
        await pi.press(KEY.enter);
        await until(() => pi.ran().length === 1, "the command went on");
        assert.deepEqual(pi.ran(), [{ name: "pick", answer: "red" }]);
      },
    ),

    inPi(
      "the terminal of a member holds the prompts back, but not the agent",
      [
        { code: "await tools.subagent_create({ name: 'Ana', role: 'Tester', goal: 'tests', instructions: 'Try it', deliverable: 'SLOW', provider: 'claude', model: 'haiku', effort: 'low', access: 'write' })" },
        "created", "reported", { code: `await ${ask("Colour?")}` }, "I wait",
      ],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.call(3);
        await sleep(300);
        pi.type("/team Ana");
        await sleep(300);
        pi.type(KEY.enter);
        await sleep(1500);
        await pi.message("news");
        await pi.call(4);
        await sleep(CLOCK_MS + 500);
        assert.doesNotMatch(pi.screen(), /Colour\?/);
        assert.match((await pi.call(5))[0].text, /NO ANSWER YET/);
        // Ends the input of the member, and with it its UI.
        pi.type("\x04");
        await pi.see("Colour?");
        await pi.see("The agent went on without this answer");
      },
    ),

    inPi(
      "a reload forgets a late yes",
      [{ code: "await tools.web_fetch({ url: 'https://a.invalid/x' })" }, "I wait", "I heard", { code: "await tools.web_fetch({ url: 'https://a.invalid/x' })" }, "done"],
      { clockMs: CLOCK_MS },
      async (pi) => {
        await pi.see('"Yes" allows exactly this once more');
        await pi.press(KEY.up, KEY.enter);
        await pi.call(3);
        await sleep(300);
        for (const line of ["/reload", "again"]) {
          pi.type(line);
          await sleep(300);
          pi.type(KEY.enter);
          await sleep(1500);
        }
        await pi.see("Fetch a URL the model wrote?");
      },
    ),
  ]);
});

test("with no one to ask, the agent leaves the question in its result", { skip: missing }, () => {
  const [, [result]] = runOnce([{ code: `const r = await ${ask("Colour?")}; text(r)` }, "done"]);
  assert.equal(result.isError, true);
  assert.match(result.text, /Nobody can answer here. Do not decide this yourself. Write the question in your result/);
});
