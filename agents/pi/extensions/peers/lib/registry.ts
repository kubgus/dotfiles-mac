// The pi sessions that can be messaged, one file for each, next to its socket.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { getAgentDir } from "@earendil-works/pi-coding-agent";

import { isAlive, type Peer } from "./peer.ts";

function peersDir(): string {
  const dir = join(getAgentDir(), "peers");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function inboxPath(): string {
  return join(peersDir(), `${process.pid}.sock`);
}

export function ownAddress(): string {
  return `uds:${inboxPath()}`;
}

export function announce(session: Pick<Peer, "name" | "cwd" | "status">): void {
  const path = join(peersDir(), `${process.pid}.json`);
  const peer: Peer = { id: `pi-${process.pid}`, ...session, address: ownAddress() };
  // Another session can read at any time, so it must never see half a file.
  writeFileSync(`${path}.tmp`, JSON.stringify(peer));
  renameSync(`${path}.tmp`, path);
}

export function retract(): void {
  rmSync(join(peersDir(), `${process.pid}.json`), { force: true });
}

// A session that was killed leaves its files behind, so whoever lists next removes them.
export function listPiSessions(): Peer[] {
  const dir = peersDir();
  const pids = readdirSync(dir).flatMap((file) => file.match(/^(\d+)\.json$/)?.[1] ?? []);
  for (const pid of pids.filter((p) => !isAlive(Number(p)))) {
    rmSync(join(dir, `${pid}.json`), { force: true });
    rmSync(join(dir, `${pid}.sock`), { force: true });
  }
  return pids
    .filter((pid) => isAlive(Number(pid)) && Number(pid) !== process.pid)
    .map((pid) => JSON.parse(readFileSync(join(dir, `${pid}.json`), "utf8")) as Peer);
}
