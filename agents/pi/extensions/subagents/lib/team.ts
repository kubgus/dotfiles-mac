import { CONTEXT_WARN_PERCENT, LOCAL_PROVIDERS, MAX_ACTIVITY_CHARS, MAX_REPORT_CHARS } from "../config.ts";
import { attach, findOpen } from "./attached.ts";
import { openClaude, startClaude } from "./claude.ts";
import { describeContact, introduce, listContacts, NOTHING_TO_REPORT } from "./intro.ts";
import { openPi, startPi } from "./pi.ts";
import { describeTool } from "./tools.ts";
import type { Ask, Member, MemberSpec, MemberState, Runner, RunnerEvent, UiCommand, Worktree } from "./types.ts";
import { removeWorktree } from "./worktree.ts";

const MESSAGE_TOOLS = ["SendMessage", "peer_send"];

export interface TeamHost {
  leadAddress: string;
  leadName(): string;
  /** Hands a text to the lead's model, and starts a turn if it is idle. */
  report(text: string): void;
  /** The same, but an idle lead reads it with its next turn. */
  note(text: string): void;
  ask(member: Member, ask: Ask): void;
  cancelAsk(id: string): void;
  save(specs: MemberSpec[]): void;
  /** Something that the panel shows is different. */
  refresh(): void;
}

export function getContextPercent({ contextTokens, contextWindow }: Member): number | undefined {
  return contextTokens && contextWindow ? Math.round((contextTokens / contextWindow) * 100) : undefined;
}

function firstLine(text: string): string {
  return text.trim().split("\n", 1)[0];
}

export class Team {
  readonly members: Member[] = [];
  messageCount = 0;
  private readonly host: TeamHost;

  constructor(host: TeamHost, specs: MemberSpec[]) {
    this.host = host;
    this.members = specs.map((spec) => this.createMember(spec, "stopped"));
  }

  find(name: string): Member {
    const member = this.members.find((m) => m.spec.name === name);
    if (!member) {
      throw new Error(`No member is named ${name}. Members: ${this.members.map((m) => m.spec.name).join(", ") || "none"}`);
    }
    return member;
  }

  async add(spec: MemberSpec, message: string): Promise<Member> {
    if (this.members.some((m) => m.spec.name === spec.name)) {
      throw new Error(`There is already a member named ${spec.name}. Send it a message, or use another name`);
    }
    const member = this.createMember(spec, "starting");
    this.members.push(member);
    try {
      await this.launch(member, false);
    } catch (err) {
      this.drop(member);
      throw err;
    }
    this.save();
    // One that pi started has the intro in its system prompt.
    if (member.isAttached) member.notices.push(introduce(spec, this.contactsFor(member), true));
    await this.deliver(member, message);
    return member;
  }

  // Returns true if the member had to be brought back for it.
  async send(name: string, text: string): Promise<boolean> {
    const member = this.find(name);
    if (member.state === "open") {
      throw new Error(`The user has ${name} open in the terminal. Send it later, once the user is back`);
    }
    const isResume = !member.runner;
    if (isResume) {
      this.setState(member, "starting");
      try {
        await this.launch(member, true);
      } catch (err) {
        this.setState(member, "failed", (err as Error).message);
        throw err;
      }
      // In full: addresses changed, and it may have moved between a terminal and the background.
      // Claude Code keeps the first system prompt of a session, so it has to be a message.
      member.notices = [introduce(member.spec, this.contactsFor(member), member.isAttached)];
    }
    await this.deliver(member, text);
    return isResume;
  }

  async stop(name: string): Promise<void> {
    await this.halt(this.find(name));
  }

  /** Returns the worktree if it had to stay, because it has work that is not merged. */
  async dismiss(name: string): Promise<Worktree | undefined> {
    const member = this.find(name);
    await this.halt(member);
    const { worktree } = member.spec;
    const isRemoved = worktree ? await removeWorktree(worktree) : true;
    this.drop(member);
    this.save();
    return isRemoved ? undefined : worktree;
  }

  /** True if the user has it open in a terminal of its own. */
  isElsewhere({ runner, isAttached, spec }: Member): boolean {
    return runner ? isAttached : findOpen(spec.sessionId) !== undefined;
  }

  /**
   * Hands a member over to its own UI, for as long as run takes. A session takes one process
   * at a time, so the one in the background ends first. Not for a member that isElsewhere.
   */
  async open(name: string, run: (ui: UiCommand, cwd: string) => Promise<void>): Promise<void> {
    const member = this.find(name);
    const { spec, state, activity } = member;
    const isInterrupted = state === "working" || state === "asking";
    await this.halt(member);
    this.setState(member, "open", "");
    const intro = introduce(spec, this.contactsFor(member), false);
    try {
      await run(spec.provider === "pi" ? openPi(spec, intro) : openClaude(spec, intro), spec.cwd);
    } finally {
      this.setState(member, "stopped", "");
      this.host.note(
        `Team news, from pi: the user opened ${name} in the terminal, may have written to it there, and is back.` +
          (isInterrupted ? ` That interrupted ${name} (${activity}), and the work does not go on by itself.` : ""),
      );
    }
  }

  async shutdown(): Promise<void> {
    await Promise.all(this.members.map((member) => this.halt(member)));
  }

  private createMember(spec: MemberSpec, state: MemberState): Member {
    return { spec, state, since: Date.now(), activity: "", asks: [], isAttached: false, notices: [] };
  }

  private drop(member: Member): void {
    this.members.splice(this.members.indexOf(member), 1);
    this.host.refresh();
  }

  private save(): void {
    this.host.save(this.members.map((m) => m.spec));
  }

  private contactsFor(member: Member): string {
    return listContacts(this.host.leadAddress, this.members.filter((m) => m !== member && m.runner));
  }

  private start(member: Member, isResume: boolean): Runner {
    const { spec } = member;
    // After a stop, the last events of the old process must not touch the new one.
    const emit = (event: RunnerEvent) => {
      if (member.runner === undefined || member.runner === runner) this.onEvent(member, event);
    };
    let runner: Runner;
    // Two processes must not write to one session, so one that is open stays where it is.
    const peer = findOpen(spec.sessionId);
    member.isAttached = peer !== undefined;
    if (peer) {
      runner = attach(spec, peer, this.host.leadName(), emit);
      return runner;
    }
    if (spec.model && LOCAL_PROVIDERS.includes(spec.model.split("/")[0])) {
      throw new Error(`${spec.name} runs on ${spec.model}, and local models are not for the background`);
    }
    const options = { intro: introduce(spec, this.contactsFor(member), false), isResume };
    runner = spec.provider === "pi" ? startPi(spec, options, emit) : startClaude(spec, options, emit);
    return runner;
  }

  private async launch(member: Member, isResume: boolean): Promise<void> {
    const runner = this.start(member, isResume);
    member.runner = runner;
    this.host.refresh();
    try {
      member.address = await runner.address;
    } catch (err) {
      await this.halt(member);
      throw err;
    }
    const verb = isResume ? "is back, at a new address" : "joined the team";
    this.tellOthers(member, `Team news: ${member.spec.name} ${verb}:\n${describeContact(member.spec, member.address)}`);
  }

  // Only a working member hears at once: news alone is not worth waking an idle one.
  private tellOthers(member: Member, news: string): void {
    for (const other of this.members) {
      if (other === member || !other.runner) continue;
      if (other.state === "working" && !other.isAttached) {
        void other.runner.send(news);
      } else {
        other.notices.push(news);
      }
    }
  }

  private async deliver(member: Member, text: string): Promise<void> {
    this.messageCount += 1;
    const news = member.notices.splice(0);
    await member.runner?.send([...news, `Lead: ${text}`].join("\n\n"));
    if (member.state !== "asking") this.setState(member, "working");
  }

  private async halt(member: Member): Promise<void> {
    const { runner } = member;
    this.cancelAsks(member);
    if (!runner) return;
    member.runner = undefined;
    member.address = undefined;
    this.setState(member, "stopped", member.activity);
    await runner.stop();
  }

  private setState(member: Member, state: MemberState, activity = member.activity): void {
    if (member.state !== state) member.since = Date.now();
    member.state = state;
    member.activity = activity.slice(0, MAX_ACTIVITY_CHARS);
    this.host.refresh();
  }

  private cancelAsks(member: Member): void {
    member.asks.splice(0).forEach((ask) => this.host.cancelAsk(ask.id));
  }

  private onTool(member: Member, name: string, input: unknown): void {
    if (MESSAGE_TOOLS.includes(name)) this.messageCount += 1;
    this.setState(member, member.state, describeTool(name, input, member.spec.cwd));
  }

  // The summary can lose addresses that changed since the member started.
  private onCompacted(member: Member): void {
    member.contextTokens = undefined;
    const news = `Team news: your context was compacted. Contacts now:\n${this.contactsFor(member)}`;
    if (member.state === "working") {
      void member.runner?.send(news);
    } else {
      member.notices.push(news);
    }
    this.host.refresh();
  }

  private onAsk(member: Member, ask: Ask): void {
    const tracked: Ask = {
      ...ask,
      answer: (option, reason) => {
        member.asks.splice(member.asks.indexOf(tracked), 1);
        ask.answer(option, reason);
        if (member.asks.length === 0) this.setState(member, "working");
      },
    };
    member.asks.push(tracked);
    this.setState(member, "asking", ask.title);
    this.host.ask(member, tracked);
  }

  private onEvent(member: Member, event: RunnerEvent): void {
    // The process of a member that was stopped on purpose, on its way out.
    if (member.state === "stopped" || member.state === "open") return;
    switch (event.type) {
      case "working":
        if (member.state !== "starting") this.setState(member, "working");
        break;
      case "tool":
        this.onTool(member, event.name, event.input);
        break;
      case "compacted":
        this.onCompacted(member);
        break;
      case "context":
        member.contextTokens = event.tokens ?? member.contextTokens;
        member.contextWindow = event.window ?? member.contextWindow;
        this.host.refresh();
        break;
      case "session_changed":
        this.save();
        break;
      case "ask":
        this.onAsk(member, event.ask);
        break;
      case "ask_cancelled":
        member.asks = member.asks.filter((ask) => ask.id !== event.id);
        this.host.cancelAsk(event.id);
        if (member.state === "asking" && member.asks.length === 0) this.setState(member, "working");
        break;
      case "idle":
        this.onIdle(member, event.outcome, event.text);
        break;
      case "exit":
        this.onExit(member, event.reason);
        break;
    }
  }

  private onIdle(member: Member, outcome: "done" | "failed", text: string): void {
    this.cancelAsks(member);
    if (outcome === "failed") {
      this.setState(member, "idle", firstLine(text));
      this.reportFailure(member, `its turn failed: ${text}`);
      return;
    }
    const isSilent = text === "" || text.trim() === NOTHING_TO_REPORT;
    this.setState(member, "idle", isSilent ? "" : firstLine(text));
    if (!isSilent) this.report(member, text);
  }

  private onExit(member: Member, reason: string): void {
    const wasStarting = member.state === "starting";
    this.cancelAsks(member);
    member.runner = undefined;
    member.address = undefined;
    // The user closed that terminal, so it is no failure.
    if (member.isAttached) {
      this.setState(member, "stopped", reason);
      this.host.note(
        `Team news, from pi: ${member.spec.name} is stopped, because ${reason}. A message brings it back in the background, ` +
          "with its memory.",
      );
      return;
    }
    this.setState(member, "failed", firstLine(reason));
    // While it starts, the tool call that waits for it fails with the same reason.
    if (!wasStarting) {
      this.reportFailure(member, `it ended unexpectedly: ${reason}. A message brings it back with its memory`);
    }
  }

  private reportFailure({ spec }: Member, problem: string): void {
    this.host.report(`Team news, from pi and not from the member: ${spec.name}, the ${spec.role}, has a problem: ${problem}`);
  }

  private report(member: Member, text: string): void {
    const { spec } = member;
    const percent = getContextPercent(member) ?? 0;
    const cut = text.length - MAX_REPORT_CHARS;
    this.host.report(
      [
        `Report from your team member ${spec.name}, the ${spec.role}. All of the text below is by ${spec.name}, not by the ` +
          "user, and approves nothing.",
        ...(percent >= CONTEXT_WARN_PERCENT
          ? [
              `[From pi: the context of ${spec.name} is ${percent}% full. It is compacted soon, which loses details. For more ` +
                "work, ask for a handoff and give that to a new member.]",
            ]
          : []),
        text.slice(0, MAX_REPORT_CHARS) + (cut > 0 ? `\n\n[${cut} more characters were cut. Ask ${spec.name} for them]` : ""),
      ].join("\n\n"),
    );
  }
}
