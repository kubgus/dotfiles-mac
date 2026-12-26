// What a script can hide from its model: Promise.allSettled, or a catch, swallows the error of a
// prompt without an answer. So the result of each call around the one that asked says it too,
// unless the error is already in there.
import type { ToolResultEvent } from "@earendil-works/pi-coding-agent";

interface Notice {
  error: string;
  text: string;
}

export class Notices {
  private readonly byCall = new Map<string, Notice[]>();

  add(callIds: string[], notice: Notice): void {
    callIds.forEach((id) => this.byCall.set(id, [...(this.byCall.get(id) ?? []), notice]));
  }

  /** The content with the notices, or undefined if there is nothing to add. */
  takeInto({ toolCallId, content }: Pick<ToolResultEvent, "toolCallId" | "content">): ToolResultEvent["content"] | undefined {
    const notices = this.byCall.get(toolCallId) ?? [];
    this.byCall.delete(toolCallId);
    const shown = content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
    const hidden = notices.filter(({ error }) => !shown.includes(error));
    if (hidden.length === 0) return undefined;
    return [...content, ...hidden.map(({ text }) => ({ type: "text" as const, text: `[note from pi] ${text}` }))];
  }
}
