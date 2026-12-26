import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Terminal } from "@earendil-works/pi-tui";

import type { Team } from "../lib/team.ts";
import { judge, type Verdict } from "../lib/verdict.ts";

type ProgramStatus = Parameters<Terminal["setProgramStatus"]>[0];

// The report of the last member may start a run, and then pi says how it goes on.
const DELAY_MS = 100;

/** The end of a run of the lead, as pi reported it. No verdict yet means that the model is asked. */
interface RunEnd {
  status: ProgramStatus;
  verdict?: Verdict;
}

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
  private runEnd: RunEnd | undefined;
  /** The tab says "working" in place of a "done". */
  private isWithheld = false;
  /** A dialog is open. The tab says so until pi reports what is under it. */
  private isBlocked = false;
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
    if (this.runEnd?.verdict !== "waiting" || this.isTeamBusy()) return;
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      if (this.runEnd?.verdict === "waiting" && !this.isTeamBusy() && this.ctx.isIdle()) this.show(this.runEnd);
    }, DELAY_MS);
  }

  dispose(): void {
    clearTimeout(this.timer);
    // pi does not repeat a status, so without this the tab would say "working" for good.
    if (this.runEnd && this.isWithheld) this.send(this.runEnd.status);
    this.runEnd = undefined;
    // The method of the class is still under the one that was set on the object.
    Reflect.deleteProperty(this.terminal, "setProgramStatus");
  }

  private isTeamBusy(): boolean {
    return this.team.members.some(({ state }) => state === "working" || state === "starting" || state === "asking");
  }

  private pass(status: ProgramStatus): void {
    // A dialog covers what was there, and pi repeats that afterwards.
    this.isBlocked = status.state === "blocked";
    if (this.isBlocked) {
      this.send(status);
      return;
    }
    if (status.state !== "done" || this.team.members.length === 0) {
      this.runEnd = undefined;
      this.send(status);
      return;
    }
    if (this.runEnd) {
      // The session can have a new name since.
      this.runEnd.status = status;
      this.show(this.runEnd);
      return;
    }
    this.runEnd = { status };
    this.show(this.runEnd);
    void this.decide(this.runEnd);
  }

  private async decide(runEnd: RunEnd): Promise<void> {
    const rule: Verdict = this.isUserRun || !this.isTeamBusy() ? "finished" : "waiting";
    runEnd.verdict = (await judge(this.ctx, this.team.members).catch(() => undefined)) ?? rule;
    // Something newer can have come meanwhile, such as the next run.
    if (runEnd === this.runEnd) this.show(runEnd);
  }

  private show(runEnd: RunEnd): void {
    if (this.isBlocked) return;
    // Nobody is left to wait for.
    if (runEnd.verdict === "waiting" && !this.isTeamBusy()) runEnd.verdict = "finished";
    this.isWithheld = runEnd.verdict === undefined || runEnd.verdict === "waiting";
    if (this.isWithheld) {
      this.send({ ...runEnd.status, state: "working" });
    } else if (runEnd.verdict === "question") {
      this.send({ ...runEnd.status, state: "blocked", kind: "question", message: "The lead needs your answer" });
    } else {
      this.send(runEnd.status);
    }
  }
}
