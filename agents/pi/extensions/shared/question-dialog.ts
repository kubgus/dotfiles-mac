// The dialog for everything that needs the user's permission. What it asks about is untrusted
// text, so it shows all of it, with control characters replaced, and takes no stray key for
// an answer. A dialog that pi cannot draw, in RPC mode, is a plain select.
import {
  DynamicBorder,
  type ExtensionContext,
  getSelectListTheme,
  type KeybindingsManager,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import { type Component, type Focusable, Input, SelectList, truncateToWidth, type TUI, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import { cleanText, toLine } from "../peers/lib/text.ts";
import { type OpenPermission, offerPrompt } from "./open-prompts.ts";
import { formatDenied, type QueueOptions } from "./queued-prompt.ts";
import { TypingGuard } from "./typing-guard.ts";

export interface Question {
  /** One line, and cut if it is longer. What the user must see belongs in the detail. */
  title: string;
  detail: string;
  options: string[];
  /** The option under the cursor, if not the first one. */
  preselected?: string;
  /** The option that takes a reason from the user, if there is one. */
  reasonOption?: string;
  /** The option that changes nothing. It is preselected if the detail does not fit. */
  safeOption?: string;
  /** The tool call that needs the permission. A late yes lets the same call through, once. */
  tool?: string;
  /** An option that the user has given meanwhile and that answers this one too. It is then not shown. */
  settled?(): string | undefined;
  /** Hears what the user picks, also after the call has gone on without it. */
  onChoice?(option: string | undefined): void;
  /** What an option allows beyond this request, if it does. */
  allowsAlso?(option: string): string | undefined;
}

export interface Choice {
  /** None if the user dismissed the question, or if signal took it back. */
  option?: string;
  reason?: string;
  /** A late yes, for this one call. */
  isPass?: boolean;
}

/** For a permission that the user has to be asked for in the name of a team member. */
export type Waiting = Pick<QueueOptions<Choice>, "waitingMember" | "onUnanswered">;

function toLines(text: string): string[] {
  return cleanText(text).replaceAll("\t", "  ").split("\n");
}

// Two borders, the title, and an empty line on each side of the detail.
const FRAME_LINES = 5;
// pi's footer, the line of the prompt queue, and the panel, which is one line while a prompt is open.
const LINES_BELOW = 5;
const MIN_DETAIL_LINES = 3;
const ANSWER_KEYS = ["tui.select.up", "tui.select.down", "tui.select.confirm", "tui.select.cancel"] as const;

class QuestionDialog implements Component, Focusable {
  focused = false;
  private readonly list: SelectList;
  private readonly reason = new Input({ placeholder: "Why not?" });
  private readonly border: DynamicBorder;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly question: Question;
  private readonly keybindings: KeybindingsManager;
  private readonly guard = new TypingGuard();
  private isAskingReason = false;
  private isAllShown = true;
  private firstLine = 0;
  private pageLines = 0;
  private lineCount = 0;

  constructor(tui: TUI, theme: Theme, keybindings: KeybindingsManager, question: Question, done: (choice: Choice) => void) {
    this.tui = tui;
    this.theme = theme;
    this.keybindings = keybindings;
    this.question = question;
    this.border = new DynamicBorder((text: string) => theme.fg("warning", text));
    this.list = new SelectList(question.options.map((option) => ({ value: option, label: option })), 10, getSelectListTheme());
    if (question.preselected) this.list.setSelectedIndex(question.options.indexOf(question.preselected));
    this.list.onCancel = () => done({});
    this.list.onSelect = ({ value }) => {
      if (value === question.reasonOption) {
        this.isAskingReason = true;
      } else {
        done({ option: value });
      }
    };
    this.reason.onSubmit = (reason) => done({ option: question.reasonOption, reason });
    this.reason.onEscape = () => {
      this.isAskingReason = false;
    };
  }

  /** Time passed since the user last looked, so an enter must not approve. */
  selectSafeOption(): void {
    this.list.setSelectedIndex(this.question.options.indexOf(this.question.safeOption ?? ""));
  }

  /** pi also calls it when a dialog that covered this one has closed. */
  invalidate(): void {
    this.guard.restart();
    this.list.invalidate();
  }

  handleInput(data: string): void {
    if (this.isAskingReason) {
      this.reason.handleInput(data);
    } else if (this.isStray(data)) {
      this.guard.restart();
    } else if (data === " ") {
      const next = this.firstLine + this.pageLines;
      this.firstLine = next < this.lineCount ? next : 0;
    } else {
      this.list.handleInput(data);
    }
    this.tui.requestRender();
  }

  /** A key that answers nothing was meant for the prompt, and so is an enter right after it. */
  private isStray(data: string): boolean {
    const isAnswer = data === " " || ANSWER_KEYS.some((key) => this.keybindings.matches(data, key));
    return !isAnswer || this.guard.isActive;
  }

  /** Cuts the detail to what fits. A quick enter must not approve what is not on the screen. */
  private cutDetail(width: number, choiceLines: number): string[] {
    const room = this.tui.terminal.rows - LINES_BELOW - FRAME_LINES - choiceLines;
    const lines = toLines(this.question.detail).flatMap((line) => wrapTextWithAnsi(line, width));
    const pageLines = Math.max(MIN_DETAIL_LINES, room);
    if (pageLines !== this.pageLines || lines.length !== this.lineCount) this.firstLine = 0;
    this.pageLines = pageLines;
    this.lineCount = lines.length;
    const isAllShown = lines.length <= room;
    if (this.isAllShown && !isAllShown) this.selectSafeOption();
    this.isAllShown = isAllShown;
    return lines.slice(this.firstLine, this.firstLine + pageLines);
  }

  render(width: number): string[] {
    this.reason.focused = this.focused && this.isAskingReason;
    const choiceLines = this.isAskingReason ? this.reason.render(width).length : this.question.options.length;
    const shown = this.cutDetail(width, choiceLines);
    const last = this.firstLine + shown.length;
    const hint = `lines ${this.firstLine + 1} to ${last} of ${this.lineCount}, space shows the next`;
    return [
      ...this.border.render(width),
      truncateToWidth(this.theme.bold(toLine(this.question.title)), width, "…"),
      "",
      ...shown,
      shown.length < this.lineCount ? truncateToWidth(this.theme.fg("warning", hint), width, "…") : "",
      ...(this.isAskingReason ? this.reason.render(width) : this.list.render(width)),
      ...this.border.render(width),
    ];
  }
}

/**
 * Its yes is the preselected option, or the only one there is. With several, as in a dialog that a
 * team member passes on, the first can allow far more than the request, so there is none. Nor for another word than yes: it
 * can be an answer to a question that a member passes on.
 */
function toOpenPermission(question: Question, choose: (option: string) => void): OpenPermission {
  const { title, detail, options, preselected, safeOption, reasonOption, allowsAlso } = question;
  const others = options.filter((option) => option !== safeOption && option !== reasonOption);
  const yes = preselected ?? (others.length === 1 ? others[0] : undefined);
  const isPlain = yes !== undefined && /^(yes|allow)$/i.test(yes);
  const canApprove = safeOption !== undefined && isPlain && yes !== safeOption && !allowsAlso?.(yes);
  return {
    kind: "permission",
    title: toLine(title),
    detail: toLine(detail),
    ...(canApprove ? { approve: () => choose(yes) } : {}),
    ...(safeOption !== undefined ? { deny: () => choose(safeOption) } : {}),
  };
}

function toRequest({ tool, title, detail }: Question): string {
  return cleanText(`${tool ?? title}: ${detail}`);
}

/** The error for a tool call that the user said no to. */
export function toDenial(question: Question): Error {
  return new Error(formatDenied(toRequest(question)));
}

function toQueueOptions(question: Question, signal?: AbortSignal): QueueOptions<Choice> {
  const { tool, title, detail, safeOption, reasonOption, allowsAlso } = question;
  return {
    request: toRequest(question),
    key: JSON.stringify([tool, title, detail]),
    signal,
    describe: ({ option } = {}) => {
      const isNo = !option || !safeOption || option === safeOption || option === reasonOption;
      return isNo ? { verdict: "denied" } : { verdict: "allowed", also: allowsAlso?.(option) };
    },
    ...(tool ? { pass: { tool, toReplay: (choice) => ({ ...choice, isPass: true }) } } : {}),
  };
}

export async function askInDialog(
  { ui, mode }: ExtensionContext,
  question: Question,
  signal?: AbortSignal,
  waiting: Waiting = {},
): Promise<Choice> {
  if (signal?.aborted) return {};
  if (mode !== "tui") {
    const option = await ui.select(`${question.title}\n${question.detail}`, question.options, { signal });
    question.onChoice?.(option);
    return { option };
  }
  let dialog: QuestionDialog | undefined;
  let isLate = false;
  let close = () => {};
  // The dialog can outlive the call, and then the signal of the call must not close it.
  let isCallOpen = true;
  const queue: QueueOptions<Choice> = {
    ...toQueueOptions(question, signal),
    ...waiting,
    onUnanswered: () => {
      isLate = true;
      dialog?.selectSafeOption();
      waiting.onUnanswered?.();
    },
  };
  const blocked = { kind: "permission" as const, message: toLine(question.title) };
  try {
    const choice = await ui.custom<Choice | undefined>(
      (tui, theme, keybindings, done) => {
        let withdraw = () => {};
        const finish = (choice: Choice) => {
          withdraw();
          done(choice);
        };
        close = () => finish({});
        if (isCallOpen) signal?.addEventListener("abort", close, { once: true });
        const answer = (choice: Choice) => {
          question.onChoice?.(choice.option);
          finish(choice);
        };
        dialog = new QuestionDialog(tui, theme, keybindings, question, answer);
        if (isLate) dialog.selectSafeOption();
        const settled = question.settled?.();
        if (settled) answer({ option: settled });
        else withdraw = offerPrompt(toOpenPermission(question, (option) => answer({ option })));
        return dialog;
      },
      { blocked, queue } as { blocked: typeof blocked },
    );
    // Taken back before it was on the screen.
    return choice ?? {};
  } finally {
    isCallOpen = false;
    signal?.removeEventListener("abort", close);
  }
}
