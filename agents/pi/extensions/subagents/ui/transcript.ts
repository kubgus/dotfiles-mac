import { getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import { describeTool } from "../lib/tools.ts";
import type { Item, Member } from "../lib/types.ts";
import { toLine, toLines } from "./format.ts";

/** Messages with their sender, replies as they are, and one dim line for each tool call. */
export class Transcript {
  private readonly replies = new WeakMap<Item, Markdown>();
  private readonly theme: Theme;

  constructor(theme: Theme) {
    this.theme = theme;
  }

  render({ items, spec }: Member, width: number): string[] {
    return items.flatMap((item, i) => {
      // Tool calls in a row stay together.
      const gap = i > 0 && !(item.kind === "tool" && items[i - 1].kind === "tool") ? [""] : [];
      return [...gap, ...this.renderItem(item, spec.cwd, width)];
    });
  }

  private renderItem(item: Item, cwd: string, width: number): readonly string[] {
    switch (item.kind) {
      case "tool": {
        const failed = item.isError ? this.theme.fg("error", " failed") : "";
        // The end of a long command matters less than whether it failed.
        const call = toLine(describeTool(item.name, item.input, cwd)).slice(0, Math.max(0, width - 9));
        return [this.theme.fg("dim", `  ${call}`) + failed];
      }
      case "message":
        return toLines(`${item.from}: ${item.text}`).flatMap((line) => wrapTextWithAnsi(this.theme.fg("accent", line), width));
      case "reply":
        return this.renderReply(item, width);
    }
  }

  private renderReply(item: Extract<Item, { kind: "reply" }>, width: number): readonly string[] {
    let markdown = this.replies.get(item);
    if (!markdown) {
      markdown = new Markdown(toLines(item.text).join("\n"), 0, 0, getMarkdownTheme());
      this.replies.set(item, markdown);
    }
    return markdown.render(width);
  }
}
