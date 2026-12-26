import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type SendArgs = Parameters<ExtensionAPI["sendMessage"]>;

/** pi.sendMessage that waits while the session compacts: pi would start a run in the middle of it. */
export function createMessenger(pi: ExtensionAPI): (...args: SendArgs) => void {
  let held: SendArgs[] | undefined;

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
