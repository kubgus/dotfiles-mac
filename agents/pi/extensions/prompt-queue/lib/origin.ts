// Which tool call opens a prompt: pi does not tell ctx.ui. A handler of tool_execution_start runs
// right before the call and in the same async context, so what it enters there is still set when
// the tool asks. That gets lost behind an async handler of an extension that loaded earlier, so
// this one has to load first: see "extensions" in settings.json. pi prepares the direct calls of
// one message in turn before it runs them all, so there the context only tells the batch.
import { AsyncLocalStorage } from "node:async_hooks";

interface Batch {
  /** All that belong to it, also those that ended. */
  size: number;
  running: number;
}

interface Call {
  id: string;
  name: string;
  args: unknown;
  parent?: Call;
  batch: Batch;
}

/** The parents are the calls that made this one, such as the script it is in. */
export interface ToolCall {
  name: string;
  args: unknown;
  parentIds: string[];
}

function listParents({ parent }: Call): string[] {
  return parent ? [parent.id, ...listParents(parent)] : [];
}

export class Origin {
  private readonly storage = new AsyncLocalStorage<Call>();
  private readonly running = new Map<string, Call>();

  onStart(event: { toolCallId: string; toolName: string; args: unknown; parentToolCallId?: string }): void {
    const parent = event.parentToolCallId ? this.running.get(event.parentToolCallId) : undefined;
    const direct = parent ? undefined : [...this.running.values()].find((call) => !call.parent);
    const batch = direct?.batch ?? { size: 0, running: 0 };
    const call = { id: event.toolCallId, name: event.toolName, args: event.args, parent, batch };
    batch.size += 1;
    batch.running += 1;
    this.running.set(call.id, call);
    this.storage.enterWith(call);
  }

  onEnd(id: string): void {
    const call = this.running.get(id);
    if (!call) return;
    call.batch.running -= 1;
    this.running.delete(id);
  }

  /** Undefined if no tool call asks: a command, or something that outlived its call. */
  get current(): ToolCall | undefined {
    const call = this.storage.getStore();
    if (!call || call.batch.running === 0) return undefined;
    if (call.parent && !this.running.has(call.id)) return undefined;
    const isShared = !call.parent && call.batch.size > 1;
    const { name, args } = isShared ? { name: "a tool", args: undefined } : call;
    return { name, args, parentIds: listParents(call) };
  }
}
