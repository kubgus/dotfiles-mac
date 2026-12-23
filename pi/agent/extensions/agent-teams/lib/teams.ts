import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { READY_POLL_MS, READY_TIMEOUT_MS, STATUS_LINES } from "../config.ts";
import { findProvider, type ProviderSpec, requireBinary } from "./providers.ts";
import { captureScreen, closeTab, listBlocks, openTab, typeLine } from "./rex.ts";
import { lastActivity, quoteLines } from "./screen.ts";
import { type Member, type OpenMember, readTeams, type Team, updateTeams } from "./state.ts";

export type MemberState = "open" | "dialog" | "closed";

export interface MemberStatus extends OpenMember {
  state: MemberState;
  activity: string[];
}

export interface NewTeam {
  provider: string;
  model?: string;
  task: string;
  cwd: string;
  members: Member[];
}

// A name is the member's address, for team_send and between Claude Code sessions, so it
// has to be unique among all open members, not only in its own team.
async function requireFreeNames(members: Member[], signal?: AbortSignal): Promise<void> {
  const names = members.map((m) => m.name);
  const repeated = names.find((name, i) => names.indexOf(name) !== i);
  if (repeated) {
    throw new Error(`Two members are named ${repeated}. Give each member its own name.`);
  }
  const blocks = await listBlocks(signal);
  const open = readTeams().flatMap((t) => t.members).filter((m) => blocks.has(m.blockId));
  const taken = open.find((m) => names.includes(m.name));
  if (taken) {
    throw new Error(`A member named ${taken.name} is already open. Use another name, or close it with team_stop.`);
  }
}

export function tabLabel(member: Member): string {
  return `${member.name} the ${member.role}`;
}

async function waitReady(member: OpenMember, provider: ProviderSpec, signal?: AbortSignal): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let screen = "";
  while (Date.now() < deadline) {
    screen = await captureScreen(member.blockId, signal);
    if (provider.readyPattern.test(screen)) return;
    await sleep(READY_POLL_MS, undefined, { signal });
  }
  throw new Error(
    `${member.name} was not ready after ${READY_TIMEOUT_MS / 1000} s, so the team was closed. Its screen, for the user to resolve:\n` +
      quoteLines(lastActivity(screen, provider, STATUS_LINES)),
  );
}

export async function createTeam(input: NewTeam, signal?: AbortSignal): Promise<Team> {
  const provider = findProvider(input.provider);
  await requireBinary(provider);
  await requireFreeNames(input.members, signal);

  const plan: Team<Member> = { id: `team-${randomUUID().slice(0, 4)}`, ...input };
  const members: OpenMember[] = [];
  try {
    // One after another, so the tabs keep the order of the roster.
    for (const member of plan.members) {
      const command = [provider.binary, ...provider.argvFor(member, plan, provider.introFor(member, plan))];
      members.push({ ...member, ...(await openTab(tabLabel(member), plan.cwd, command, signal)) });
    }
    // Everyone is up before anyone gets the task, so the first ListAgents finds the whole team.
    await Promise.all(members.map((m) => waitReady(m, provider, signal)));
    await Promise.all(members.map((m) => typeLine(m.blockId, `Orchestrator: ${plan.task}`, signal)));
  } catch (err) {
    await Promise.allSettled(members.map((m) => closeTab(m.windowId)));
    throw err;
  }

  const team = { ...plan, members };
  updateTeams((teams) => [...teams, team]);
  return team;
}

// pi sees the teams of its own directory only, so a pi in another project cannot close them.
function teamsIn(cwd: string): Team[] {
  return readTeams().filter((t) => t.cwd === cwd);
}

function findMember(cwd: string, name: string): { team: Team; member: OpenMember } {
  const teams = teamsIn(cwd);
  for (const team of teams) {
    const member = team.members.find((m) => m.name === name);
    if (member) return { team, member };
  }
  const names = teams.flatMap((t) => t.members).map((m) => m.name);
  throw new Error(`No member is named ${name}. Members: ${names.join(", ") || "none"}`);
}

async function inspectMember(member: OpenMember, provider: ProviderSpec, blocks: Set<string>, signal?: AbortSignal): Promise<MemberStatus> {
  if (!blocks.has(member.blockId)) {
    return { ...member, state: "closed", activity: [] };
  }
  const screen = await captureScreen(member.blockId, signal);
  return {
    ...member,
    state: provider.readyPattern.test(screen) ? "open" : "dialog",
    activity: lastActivity(screen, provider, STATUS_LINES),
  };
}

export async function inspectTeams(cwd: string, signal?: AbortSignal): Promise<Team<MemberStatus>[]> {
  const teams = teamsIn(cwd);
  if (teams.length === 0) return [];
  const blocks = await listBlocks(signal);
  return Promise.all(
    teams.map(async (team) => {
      const provider = findProvider(team.provider);
      const members = await Promise.all(team.members.map((m) => inspectMember(m, provider, blocks, signal)));
      return { ...team, members };
    }),
  );
}

export async function sendToMember(cwd: string, name: string, message: string, signal?: AbortSignal): Promise<void> {
  const { team, member } = findMember(cwd, name);
  const provider = findProvider(team.provider);
  const { state, activity } = await inspectMember(member, provider, await listBlocks(signal), signal);
  if (state === "closed") {
    throw new Error(`The tab of ${name} is closed`);
  }
  if (state === "dialog") {
    throw new Error(
      `${name} shows a dialog that only the user can answer, in the tab "${tabLabel(member)}". Nothing was sent. Its screen:\n${quoteLines(activity)}`,
    );
  }
  await typeLine(member.blockId, `Orchestrator: ${message}`, signal);
}

function forgetMembers(gone: Set<string>): void {
  updateTeams((teams) =>
    teams
      .map((t) => ({ ...t, members: t.members.filter((m) => !gone.has(m.blockId)) }))
      .filter((t) => t.members.length > 0),
  );
}

export async function stopMembers(cwd: string, name?: string): Promise<string[]> {
  const members = name ? [findMember(cwd, name).member] : teamsIn(cwd).flatMap((t) => t.members);
  if (members.length === 0) return [];
  const blocks = await listBlocks();
  for (const member of members) {
    if (blocks.has(member.blockId)) {
      await closeTab(member.windowId);
    }
    forgetMembers(new Set([member.blockId]));
  }
  return members.map((m) => m.name);
}

// Tabs close without pi: the user closes one, or Rex restarts. A team with none left is over.
export async function dropClosedTeams(): Promise<void> {
  if (readTeams().length === 0) return;
  const blocks = await listBlocks();
  updateTeams((teams) => teams.filter((t) => t.members.some((m) => blocks.has(m.blockId))));
}
