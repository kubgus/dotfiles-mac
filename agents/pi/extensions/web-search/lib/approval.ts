// Which fetches need a question. Calls run side by side, so those for one host take turns:
// each looks at what is allowed only after the answer before it. Other hosts do not wait.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { confirmFetch } from "./confirm.ts";

export function createApproval(knownUrls: Set<string>) {
  const allowedHosts = new Set<string>();
  const turns = new Map<string, Promise<void>>();

  return (href: string, ctx: ExtensionContext, signal?: AbortSignal): Promise<void> => {
    const { hostname } = new URL(href);
    const approve = async () => {
      if (knownUrls.has(href) || allowedHosts.has(hostname)) return;
      const allowed = await confirmFetch(href, ctx, signal);
      if (allowed === "host") allowedHosts.add(hostname);
      if (allowed === "url") knownUrls.add(href);
    };
    const turn = (turns.get(hostname) ?? Promise.resolve()).then(approve);
    // A no or a cancelled call ends its own turn only.
    turns.set(hostname, turn.catch(() => {}));
    return turn;
  };
}
