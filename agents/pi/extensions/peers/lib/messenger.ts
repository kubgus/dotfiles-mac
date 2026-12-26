import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type SendArgs = Parameters<ExtensionAPI["sendMessage"]>;

const IDLE_POLL_MS = 200;

/**
 * pi.sendMessage for what other agents write. It holds a message while pi would lose it or
 * trip over it. During a run, pi would put it in a queue that Esc and the dequeue key empty,
 * and only what the user typed comes back from there. So it goes straight into the session at
 * the end of a turn, which is also when pi reads that queue. During a summary, pi would start
 * a run in the middle of it. Known gap: what it still holds when the user quits pi is lost.
 */
export function createMessenger(pi: ExtensionAPI): (...args: SendArgs) => void {
  let held: SendArgs[] = [];
  let isSummarizing = false;
  let ctx: ExtensionContext | undefined;
  let timer: NodeJS.Timeout | undefined;

  const takeHeld = () => held.splice(0);

  const send = (...args: SendArgs) => {
    const isInRun = args[1]?.triggerTurn === true && ctx?.isIdle() === false;
    if (isSummarizing || isInRun) {
      held.push(args);
    } else {
      pi.sendMessage(...args);
    }
  };

  // After the event, because pi still counts as compacting while its handlers run.
  const release = () => {
    setTimeout(() => {
      isSummarizing = false;
      takeHeld().forEach((args) => send(...args));
    }, 0);
  };

  pi.on("session_start", (_event, context) => {
    ctx = context;
  });
  pi.on("session_before_compact", () => {
    isSummarizing = true;
  });
  // Going to another branch can summarize the old one. If that fails or is aborted, no event says so.
  pi.on("session_before_tree", (_event, context) => {
    isSummarizing = true;
    clearInterval(timer);
    timer = setInterval(() => {
      if (!context.isIdle()) return;
      clearInterval(timer);
      release();
    }, IDLE_POLL_MS);
  });
  pi.on("session_shutdown", () => clearInterval(timer));
  pi.on("session_compact", release);
  pi.on("session_compact_failed", release);

  pi.on("turn_end", (event) => {
    if (held.length === 0 || isSummarizing || event.outcome !== "completed") return;
    const messages = takeHeld().map(([message]) => ({ type: "custom_message" as const, ...message }));
    return { entries: [...event.entries, ...messages], continue: true };
  });
  // What came after the last turn. The user who stopped the run does not want the next one
  // yet, so then it waits in the session. Otherwise one run is enough for all of it.
  pi.on("agent_settled", (event) => {
    if (isSummarizing) return;
    const messages = takeHeld();
    const isRunWanted = !event.aborted && messages.some(([, options]) => options?.triggerTurn);
    messages.forEach(([message, options], i) => {
      const isLast = i === messages.length - 1;
      pi.sendMessage(message, { ...options, triggerTurn: isLast && isRunWanted });
    });
  });

  return send;
}
