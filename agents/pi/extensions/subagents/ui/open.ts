import { spawn } from "node:child_process";
import { once } from "node:events";
import { basename } from "node:path";

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import { STEP_GRACE_MS } from "../config.ts";
import type { Team } from "../lib/team.ts";
import type { UiCommand } from "../lib/types.ts";
import type { Dialogs } from "./dialogs.ts";

// As pi writes it. pi does so only at the start and when the session gets a name.
function restoreTitle({ ui, sessionManager }: ExtensionContext): void {
  ui.setTitle(["π", sessionManager.getSessionName(), basename(sessionManager.getCwd())].filter(Boolean).join(" - "));
}

function ignoreSigint(): void {}

// Not spawnSync: the lead and the other members go on while the user is away. Without pi's UI
// the terminal turns Ctrl+C into a signal for both processes, before the UI of the member runs
// and after it ends. It must not end the lead.
function runInTerminal(ctx: ExtensionContext, ui: UiCommand, cwd: string, onStart: (pid: number) => void): Promise<void> {
  return ctx.ui.custom<void>((tui, _theme, _keybindings, done) => {
    process.on("SIGINT", ignoreSigint);
    tui.stop();
    process.stdout.write("\x1b[2J\x1b[H");
    const child = spawn(ui.command, ui.args, { cwd, stdio: "inherit" });
    if (child.pid) onStart(child.pid);
    void Promise.race([once(child, "close"), once(child, "error")])
      .catch((err: Error) => ctx.ui.notify(err.message, "error"))
      .finally(() => {
        tui.start();
        process.removeListener("SIGINT", ignoreSigint);
        restoreTitle(ctx);
        tui.requestRender(true);
        done();
      });
    return { render: () => [], invalidate() {} };
  });
}

async function chooseMember(ctx: ExtensionContext, names: string[]): Promise<string | undefined> {
  return names.length === 1 ? names[0] : ctx.ui.select("Open which member?", names);
}

/** Opens a member in its real UI, on this terminal. Quitting that UI comes back here. */
export async function openMember(ctx: ExtensionContext, team: Team, dialogs: Dialogs, name?: string): Promise<void> {
  if (ctx.mode !== "tui") {
    ctx.ui.notify("/team needs interactive mode", "error");
    return;
  }
  const names = team.members.map((m) => m.spec.name);
  if (names.length === 0) {
    ctx.ui.notify("There is no team yet", "info");
    return;
  }
  const chosen = name ?? (await dialogs.runAlone(() => chooseMember(ctx, names)));
  if (!chosen) return;
  try {
    // Not in the queue of the dialogs: a start can take a while, and others may ask meanwhile.
    const { openTools } = await team.whenReady(chosen);
    if (openTools > 0) ctx.ui.notify(`${chosen} opens after the current step, or in ${STEP_GRACE_MS / 1000} s`, "info");
    await dialogs.runAlone(() => team.open(chosen, (ui, cwd, onStart) => runInTerminal(ctx, ui, cwd, onStart)));
  } catch (err) {
    ctx.ui.notify((err as Error).message, "error");
  }
}
