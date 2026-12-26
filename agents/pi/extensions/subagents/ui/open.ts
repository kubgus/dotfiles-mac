import { spawn } from "node:child_process";
import { once } from "node:events";
import { basename } from "node:path";

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import type { Team } from "../lib/team.ts";
import type { UiCommand } from "../lib/types.ts";

// As pi writes it. pi does so only at the start and when the session gets a name.
function restoreTitle({ ui, sessionManager }: ExtensionContext): void {
  ui.setTitle(["π", sessionManager.getSessionName(), basename(sessionManager.getCwd())].filter(Boolean).join(" - "));
}

// Not spawnSync: the lead and the other members go on while the user is away.
function runInTerminal(ctx: ExtensionContext, { command, args }: UiCommand, cwd: string): Promise<void> {
  return ctx.ui.custom<void>((tui, _theme, _keybindings, done) => {
    tui.stop();
    process.stdout.write("\x1b[2J\x1b[H");
    const child = spawn(command, args, { cwd, stdio: "inherit" });
    void Promise.race([once(child, "close"), once(child, "error")])
      .catch((err: Error) => ctx.ui.notify(err.message, "error"))
      .finally(() => {
        tui.start();
        restoreTitle(ctx);
        tui.requestRender(true);
        done();
      });
    return { render: () => [], invalidate() {} };
  });
}

/** Opens a member in its real UI, on this terminal. Quitting that UI comes back here. */
export async function openMember(ctx: ExtensionContext, team: Team, name?: string): Promise<void> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("/team needs interactive mode", "error");
    return;
  }
  const names = team.members.map((m) => m.spec.name);
  if (names.length === 0) {
    ctx.ui.notify("There is no team yet", "info");
    return;
  }
  const chosen = name ?? (names.length === 1 ? names[0] : await ctx.ui.select("Open which member?", names));
  if (!chosen) return;
  const member = team.find(chosen);
  if (team.isElsewhere(member)) {
    ctx.ui.notify(`${chosen} is open in another terminal already`, "info");
    return;
  }
  const { state } = member;
  const isBusy = state === "working" || state === "asking" || state === "starting";
  if (isBusy && !(await ctx.ui.confirm(`${chosen} is working`, "Opening it interrupts what it does now. Open it?"))) return;
  await team.open(chosen, (ui, cwd) => runInTerminal(ctx, ui, cwd));
}
