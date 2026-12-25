import { type ExtensionContext, ExtensionSelectorComponent } from "@earendil-works/pi-coding-agent";

const TITLE = "Fetch a URL the model wrote?";
const YES = "Yes";
const NO = "No";

// ctx.ui.select cannot preselect a row, so the TUI gets the stock selector moved one row down.
function selectYesByDefault(title: string, hostOption: string, ctx: ExtensionContext): Promise<string | undefined> {
  // RPC mode has no ctx.ui.custom: Yes goes first there, so that it stays the default.
  if (ctx.mode !== "tui") {
    return ctx.ui.select(title, [YES, hostOption, NO]);
  }
  return ctx.ui.custom<string | undefined>(
    (_tui, _theme, _keybindings, done) => {
      const selector = new ExtensionSelectorComponent(title, [hostOption, YES, NO], done, () => done(undefined));
      selector.handleInput("j");
      return selector;
    },
    { blocked: { kind: "permission", message: TITLE } },
  );
}

// "host" means every URL on the host of href is allowed, "url" only href itself.
export async function confirmFetch(href: string, ctx: ExtensionContext): Promise<"url" | "host"> {
  if (!ctx.hasUI) {
    throw new Error(`web_fetch needs approval for ${href}, which neither the user nor web_search gave`);
  }
  const hostOption = `Yes, and allow all of ${new URL(href).hostname} this session`;
  const choice = await selectYesByDefault(`${TITLE}\n${href}`, hostOption, ctx);
  if (choice !== YES && choice !== hostOption) {
    throw new Error(`The user did not allow web_fetch of ${href}`);
  }
  return choice === YES ? "url" : "host";
}
