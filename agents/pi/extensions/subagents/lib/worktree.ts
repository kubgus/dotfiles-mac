import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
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
export async function createWorktree(cwd: string, name: string): Promise<NewWorktree> {
  const repo = await git(cwd, "rev-parse", "--show-toplevel");
  const prefix = await git(cwd, "rev-parse", "--show-prefix");
  const id = `${name.toLowerCase()}-${randomUUID().slice(0, 4)}`;
  const parent = join(getAgentDir(), "worktrees", basename(repo));
  const worktree = { repo, path: join(parent, id), branch: `team/${id}` };
  mkdirSync(parent, { recursive: true });
  await git(repo, "worktree", "add", "--quiet", "-b", worktree.branch, worktree.path, "HEAD");
  const status = await git(repo, "status", "--porcelain");
  return { worktree, cwd: join(worktree.path, prefix), uncommitted: status.split("\n").filter(Boolean).length };
}

async function hasUnmergedWork({ repo, path, branch }: Worktree): Promise<boolean> {
  if (await git(path, "status", "--porcelain")) return true;
  return (await git(repo, "rev-list", "--count", `HEAD..${branch}`)) !== "0";
}

/** Returns false, and leaves it alone, if something in it would be lost. */
export async function removeWorktree(worktree: Worktree): Promise<boolean> {
  if (!existsSync(worktree.path)) {
    await git(worktree.repo, "worktree", "prune");
    return true;
  }
  if (await hasUnmergedWork(worktree)) return false;
  await git(worktree.repo, "worktree", "remove", worktree.path);
  await git(worktree.repo, "branch", "--quiet", "-d", worktree.branch);
  return true;
}
