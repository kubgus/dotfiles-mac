import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export async function confirmFetch(href: string, ctx: ExtensionContext): Promise<void> {
  if (!ctx.hasUI) {
    throw new Error(`web_fetch needs approval for ${href}, which neither the user nor web_search gave`);
  }
  if (!(await ctx.ui.confirm("Fetch a URL the model wrote?", href))) {
    throw new Error(`The user did not allow web_fetch of ${href}`);
  }
}
