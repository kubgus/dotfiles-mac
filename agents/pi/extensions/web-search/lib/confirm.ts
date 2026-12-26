import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { askInDialog } from "../../shared/question-dialog.ts";

const YES = "Yes";
const NO = "No";

// "host" means every URL on the host of href is allowed, "url" only href itself.
export async function confirmFetch(href: string, ctx: ExtensionContext, signal?: AbortSignal): Promise<"url" | "host"> {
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
  };
  const { option } = await askInDialog(ctx, question, signal);
  // A call that was cancelled meanwhile must not leave an approval behind.
  signal?.throwIfAborted();
  if (option !== YES && option !== hostOption) {
    throw new Error(`The user did not allow web_fetch of ${href}`);
  }
  return option === YES ? "url" : "host";
}
