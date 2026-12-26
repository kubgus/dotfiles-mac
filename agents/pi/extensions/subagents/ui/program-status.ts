import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Terminal } from "@earendil-works/pi-tui";

import type { Team } from "../lib/team.ts";

type ProgramStatus = Parameters<Terminal["setProgramStatus"]>[0];

// The report of the last member may start a run, and then pi says how it goes on.
const DELAY_MS = 100;

/**
 * Keeps the tab from saying "done" after each report. pi says so at the end of every run, and
 * a report starts one. pi has no hook for that, so this stands in front of the terminal's
 * method: after such a run the tab stays "working" until the whole team is done.
 */
export class TeamStatus {
  private readonly ctx: ExtensionContext;
  private readonly team: Team;
  private readonly terminal: Terminal;
  private readonly send: (status: ProgramStatus) => void;
  private isUserRun = true;
  private held: ProgramStatus | undefined;
  private timer: NodeJS.Timeout | undefined;

  constructor(ctx: ExtensionContext, team: Team, terminal: Terminal) {
    this.ctx = ctx;
    this.team = team;
    this.terminal = terminal;
    this.send = terminal.setProgramStatus.bind(terminal);
    terminal.setProgramStatus = (status) => this.pass(status);
  }

  onRunStart(isUserRun: boolean): void {
    this.isUserRun = isUserRun;
  }

  /** The user can also write into a run that a report started, and then waits for its end. */
  onUserInput(): void {
    this.isUserRun = true;
  }

  /** The last member can finish with nothing to report, and then no run follows. */
  onTeamChange(): void {
    if (!this.held || this.isTeamBusy()) return;
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      if (this.held && !this.isTeamBusy() && this.ctx.isIdle()) this.pass(this.held);
    }, DELAY_MS);
  }

  dispose(): void {
    clearTimeout(this.timer);
    // The method of the class is still under the one that was set on the object.
    Reflect.deleteProperty(this.terminal, "setProgramStatus");
  }

  private isTeamBusy(): boolean {
    return this.team.members.some(({ state }) => state === "working" || state === "starting" || state === "asking");
  }

  private pass(status: ProgramStatus): void {
    const isEarly = status.state === "done" && !this.isUserRun && this.isTeamBusy();
    this.held = isEarly ? status : undefined;
    this.send(isEarly ? { ...status, state: "working" } : status);
  }
}
