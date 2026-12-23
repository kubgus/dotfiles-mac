import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { getAgentDir } from "@earendil-works/pi-coding-agent";

export interface Member {
  name: string;
  role: string;
  goal: string;
  // What the member was started with: a later /model or /effort in its tab does not show
  // here. A team saved by an older version has neither, and /teams shows "-".
  model: string;
  effort: string;
}

export interface OpenMember extends Member {
  windowId: string;
  blockId: string;
}

export interface Team<M extends Member = OpenMember> {
  id: string;
  provider: string;
  task: string;
  cwd: string;
  members: M[];
}

function statePath(): string {
  return join(getAgentDir(), "agent-teams", "teams.json");
}

export function readTeams(): Team[] {
  let raw: string;
  try {
    raw = readFileSync(statePath(), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  return JSON.parse(raw) as Team[];
}

// Every pi session shares the file and tools can run in parallel, so a change reads it
// again and writes it back with no await in between.
export function updateTeams(change: (teams: Team[]) => Team[]): void {
  const path = statePath();
  const teams = change(readTeams());
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(teams, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}
