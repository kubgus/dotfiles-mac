// April's own conversation: a small fast model with a memory and a few tools, the same one for all
// sessions. It hears the user and what the agents answer, speaks, and acts in the sessions.
//
// Trust boundary: what an agent wrote can carry a planted text, and April acts as the user. So
// she acts only in a turn of the user, never in one about news from a session, and what an agent
// wrote is marked as such. She cannot decide a permission: see dialog.ts. That a planted text is
// still in her memory at the next turn of the user is accepted (2026-12-30): she has to read the
// agents, code tells the user where each message went, and a note for good needs their word for it.
import type { AssistantMessage, AssistantMessageEvent, Context, Message, Tool, ToolCall } from "@earendil-works/pi-ai";

const MAX_STEPS = 5;
// Without a word of the model for this long, it counts as gone.
const PATIENCE_MS = 8_000;
// Of what she remembers. The oldest goes first.
const MAX_MEMORY_CHARS = 60_000;

export interface MindHost {
  stream(context: Context, signal: AbortSignal): AsyncIterable<AssistantMessageEvent>;
  tools: Tool[];
  describeSelf(): string;
  /** What is going on in the sessions now. Not remembered, because it is new each time. */
  describeNow(): string;
  /** Returns what the model reads. "again" lets it go on with that. */
  /** calls: all of the same answer, with this one among them. */
  act(call: ToolCall, calls: ToolCall[]): Promise<{ text: string; isError?: boolean; again?: boolean }>;
  say(sentence: string): void;
  remember(messages: Message[]): void;
}

export interface Thought {
  content: string;
  /** What she remembers in place of the content. */
  memo?: string;
  /** She may do something. Only for what the user said. */
  canAct: boolean;
  signal: AbortSignal;
  /** Nothing is said, done or remembered before it, and nothing at all if it is false. It never fails. */
  isReady: Promise<boolean>;
}

export interface Outcome {
  said: string;
  /** Names of the tools that ran without an error. */
  done: string[];
  error?: Error;
}

/** Cuts a stream into sentences, so that the first one is spoken while the rest is written. */
class Sentences {
  private rest = "";

  take(delta: string): string[] {
    this.rest += delta;
    const parts = this.rest.split(/(?<=[.!?])\s+|\n+/);
    this.rest = parts.pop() ?? "";
    return parts.filter((part) => part.trim());
  }

  end(): string[] {
    const last = this.rest.trim();
    this.rest = "";
    return last ? [last] : [];
  }
}

interface Result {
  text: string;
  isError?: boolean;
  again?: boolean;
}

function toResult(call: ToolCall, { text, isError = false }: Result): Message {
  const content = [{ type: "text" as const, text }];
  return { role: "toolResult", toolCallId: call.id, toolName: call.name, content, isError, timestamp: Date.now() };
}

const toUser = (content: string): Message => ({ role: "user", content, timestamp: Date.now() });

/** Fails if the stream says nothing for too long. */
async function* watch(stream: AsyncIterable<AssistantMessageEvent>): AsyncGenerator<AssistantMessageEvent> {
  const events = stream[Symbol.asyncIterator]();
  while (true) {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("the model does not answer")), PATIENCE_MS);
    });
    try {
      const next = await Promise.race([events.next(), late]);
      if (next.done) return;
      yield next.value;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** The oldest go, up to something that was said to her: a tool result cannot stand first. */
export function trim(messages: Message[], maxChars = MAX_MEMORY_CHARS): Message[] {
  const sizes = messages.map((message) => JSON.stringify(message.content).length);
  let size = sizes.reduce((sum, n) => sum + n, 0);
  let start = 0;
  while (size > maxChars && start < messages.length - 1) {
    size -= sizes[start];
    start += 1;
  }
  while (start > 0 && start < messages.length && messages[start].role !== "user") start += 1;
  return messages.slice(start);
}

// Her way to say nothing: a model has to answer something.
const NOTHING = /^[\s.\-]*$/;

export class Mind {
  private readonly host: MindHost;
  private messages: Message[];

  constructor(host: MindHost, messages: Message[]) {
    this.host = host;
    this.messages = messages;
  }

  async think(thought: Thought): Promise<Outcome> {
    const outcome: Outcome = { said: "", done: [] };
    try {
      for (let step = 0; step < MAX_STEPS; step += 1) {
        if (!(await this.takeStep(thought, outcome, step === 0))) break;
      }
    } catch (error) {
      if (!thought.signal.aborted) outcome.error = error as Error;
    }
    return outcome;
  }

  /** Something that she should know, with nothing to say to it. */
  note(text: string): void {
    this.keep(toUser(text));
  }

  private keep(...added: Message[]): void {
    this.messages = trim([...this.messages, ...added]);
    this.host.remember(this.messages);
  }

  /** One answer of the model, and what it wants to do. True if she has to go on. */
  private async takeStep(thought: Thought, outcome: Outcome, isFirst: boolean): Promise<boolean> {
    const { content, memo = content, canAct, signal, isReady } = thought;
    const now = `${this.host.describeNow()}\n\n${isFirst ? content : "(Go on from what your tools gave you. What they did is done, so do not do it again.)"}`;
    const context = { systemPrompt: this.host.describeSelf(), tools: this.host.tools, messages: [...this.messages, toUser(now)] };
    // From here on the words count, whatever happens to the answer.
    const isWanted = isFirst ? isReady.then((isIt) => (isIt && this.keep(toUser(memo)), isIt)) : Promise.resolve(true);
    const reply = await this.listen(context, signal, isWanted, outcome);
    if (!reply) return false;
    const calls = reply.content.filter((part) => part.type === "toolCall");
    const isCut = signal.aborted;
    // Of an answer that was cut short, only what she has said is left, and none of its acts.
    if (isCut) {
      this.keep({ ...reply, content: reply.content.filter((part) => part.type === "text"), stopReason: "stop" });
      this.note("(The user cut you off there. Nothing was sent or done in this answer.)");
      return false;
    }
    let mustGoOn = false;
    // Remembered in one go: nothing may come between a call and its result.
    const results: Message[] = [];
    for (const call of calls) {
      const result = await this.run(call, calls, canAct, signal);
      if (!result.isError) outcome.done.push(call.name);
      mustGoOn ||= result.again === true || result.isError === true;
      results.push(toResult(call, result));
    }
    this.keep(reply, ...results);
    return mustGoOn && !signal.aborted;
  }

  private async run(call: ToolCall, calls: ToolCall[], canAct: boolean, signal: AbortSignal): Promise<Result> {
    if (signal.aborted) return { text: "Not done: the user cut you off before.", isError: true };
    if (!canAct) return { text: "Not done: this is news, and only the user can ask for something. Just tell them.", isError: true };
    return this.host.act(call, calls);
  }

  /** Speaks while the answer comes. Undefined if it is not wanted, or was stopped before a word of it. */
  private async listen(context: Context, signal: AbortSignal, isWanted: Promise<boolean>, outcome: Outcome): Promise<AssistantMessage | undefined> {
    const cutter = new Sentences();
    const waiting: string[] = [];
    const spoken: string[] = [];
    let isOpen = false;
    const speak = (parts: string[]) => {
      for (const part of parts.filter((text) => !NOTHING.test(text))) {
        if (!isOpen) {
          waiting.push(part);
        } else if (!signal.aborted) {
          spoken.push(part);
          outcome.said = `${outcome.said} ${part}`.trim();
          this.host.say(part);
        }
      }
    };
    // What she has ready before the user has finished waits.
    const opening = isWanted.then((isIt) => {
      isOpen = isIt;
      if (isOpen) speak(waiting.splice(0));
    });
    let partial: AssistantMessage | undefined;
    let whole: AssistantMessage | undefined;
    try {
      for await (const event of watch(this.host.stream(context, signal))) {
        if (signal.aborted) break;
        if (event.type === "error") throw new Error(event.error.errorMessage ?? "the model failed");
        if (event.type === "text_delta") speak(cutter.take(event.delta));
        if (event.type === "text_end") speak(cutter.end());
        if (event.type === "done") whole = event.message;
        else partial = event.partial;
      }
    } finally {
      await opening;
    }
    if (!isOpen) return undefined;
    if (!signal.aborted) return whole;
    if (!partial) return undefined;
    return { ...partial, content: [{ type: "text", text: spoken.join(" ") || "(nothing yet)" }], stopReason: "stop" };
  }
}
