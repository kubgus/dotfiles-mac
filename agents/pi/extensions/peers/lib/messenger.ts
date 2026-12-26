import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type SendArgs = Parameters<ExtensionAPI["sendMessage"]>;

const IDLE_POLL_MS = 200;

/** pi.sendMessage that waits while the session is summarized: pi would start a run in the middle of it. */
export function createMessenger(pi: ExtensionAPI): (...args: SendArgs) => void {
  let held: SendArgs[] | undefined;
  let timer: NodeJS.Timeout | undefined;

  // After the event, because pi still counts as compacting while its handlers run.
  const release = () => {
    setTimeout(() => {
      const messages = held ?? [];
      held = undefined;
      messages.forEach((args) => pi.sendMessage(...args));
    }, 0);
  };
  pi.on("session_before_compact", () => {
    held ??= [];
  });
  // Going to another branch can summarize the old one. If that fails or is aborted, no event says so.
  pi.on("session_before_tree", (_event, ctx) => {
    held ??= [];
    clearInterval(timer);
    timer = setInterval(() => {
      if (!ctx.isIdle()) return;
      clearInterval(timer);
      release();
    }, IDLE_POLL_MS);
  });
  pi.on("session_shutdown", () => clearInterval(timer));
  pi.on("session_compact", release);
  pi.on("session_compact_failed", release);

  return (...args) => {
    if (held) {
      held.push(args);
    } else {
      pi.sendMessage(...args);
    }
  };
}
