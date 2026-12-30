// The dialogs on the screen, for an extension that can answer them in another way than by keys.
// A dialog offers what it asks and how to answer it, and knows nothing of who takes the offer:
// without a reader nothing happens. On globalThis, because each extension has its own copy of
// this module.
//
// Trust boundary: title, detail and options are untrusted text, and approve() allows what the
// dialog asks about. Only an input of the user may lead to it, never the model or a tool.

export interface OpenPermission {
  kind: "permission";
  /** One line each, without control characters. */
  title: string;
  detail: string;
  /** Allows this one request and nothing beyond it. None if the dialog has no such yes. */
  approve?(): void;
  /** None if the dialog has no option that changes nothing. */
  deny?(): void;
}

export interface OpenQuestion {
  kind: "question";
  /** The question that waits now. */
  read(): { title: string; options: string[]; isMulti: boolean };
  /**
   * Answers it with options by index, or with the user's own words. Neither leaves it to the
   * agent. True if that was the last one.
   */
  answer(picked: number[], note?: string): boolean;
  cancel(): void;
}

export type OpenPrompt = OpenPermission | OpenQuestion;

interface Registry {
  prompts: OpenPrompt[];
  onChange?(): void;
}

const REGISTRY = Symbol.for("prompts.open");

function getRegistry(): Registry {
  const holder = globalThis as { [REGISTRY]?: Registry };
  holder[REGISTRY] ??= { prompts: [] };
  return holder[REGISTRY];
}

/** Call the result when the dialog closes. */
export function offerPrompt(prompt: OpenPrompt): () => void {
  const registry = getRegistry();
  registry.prompts.push(prompt);
  registry.onChange?.();
  return () => {
    registry.prompts = registry.prompts.filter((other) => other !== prompt);
    registry.onChange?.();
  };
}

/** The one on top. */
export function findPrompt(): OpenPrompt | undefined {
  return getRegistry().prompts.at(-1);
}

/** Hears when a dialog opens or closes. */
export function watchPrompts(onChange: (() => void) | undefined): void {
  getRegistry().onChange = onChange;
}
