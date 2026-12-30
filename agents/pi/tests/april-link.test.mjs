import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { test } from "node:test";

import { load, sleep, until } from "./setup.mjs";

const { Link } = await load("april/lib/link.ts");

function setUp(t) {
  // Short, because a socket cannot have a long path.
  const folder = mkdtempSync("/tmp/april-");
  const links = [];
  t.after(() => {
    links.forEach((link) => link.close());
    rmSync(folder, { recursive: true, force: true });
  });
  const open = (id) => {
    const log = [];
    const link = new Link(folder, id, {
      onJoin: (isLeader) => log.push(isLeader ? "leads" : "joins"),
      onOff: () => log.push("off"),
      onDown: (message) => log.push(["down", message]),
      onUp: (member, message) => log.push(["up", member, message]),
      onError: (message) => log.push(["error", message]),
    });
    links.push(link);
    return { link, log };
  };
  return { folder, open };
}

const leaders = (sessions) => sessions.filter(({ link }) => link.isLeader).length;
const areAllOn = (sessions) => sessions.every(({ link }) => link.isOn);

test("on in one session is on in all, also in one that opens later, and so is off", async (t) => {
  const { open } = setUp(t);
  const sessions = [open("a"), open("b")];
  await sleep(100);
  assert.equal(sessions[0].link.isOn, false, "off until somebody asks");
  await sessions[0].link.turnOn();
  sessions.push(open("c"));
  await until(() => areAllOn(sessions), "all on");
  assert.equal(leaders(sessions), 1);
  sessions[2].link.turnOff();
  await until(() => sessions.every(({ link }) => !link.isOn), "all off");
  await sleep(300);
  assert.equal(leaders(sessions), 0, "nobody takes over after an off");
});

test("messages go up to the leader and down to one member", async (t) => {
  const { open } = setUp(t);
  const [a, b] = [open("a"), open("b")];
  await a.link.turnOn();
  await until(() => b.link.isOn, "b on");
  a.link.up("from a");
  b.link.up("from b");
  await until(() => a.log.length >= 3, "both up");
  a.link.down("b", "to b");
  a.link.down("a", "to a");
  await until(() => b.log.length >= 2, "down");
  assert.deepEqual(a.log, ["leads", ["up", "a", "from a"], ["up", "b", "from b"], ["down", "to a"]]);
  assert.deepEqual(b.log, ["joins", ["down", "to b"]]);
});

test("when the leader closes, exactly one of the others takes over", async (t) => {
  const { open } = setUp(t);
  const sessions = ["a", "b", "c", "d", "e"].map(open);
  await sessions[0].link.turnOn();
  await until(() => areAllOn(sessions), "all on");
  sessions.shift().link.close();
  assert.equal(areAllOn(sessions), true, "for the user it stays on");
  await until(() => leaders(sessions) === 1, "a new leader");
  await sleep(300);
  assert.equal(leaders(sessions), 1);
  assert.equal(areAllOn(sessions), true);
});

test("a broken line ends nothing, and closing during a join leaves the leader alone", async (t) => {
  const { folder, open } = setUp(t);
  const path = join(folder, "april.sock");
  const [a] = [open("a")];
  await a.link.turnOn();
  const socket = connect(path);
  await new Promise((resolve) => socket.on("connect", resolve));
  socket.write('{"body":{"x":1}\n7\nnull\n');
  const late = open("late");
  void late.link.turnOn();
  late.link.close();
  await sleep(200);
  assert.equal(a.link.isLeader, true);
  assert.equal(existsSync(path), true);
  socket.destroy();
});

test("off counts also while the leader is going", async (t) => {
  const { open } = setUp(t);
  const sessions = [open("a"), open("b"), open("c")];
  await sessions[0].link.turnOn();
  await until(() => areAllOn(sessions), "all on");
  sessions[0].link.close();
  sessions[1].link.turnOff();
  await until(() => sessions.slice(1).every(({ link }) => !link.isOn), "off");
  await sleep(700);
  assert.equal(sessions.some(({ link }) => link.isOn), false);
});

test("turned on in all at once there is one leader, also over what a crash left", async (t) => {
  const { folder, open } = setUp(t);
  const crash = `require("node:net").createServer().listen(${JSON.stringify(join(folder, "april.sock"))}, () => process.kill(process.pid, "SIGKILL"))`;
  spawnSync(process.execPath, ["-e", crash]);
  const sessions = ["a", "b", "c", "d"].map(open);
  await sleep(100);
  assert.equal(sessions.some(({ link }) => link.isOn), false, "a dead socket is not on");
  await Promise.all(sessions.map(({ link }) => link.turnOn()));
  await until(() => areAllOn(sessions), "all on");
  assert.equal(leaders(sessions), 1);
});
