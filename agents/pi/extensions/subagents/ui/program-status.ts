import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Terminal } from "@earendil-works/pi-tui";

import type { Team } from "../lib/team.ts";
import { judge, type Verdict } from "../lib/verdict.ts";

type ProgramStatus = Parameters<Terminal["setProgramStatus"]>[0];

// The report of the last member may start a run, and then pi says how it goes on.
const DELAY_MS = 100;

/**
 * Decides when the tab says "done", as long as there is a team. pi says so at the end of every
 * run, and each report of a member starts one. pi has no hook for that, so this stands in
 * front of the terminal's method. Who is running is a fact and comes from the team. Whether
 * the lead delivered, waits or needs an answer is in what it wrote, so a small model reads that.
 */
export class TeamStatus {
  private readonly ctx: ExtensionContext;
  private readonly team: Team;
  private readonly terminal: Terminal;
  private readonly send: (status: ProgramStatus) => void;
  private isUserRun = true;
  /** A "done" that waits for the team. */
  private held: ProgramStatus | undefined;
  private statusCount = 0;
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
      if (this.held && !this.isTeamBusy() && this.ctx.isIdle()) this.show(this.held, "finished");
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
    this.statusCount += 1;
    this.held = undefined;
    if (status.state === "done" && this.team.members.length > 0) {
      void this.decide(status, this.statusCount);
    } else {
      this.send(status);
    }
  }

  // Until there is a verdict, the tab keeps saying "working".
  private async decide(status: ProgramStatus, count: number): Promise<void> {
    const rule: Verdict = this.isUserRun || !this.isTeamBusy() ? "finished" : "waiting";
    const verdict = await judge(this.ctx, this.team.members).catch(() => undefined);
    // Something newer was shown meanwhile, such as the next run.
    if (count === this.statusCount) this.show(status, verdict ?? rule);
  }

  private show(status: ProgramStatus, verdict: Verdict): void {
    // Nobody is left to wait for.
    const isWaiting = verdict === "waiting" && this.isTeamBusy();
    this.held = isWaiting ? status : undefined;
    if (isWaiting) {
      this.send({ ...status, state: "working" });
    } else if (verdict === "question") {
      this.send({ ...status, state: "blocked", kind: "question", message: "The lead needs your answer" });
    } else {
      this.send(status);
    }
  }
}
