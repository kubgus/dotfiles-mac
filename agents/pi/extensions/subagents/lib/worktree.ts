import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";

import { getAgentDir } from "@earendil-works/pi-coding-agent";

import type { Worktree } from "./types.ts";

async function git(cwd: string, ...args: string[]): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)("git", ["-C", cwd, ...args]);
    return stdout.trim();
  } catch (err) {
    throw new Error(`git ${args[0]} failed in ${cwd}: ${(err as { stderr?: string }).stderr?.trim()}`, { cause: err });
  }
}

export interface NewWorktree {
  worktree: Worktree;
  /** The directory in it that matches the one it was made for. */
  cwd: string;
  /** Files that were changed and not committed, so the worktree has the old version. */
  uncommitted: number;
}

// From HEAD and not from the default branch, so that a member builds on what the lead sees.
// Outside the repository, where neither git status nor a search in it finds the copies.
async function addWorktree(cwd: string, name: string): Promise<NewWorktree> {
  const repo = await git(cwd, "rev-parse", "--show-toplevel");
  const prefix = await git(cwd, "rev-parse", "--show-prefix");
  const id = `${name.toLowerCase()}-${randomUUID().slice(0, 4)}`;
  const parent = join(getAgentDir(), "worktrees", basename(repo));
  const worktree = { repo, path: join(parent, id), branch: `team/${id}` };
  mkdirSync(parent, { recursive: true });
  await git(repo, "worktree", "add", "--quiet", "-b", worktree.branch, worktree.path, "HEAD");
  const status = await git(repo, "status", "--porcelain");
  return { worktree, cwd: resolve(worktree.path, prefix), uncommitted: status.split("\n").filter(Boolean).length };
}

let lastAdded: Promise<unknown> = Promise.resolve();

/** One at a time: git reads what another "worktree add" has only half written, and fails. */
export function createWorktree(cwd: string, name: string): Promise<NewWorktree> {
  const result = lastAdded.then(() => addWorktree(cwd, name));
  lastAdded = result.catch(() => {});
  return result;
}

async function hasBranch({ repo, branch }: Worktree): Promise<boolean> {
  return (await git(repo, "branch", "--list", branch)) !== "";
}

/** Commits up to ref that the lead does not have. Asked in cwd, because each worktree has a HEAD of its own. */
async function countUnmerged({ repo }: Worktree, cwd: string, ref: string): Promise<number> {
  const merged = await git(repo, "rev-parse", "HEAD");
  return Number(await git(cwd, "rev-list", "--count", `${merged}..${ref}`));
}

async function findReasonToKeep(worktree: Worktree): Promise<string | undefined> {
  const { repo, path, branch } = worktree;
  const isBranchUnmerged = (await hasBranch(worktree)) && (await countUnmerged(worktree, repo, branch)) > 0;
  if (!existsSync(path)) {
    return isBranchUnmerged ? "its directory is gone, but it has commits that are not merged" : undefined;
  }
  if (await git(path, "status", "--porcelain")) return "it has changes that are not committed";
  // The member can have committed on another branch, or on none. What it committed on none and then
  // left is not noticed: the reflog has it, but also every amended commit (accepted on 2026-12-26).
  const isHeadUnmerged = (await countUnmerged(worktree, path, "HEAD")) > 0;
  return isBranchUnmerged || isHeadUnmerged ? "it has commits that are not merged" : undefined;
}

async function listIgnored({ path }: Worktree): Promise<string[]> {
  if (!existsSync(path)) return [];
  const status = await git(path, "status", "--porcelain", "--ignored");
  return status.split("\n").flatMap((line) => (line.startsWith("!! ") ? [line.slice(3)] : []));
}

/** What stays can be the branch alone: the directory may be gone already. */
export function describeKept({ path, branch }: Worktree, reason: string): string {
  return existsSync(path) ? `${path}, on the branch ${branch}, stays: ${reason}` : `The branch ${branch} stays: ${reason}`;
}

export interface RemovedWorktree {
  /** What had to stay and why, if something did. */
  kept?: string;
  /** What git does not track and does not warn about, such as an .env. Gone if nothing was kept. */
  ignored: string[];
}

export async function removeWorktree(worktree: Worktree): Promise<RemovedWorktree> {
  const { repo, path, branch } = worktree;
  try {
    const reason = await findReasonToKeep(worktree);
    const ignored = await listIgnored(worktree);
    if (reason) return { kept: describeKept(worktree, reason), ignored };
    if (existsSync(path)) await git(repo, "worktree", "remove", path);
    await git(repo, "worktree", "prune");
    // Not -d: that also compares with an upstream, and what matters was just checked.
    if (await hasBranch(worktree)) await git(repo, "branch", "--quiet", "-D", branch);
    return { ignored };
  } catch (err) {
    // The repository can be gone, or the worktree can hold submodules. The member leaves anyway.
    return { kept: describeKept(worktree, (err as Error).message), ignored: [] };
  }
}
