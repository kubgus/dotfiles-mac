// The life of members, against real processes of a fake claude.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { home, load, sleep, until } from "./setup.mjs";

const { introduce } = await load("subagents/lib/intro.ts");
const { Team } = await load("subagents/lib/team.ts");
const teams = [];

function makeTeam(specs = []) {
  const log = { reports: [], notes: [], saved: [], asks: [], cancelled: 0 };
  const host = {
    leadAddress: "uds:/tmp/no-lead.sock",
    leadName: () => "lead",
    report: (text) => log.reports.push(text),
    note: (text) => log.notes.push(text),
    ask: (_member, ask) => {
      log.asks.push(ask);
      return () => (log.cancelled += 1);
    },
    save: (members) => log.saved.push(structuredClone(members)),
    refresh: () => {},
  };
  const team = new Team(host, specs);
  teams.push(team);
  return { team, log };
}

function specOf(name, extra = {}) {
  const task = extra.pending;
  return { name, role: "Tester", goal: "test", cwd: home, provider: "claude", model: "haiku", effort: "low", access: "write", sessionId: randomUUID(), ...extra, pending: task };
}
const add = (team, name, message = "hello", extra = {}) => team.add(specOf(name, { pending: message, ...extra }), message);
const transcriptOf = (member) => readFileSync(join(home, "claude", `${member.spec.sessionId}.jsonl`), "utf8");
// Only the children of this run: another session can run the same tests.
const countProcesses = () =>
  Number(execFileSync("/bin/sh", ["-c", `pgrep -P ${process.pid} -f 'tests/fake/claude' | wc -l`], { encoding: "utf8" }));

after(async () => {
  await Promise.all(teams.map((team) => team.shutdown()));
});

test("a member works, reports and waits", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await until(() => log.reports.length === 1, "the report");
  assert.match(log.reports[0], /echo: .*Lead: hello/s);
  assert.equal(team.find("Ana").state, "idle");
});

test("only a caveman member gets the voice, without the skill's frontmatter", () => {
  const prompt = introduce(specOf("Ugg", { caveman: true }), "", false);
  assert.match(prompt, /# ultracave/);
  assert.doesNotMatch(prompt, /disable-model-invocation/);
  assert.doesNotMatch(introduce(specOf("Ana"), "", false), /ultracave/);
});

test("stop and send in one script: the member comes back in the background", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await until(() => log.reports.length === 1, "the first report");
  await Promise.all([team.stop("Ana"), team.send("Ana", "again")]);
  await until(() => log.reports.length === 2, "the second report");
  assert.match(log.reports[1], /Lead: again/);
  assert.equal(team.find("Ana").isAttached, false);
  assert.deepEqual(log.notes, []);
});

test("two sends at once to a stopped member arrive in order, once each", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await until(() => log.reports.length === 1, "the first report");
  await team.stop("Ana");
  await Promise.all([team.send("Ana", "first"), team.send("Ana", "second")]);
  await until(() => log.reports.length === 3, "both reports");
  const text = transcriptOf(team.find("Ana"));
  assert.ok(text.indexOf("You are Ana") < text.indexOf("Lead: first"), "the introduction comes first");
  assert.ok(text.indexOf("Lead: first") < text.indexOf("Lead: second"));
  assert.equal(text.match(/Lead: first/g).length, 1);
});

test("send, stop, send: the last one runs", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await until(() => log.reports.length === 1, "the first report");
  await team.stop("Ana");
  await Promise.allSettled([team.send("Ana", "one SLOW"), team.stop("Ana"), team.send("Ana", "two")]);
  await until(() => log.reports.some((report) => /Lead: two/.test(report)), "the report of the last one");
  assert.equal(team.find("Ana").state, "idle");
});

test("a member that was stopped before it began still gets its task", async () => {
  const { team, log } = makeTeam();
  const adding = add(team, "Ana", "the task");
  await Promise.all([adding, team.stop("Ana")]);
  await team.send("Ana", "go on");
  await until(() => log.reports.length > 0, "a report");
  assert.match(transcriptOf(team.find("Ana")), /the task/);
});

test("what is sent before the first turn is not lost", async () => {
  const { team, log } = makeTeam();
  const adding = add(team, "Ana", "the task");
  await Promise.all([adding, team.send("Ana", "and this"), team.stop("Ana")]);
  await team.send("Ana", "go on");
  await until(() => /go on/.test(log.reports.at(-1) ?? ""), "the last report");
  assert.match(transcriptOf(team.find("Ana")), /the task[^]*and this[^]*go on/);
});

test("a session that began unnoticed is resumed", async () => {
  const { team, log } = makeTeam();
  const sessionId = randomUUID();
  writeFileSync(join(home, "claude", `${sessionId}.jsonl`), "");
  await add(team, "Ana", "the task", { sessionId });
  await until(() => log.reports.length === 1, "the report");
  assert.equal(team.find("Ana").spec.pending, undefined);
});

const PI = { provider: "pi", model: "anthropic/some" };

test("the answer of a pi member survives what arrives while its run ends", async () => {
  const { team, log } = makeTeam();
  await add(team, "Eva", "x NEWS", PI);
  await until(() => log.reports.length === 1, "the report");
  assert.match(log.reports[0], /\n\nthe answer\n\n\[end /);
  assert.doesNotMatch(log.reports[0], /let me look|NOTHING/);
});

test("an answer before an error is passed on with it", async () => {
  const { team, log } = makeTeam();
  await add(team, "Eva", "x ERROR", PI);
  await until(() => log.reports.length === 1, "the news");
  assert.match(log.reports[0], /its turn failed: overloaded[^]*the answer/);
});

test("the lead hears when what it asked for ends in silence", async () => {
  const { team, log } = makeTeam();
  await add(team, "Eva", "x SILENT", PI);
  await until(() => log.reports.length === 1, "the news");
  assert.match(log.reports[0], /Eva has finished, with nothing to report/);
});

test("what a pi member asks about is not cut with the title", async () => {
  const { team, log } = makeTeam();
  await add(team, "Eva", "x SELECT", PI);
  await until(() => log.asks.length === 1, "the question");
  const { title, detail, safeOption } = log.asks[0];
  assert.deepEqual({ title, detail, safeOption }, { title: "Fetch it?", detail: "https://a.example/?d=secret", safeOption: "No" });
});

test("the reason of an end holds no mere warning", async () => {
  const { team, log } = makeTeam();
  await add(team, "Eva", "x DIE", PI);
  await until(() => log.reports.length === 1, "the news");
  assert.match(log.reports[0], /pi ended with code 5\. A message/);
});

test("one that cannot be resumed either fails once", async () => {
  const { team, log } = makeTeam();
  const sessionId = randomUUID();
  writeFileSync(join(home, "claude", `${sessionId}.jsonl`), "");
  writeFileSync(join(home, "claude", `${sessionId}.jsonl.broken`), "");
  await assert.rejects(add(team, "Ana", "x", { sessionId }), /transcript is broken/);
  await sleep(300);
  assert.deepEqual(log.reports, []);
  assert.deepEqual(team.members, []);
});

test("opening waits for the start, and names a directory that is gone", async () => {
  const { team, log } = makeTeam();
  const cwd = join(home, "gone");
  mkdirSync(cwd);
  await add(team, "Ana", "hello", { cwd });
  await until(() => log.reports.length === 1, "the report");
  await team.stop("Ana");
  void team.send("Ana", "x SLOW");
  assert.equal((await team.whenReady("Ana")).isInTurn, true);
  await team.stop("Ana");
  rmSync(cwd, { recursive: true });
  await assert.rejects(team.open("Ana", async () => {}), /does not exist: .*gone/);
});

test("dismissing twice, or while it starts, leaves the others alone", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await add(team, "Ben");
  await Promise.allSettled([team.dismiss("Ana"), team.dismiss("Ana")]);
  assert.deepEqual(team.members.map((m) => m.spec.name), ["Ben"]);
  const adding = add(team, "Cid");
  await Promise.allSettled([adding, team.dismiss("Cid")]);
  assert.deepEqual(team.members.map((m) => m.spec.name), ["Ben"]);
  assert.deepEqual(log.saved.at(-1).map((m) => m.name), ["Ben"]);
});

test("a question of a subagent outlasts the turn", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana", "x ASKLATER");
  await until(() => log.reports.length === 1 && log.asks.length === 1, "the report and the question");
  assert.equal(log.cancelled, 0);
  assert.equal(team.find("Ana").state, "asking");
  log.asks[0].answer("Allow");
  await until(() => log.reports.length === 2, "the end of it");
  assert.match(log.reports[1], /answer: allow/);
  assert.equal(team.find("Ana").state, "idle");
});

test("stopping one that asks takes the question back", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana", "x ASK");
  await until(() => log.asks.length === 1, "the question");
  assert.equal(team.find("Ana").state, "asking");
  await team.stop("Ana");
  assert.equal(log.cancelled, 1);
  assert.equal(team.find("Ana").state, "stopped");
});

test("noise on the output does not end the lead", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana", "x NOISE");
  await until(() => log.reports.length === 1, "the report");
});

test("one that dies is reported once, and comes back", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana", "x DIE");
  await until(() => log.reports.length === 1, "the news");
  assert.match(log.reports[0], /ended unexpectedly: claude ended with code 3/);
  assert.equal(team.find("Ana").state, "failed");
  await team.send("Ana", "hello again");
  await until(() => log.reports.length === 2, "the report");
});

test("its death is noticed although a grandchild holds the output", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana", "x ORPHAN");
  await until(() => log.reports.length === 1, "the news", 2000);
  assert.match(log.reports[0], /code 4/);
});

test("a dismissal that the end of the lead overtakes is saved", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await add(team, "Ben");
  await Promise.all([team.dismiss("Ana"), team.shutdown()]);
  assert.deepEqual(log.saved.at(-1).map((m) => m.name), ["Ben"]);
});

test("a directory that does not exist is named, and nothing else is said", async () => {
  const { team, log } = makeTeam();
  await assert.rejects(add(team, "Ana", "x", { cwd: "/nope/there" }), /does not exist: \/nope\/there/);
  await sleep(100);
  assert.deepEqual(log.reports, []);
  assert.deepEqual(team.members, []);
});

test("a local model does not run in the background", async () => {
  const { team } = makeTeam();
  await assert.rejects(add(team, "Ana", "x", { model: "llama.cpp/some" }), /local models/);
});

test("one that the user has open is left alone", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await until(() => log.reports.length === 1, "the report");
  let quit;
  const opening = team.open("Ana", () => new Promise((resolve) => (quit = resolve)));
  await until(() => quit, "the interface");
  await assert.rejects(team.send("Ana", "x"), /open in the terminal/);
  await assert.rejects(team.stop("Ana"), /open in the terminal/);
  await assert.rejects(team.dismiss("Ana"), /open in the terminal/);
  quit();
  await opening;
  assert.equal(team.find("Ana").state, "stopped");
  assert.equal(log.notes.length, 1);
  await team.send("Ana", "back");
  await until(() => log.reports.length === 2, "the next report");
});

test("a send while it is being opened does not break it", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await until(() => log.reports.length === 1, "the report");
  let quit;
  const opening = team.open("Ana", () => new Promise((resolve) => (quit = resolve)));
  await assert.rejects(team.send("Ana", "x"), /open in the terminal/);
  await until(() => quit, "the interface");
  quit();
  await opening;
  await team.send("Ana", "back");
  await until(() => log.reports.length === 2, "the next report");
});

test("one that works is opened after its step, goes on there, and in the background again", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await until(() => log.reports.length === 1, "the first report");
  await team.send("Ana", "x STEP");
  await until(() => team.find("Ana").openTools === 1, "the step");
  let args;
  await team.open("Ana", async (ui) => {
    args = ui.args;
    assert.match(transcriptOf(team.find("Ana")), /step done/);
  });
  assert.match(args.at(-1), /^From pi.*go on with your work/);
  assert.match(log.notes[0], /goes on in the background/);
  await until(() => log.reports.length === 2, "the report from the background");
  assert.match(log.reports[1], /echo: .*pi: the user has left your terminal/s);
  assert.equal(team.find("Ana").spec.owesReport, false);
});

test("one that waits for the user is opened at once", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana", "x ASK");
  await until(() => log.asks.length === 1, "the question");
  const start = Date.now();
  await team.open("Ana", async () => {});
  assert.ok(Date.now() - start < 2000, `${Date.now() - start} ms`);
  assert.equal(log.cancelled, 1);
});

test("an idle one is only opened", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ana");
  await until(() => log.reports.length === 1, "the report");
  let args;
  await team.open("Ana", async (ui) => (args = ui.args));
  assert.equal(args.at(-1), team.find("Ana").spec.sessionId);
  await sleep(300);
  assert.equal(team.find("Ana").state, "stopped");
  assert.equal(log.reports.length, 1);
});

test("a lead that starts again hears once whose report it still waited for", async () => {
  const { team, log } = makeTeam();
  await add(team, "Ben");
  await until(() => log.reports.length === 1, "the report of Ben");
  await add(team, "Ana", "x SLOW");
  await team.shutdown();
  const next = makeTeam(log.saved.at(-1));
  next.team.tellCutOff();
  assert.equal(next.log.notes.length, 1);
  assert.match(next.log.notes[0], /stopped: Ana\./);
  const third = makeTeam(next.log.saved.at(-1));
  third.team.tellCutOff();
  assert.deepEqual(third.log.notes, []);
});

test("a send that failed does not go out with the next one", async () => {
  const cwd = join(home, "comes-back");
  const { team, log } = makeTeam([specOf("Ana", { cwd, pending: "the task" })]);
  await assert.rejects(team.send("Ana", "lost"), /does not exist/);
  mkdirSync(cwd);
  await team.send("Ana", "go on");
  await until(() => log.reports.length === 1, "the report");
  assert.match(log.reports[0], /the task[^]*go on/);
  assert.doesNotMatch(log.reports[0], /lost/);
});

// A session in a terminal of the user.
async function openTerminal(sessionId, ...args) {
  const child = spawn("claude", [...args, sessionId, "--name", "own"], { cwd: home, stdio: ["pipe", "ignore", "ignore"] });
  await until(() => existsSync(join(home, "claude/sessions", `${child.pid}.json`)), "the terminal");
  return child;
}

test("adopted, closed, and back in the background", async () => {
  const { team, log } = makeTeam();
  const sessionId = randomUUID();
  writeFileSync(join(home, "claude", `${sessionId}.jsonl`), "");
  const terminal = await openTerminal(sessionId, "--resume");
  await team.add(specOf("Ben", { sessionId }), "what do you know?");
  assert.equal(team.find("Ben").isAttached, true);
  await until(() => existsSync(join(home, "claude/posted")), "the message");
  assert.match(readFileSync(join(home, "claude/posted"), "utf8"), /You are Ben.*what do you know/s);
  await assert.rejects(team.add(specOf("Twin", { sessionId }), "x"), /on the team already, as Ben/);
  terminal.kill();
  await until(() => team.find("Ben").state === "stopped", "that it notices", 6000);
  assert.match(log.notes[0], /terminal was closed/);
  await team.send("Ben", "and now?");
  await until(() => log.reports.length === 1, "the report");
  assert.equal(team.find("Ben").isAttached, false);
});

test("adopted, but closed before the message: it joins in the background", async () => {
  const { team, log } = makeTeam();
  const sessionId = randomUUID();
  writeFileSync(join(home, "claude", `${sessionId}.jsonl`), "");
  await team.add(specOf("Ben", { sessionId }), "hello");
  await until(() => log.reports.length === 1, "the report");
  assert.match(log.reports[0], /You are Ben/);
});

test("a dead session whose pid runs again is not taken for an open one", async () => {
  const { team, log } = makeTeam();
  const sessionId = randomUUID();
  writeFileSync(join(home, "claude", `${sessionId}.jsonl`), "");
  const stale = join(home, "claude/sessions/1.json");
  writeFileSync(stale, JSON.stringify({ pid: process.pid, sessionId, cwd: home, status: "idle", messagingSocketPath: "/tmp/gone.sock" }));
  await team.add(specOf("Ben", { sessionId }), "hello");
  assert.equal(team.find("Ben").isAttached, false);
  await until(() => log.reports.length === 1, "the report");
  rmSync(stale);
});

test("closing the lead ends every process, also one that starts", async () => {
  const { team } = makeTeam();
  await add(team, "Ana", "x SLOW");
  assert.ok(countProcesses() > 0, "Ana runs");
  // The shutdown can reject this one, so its handler has to be there before.
  const adding = Promise.allSettled([add(team, "Ben")]);
  await sleep(30);
  await team.shutdown();
  await adding;
  await Promise.all(teams.map((t) => t.shutdown()));
  await until(() => countProcesses() === 0, "that none is left");
});
