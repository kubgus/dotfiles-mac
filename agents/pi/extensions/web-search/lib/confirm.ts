import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { askInDialog, toDenial } from "../../shared/question-dialog.ts";

const YES = "Yes";
const NO = "No";

/** The user said no, unlike a call that was cancelled or got no answer. */
export class FetchRefused extends Error {}

// "host" means every URL on the host of href is allowed, "url" only href itself, "once" only this call.
// The host goes into allowedHosts at once: a late yes must reach the questions that wait behind it.
export async function confirmFetch(
  href: string,
  ctx: ExtensionContext,
  signal?: AbortSignal,
  allowedHosts = new Set<string>(),
): Promise<"once" | "url" | "host"> {
  if (!ctx.hasUI) {
    throw new Error(`web_fetch needs approval for ${href}, which neither the user nor web_search gave`);
  }
  const { hostname } = new URL(href);
  const hostOption = `Yes, and allow all of ${hostname} this session`;
  const question = {
    title: "Fetch a URL the model wrote?",
    detail: href,
    options: [hostOption, YES, NO],
    preselected: YES,
    safeOption: NO,
    tool: "web_fetch",
    settled: () => (allowedHosts.has(hostname) ? hostOption : undefined),
    onChoice: (option: string | undefined) => {
      if (option === hostOption) allowedHosts.add(hostname);
    },
  };
  const { option, isPass } = await askInDialog(ctx, question, signal);
  // A call that was cancelled meanwhile must not leave an approval behind.
  signal?.throwIfAborted();
  if (option !== YES && option !== hostOption) {
    throw new FetchRefused(toDenial(question).message);
  }
  if (option === hostOption) return "host";
  return isPass ? "once" : "url";
}
