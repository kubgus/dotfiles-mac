// Which fetches need a question. Calls run side by side, so those for one host take turns:
// each looks at what is allowed again after the answer before it. Other hosts do not wait, and
// neither does what is allowed already.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { confirmFetch } from "./confirm.ts";

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

export function createApproval(knownUrls: Set<string>) {
  const allowedHosts = new Set<string>();
  const turns = new Map<string, Promise<void>>();

  return async (href: string, ctx: ExtensionContext, signal?: AbortSignal): Promise<void> => {
    const { hostname } = new URL(href);
    const isAllowed = () => knownUrls.has(href) || allowedHosts.has(hostname);
    if (isAllowed()) return;
    signal?.throwIfAborted();
    const approve = async () => {
      if (isAllowed()) return;
      if ((await confirmFetch(href, ctx, signal, allowedHosts)) === "url") knownUrls.add(href);
    };
    const turn = (turns.get(hostname) ?? Promise.resolve()).then(approve);
    // A no or a cancelled call ends its own turn only.
    turns.set(hostname, turn.catch(() => {}));
    // A cancelled call ends now. Its turn still comes, and then asks nothing.
    await (signal ? Promise.race([turn, rejectOnAbort(signal)]) : turn);
  };
}
