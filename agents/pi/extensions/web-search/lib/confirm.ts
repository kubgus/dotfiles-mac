import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { askInDialog, toDenial } from "../../shared/question-dialog.ts";

const YES = "Yes";
const NO = "No";

// "host" means every URL on the host of href is allowed, "url" only href itself, "once" only this call.
export async function confirmFetch(href: string, ctx: ExtensionContext, signal?: AbortSignal): Promise<"once" | "url" | "host"> {
  if (!ctx.hasUI) {
    throw new Error(`web_fetch needs approval for ${href}, which neither the user nor web_search gave`);
  }
  const hostOption = `Yes, and allow all of ${new URL(href).hostname} this session`;
  const question = {
    title: "Fetch a URL the model wrote?",
    detail: href,
    options: [hostOption, YES, NO],
    preselected: YES,
    safeOption: NO,
    tool: "web_fetch",
  };
  const { option, isPass } = await askInDialog(ctx, question, signal);
  // A call that was cancelled meanwhile must not leave an approval behind.
  signal?.throwIfAborted();
  if (option !== YES && option !== hostOption) {
    throw toDenial(question);
  }
  if (option === hostOption) return "host";
  return isPass ? "once" : "url";
}
