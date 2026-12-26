// Messages of other agents, in a real session of pi with a model that answers from a script.
import assert from "node:assert/strict";
import { test } from "node:test";

import { home, load, sleep, until } from "./setup.mjs";

const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { fauxAssistantMessage, fauxProvider, fauxToolCall } = await import("@earendil-works/pi-ai/providers/faux");
const { createMessenger } = await load("peers/lib/messenger.ts");

/** Each answer waits until the test lets it go. */
async function startSession(answers) {
  const faux = fauxProvider();
  const gates = [];
  faux.setResponses(
    answers.map((answer) => (_context, options) =>
      new Promise((resolve) => {
        gates.push(() => resolve(answer));
        options?.signal?.addEventListener("abort", () => resolve(fauxAssistantMessage("", { stopReason: "aborted" })));
      }),
    ),
  );
  const modelRuntime = await ModelRuntime.create();
  modelRuntime.registerNativeProvider(faux.provider);
  let send;
  const settingsManager = SettingsManager.inMemory();
  const resourceLoader = new DefaultResourceLoader({
    cwd: home,
    agentDir: home,
    settingsManager,
    extensionFactories: [(pi) => { send = createMessenger(pi); }],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: home, agentDir: home, modelRuntime, model: faux.getModel(), resourceLoader, settingsManager,
    sessionManager: SessionManager.inMemory(),
  });
  await session.bindExtensions({});
  const report = (content) => send({ customType: "report", content, display: true }, { triggerTurn: true, deliverAs: "steer" });
  const seen = () => session.messages.filter((m) => m.role === "custom").map((m) => m.content);
  return { session, faux, gates, report, seen };
}

test("a report survives Esc, and starts nothing after it", async () => {
  const { session, faux, gates, report, seen } = await startSession([fauxAssistantMessage("one"), fauxAssistantMessage("two")]);
  const running = session.prompt("go");
  await until(() => gates.length === 1, "the first request");
  report("before Esc");
  // What Esc does in pi.
  session.clearQueue();
  const aborting = session.abort();
  report("after Esc");
  await aborting;
  await running;
  await sleep(50);
  assert.deepEqual(seen(), ["before Esc", "after Esc"]);
  assert.equal(faux.state.callCount, 1);
  const next = session.prompt("and now?");
  await until(() => gates.length === 2, "the next request");
  gates[1]();
  await next;
  assert.deepEqual(seen(), ["before Esc", "after Esc"]);
  session.dispose();
});

test("a report reaches a busy model between two turns, once", async () => {
  const call = fauxAssistantMessage(fauxToolCall("ls", {}), { stopReason: "toolUse" });
  const { session, faux, gates, report, seen } = await startSession([call, fauxAssistantMessage("two"), fauxAssistantMessage("three")]);
  const running = session.prompt("go");
  await until(() => gates.length === 1, "the first request");
  report("one");
  report("two");
  session.clearQueue();
  gates[0]();
  await until(() => gates.length === 2, "the second request");
  assert.deepEqual(seen(), ["one", "two"]);
  // It comes during the last turn, so the run goes on for it.
  report("three");
  gates[1]();
  await until(() => gates.length === 3, "a turn for the last one");
  assert.deepEqual(seen(), ["one", "two", "three"]);
  gates[2]();
  await running;
  await sleep(50);
  assert.equal(faux.state.callCount, 3);
  session.dispose();
});

test("a report wakes an idle session", async () => {
  const { session, gates, report, seen } = await startSession([fauxAssistantMessage("one")]);
  report("hello");
  await until(() => gates.length === 1, "the request");
  gates[0]();
  await session.waitForIdle();
  assert.deepEqual(seen(), ["hello"]);
  session.dispose();
});
