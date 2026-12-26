import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { home, load } from "./setup.mjs";

const { createWorktree, removeWorktree } = await load("subagents/lib/worktree.ts");
let count = 0;

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function makeRepo() {
  const repo = join(home, `repo${(count += 1)}`);
  mkdirSync(join(repo, "sub"), { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "sub/a.txt"), "a");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  return repo;
}

function commitIn(path) {
  writeFileSync(join(path, "new.txt"), "work");
  git(path, "add", ".");
  git(path, "commit", "-qm", "work");
}

test("made for a subdirectory, and removed when clean", async () => {
  const repo = makeRepo();
  writeFileSync(join(repo, "dirty.txt"), "x");
  const { worktree, cwd, uncommitted } = await createWorktree(join(repo, "sub"), "Ana");
  assert.equal(cwd, join(worktree.path, "sub"));
  assert.equal(uncommitted, 1);
  assert.deepEqual(await removeWorktree(worktree), { ignored: [] });
  assert.ok(!existsSync(worktree.path));
  assert.equal(git(repo, "branch", "--list", "team/*"), "");
});

test("several at once are all made", async () => {
  const repo = makeRepo();
  const made = await Promise.all(Array.from({ length: 6 }, (_, i) => createWorktree(repo, `Ana${i}`)));
  assert.equal(new Set(made.map(({ worktree }) => worktree.path)).size, 6);
  await Promise.all(made.map(({ worktree }) => removeWorktree(worktree)));
  assert.equal(git(repo, "branch", "--list", "team/*"), "");
});

test("removed once its branch is merged", async () => {
  const repo = makeRepo();
  const { worktree } = await createWorktree(repo, "Ana");
  commitIn(worktree.path);
  assert.match((await removeWorktree(worktree)).kept, /not merged/);
  git(repo, "merge", "-q", worktree.branch);
  assert.deepEqual(await removeWorktree(worktree), { ignored: [] });
});

test("merged is enough, also if an upstream is behind", async () => {
  const repo = makeRepo();
  const { worktree } = await createWorktree(repo, "Ana");
  git(repo, "branch", "old");
  git(worktree.path, "branch", "--set-upstream-to=old");
  commitIn(worktree.path);
  git(repo, "merge", "-q", worktree.branch);
  assert.deepEqual(await removeWorktree(worktree), { ignored: [] });
  assert.equal(git(repo, "branch", "--list", worktree.branch), "");
});

test("changes that are not committed stay", async () => {
  const { worktree } = await createWorktree(makeRepo(), "Ana");
  writeFileSync(join(worktree.path, "x.txt"), "x");
  assert.match((await removeWorktree(worktree)).kept, /not committed/);
  assert.ok(existsSync(worktree.path));
});

test("ignored files are named when they go", async () => {
  const repo = makeRepo();
  writeFileSync(join(repo, ".gitignore"), ".env\nbuild/\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "ignore");
  const { worktree } = await createWorktree(repo, "Ana");
  mkdirSync(join(worktree.path, "build"));
  writeFileSync(join(worktree.path, "build/a"), "a");
  writeFileSync(join(worktree.path, ".env"), "a");
  assert.deepEqual(await removeWorktree(worktree), { ignored: [".env", "build/"] });
});

test("commits on a detached HEAD or another branch stay", async () => {
  for (const args of [["--detach"], ["-b", "other"]]) {
    const { worktree } = await createWorktree(makeRepo(), "Ana");
    git(worktree.path, "checkout", "-q", ...args);
    commitIn(worktree.path);
    assert.match((await removeWorktree(worktree)).kept, /not merged/);
    assert.ok(existsSync(worktree.path));
  }
});

test("a directory that is gone: the branch goes only if it is merged", async () => {
  const repo = makeRepo();
  const lost = (await createWorktree(repo, "Ana")).worktree;
  commitIn(lost.path);
  rmSync(lost.path, { recursive: true });
  assert.match((await removeWorktree(lost)).kept, /^The branch team\/ana-.* stays: its directory is gone, but it has commits/);
  const empty = (await createWorktree(repo, "Ben")).worktree;
  rmSync(empty.path, { recursive: true });
  assert.deepEqual(await removeWorktree(empty), { ignored: [] });
  assert.equal(git(repo, "branch", "--list", empty.branch), "");
});

test("a renamed branch and a repository that is gone do not throw", async () => {
  const repo = makeRepo();
  const { worktree } = await createWorktree(repo, "Ana");
  git(worktree.path, "branch", "-m", "renamed");
  assert.deepEqual(await removeWorktree(worktree), { ignored: [] });
  const other = (await createWorktree(repo, "Ben")).worktree;
  rmSync(repo, { recursive: true });
  assert.match((await removeWorktree(other)).kept, /git .* failed/);
});
