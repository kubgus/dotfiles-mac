// Which fetches need a question. Calls run side by side, so those for one host take turns:
// each looks at what is allowed only after the answer before it. Other hosts do not wait.
// A no also answers the calls for the same URL that were already waiting, not later ones.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { confirmFetch, FetchRefused } from "./confirm.ts";

export function createApproval(knownUrls: Set<string>) {
  const allowedHosts = new Set<string>();
  const turns = new Map<string, Promise<void>>();
  const refusals = new Map<string, FetchRefused>();

  return (href: string, ctx: ExtensionContext, signal?: AbortSignal): Promise<void> => {
    const { hostname } = new URL(href);
    const refusedBefore = refusals.get(href);
    const approve = async () => {
      if (knownUrls.has(href) || allowedHosts.has(hostname)) return;
      const refusal = refusals.get(href);
      if (refusal !== refusedBefore) throw refusal;
      try {
        if ((await confirmFetch(href, ctx, signal, allowedHosts)) === "url") knownUrls.add(href);
      } catch (err) {
        if (err instanceof FetchRefused) refusals.set(href, err);
        throw err;
      }
    };
    const turn = (turns.get(hostname) ?? Promise.resolve()).then(approve);
    // A no or a cancelled call ends its own turn only.
    turns.set(hostname, turn.catch(() => {}));
    return turn;
  };
}
