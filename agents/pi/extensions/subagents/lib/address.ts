import { setTimeout as sleep } from "node:timers/promises";

import type { Peer } from "../../peers/lib/peer.ts";
import { START_POLL_MS, START_TIMEOUT_MS } from "../config.ts";
import { tryList } from "./attached.ts";

// A session opens its inbox a moment after its process starts.
export async function waitForAddress(id: string, list: () => Peer[], ended: AbortSignal): Promise<string> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (ended.aborted) throw ended.reason;
    const peer = tryList(list)?.find((p) => p.id === id);
    if (peer) return peer.address;
    await sleep(START_POLL_MS);
  }
  throw new Error(`${id} opened no inbox in ${START_TIMEOUT_MS / 1000} s`);
}
