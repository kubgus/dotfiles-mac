import { getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import { describeTool } from "../lib/tools.ts";
import type { Item } from "../lib/types.ts";
import { toLine, toLines } from "./format.ts";

const SENDER_NAMES: Record<string, string> = { User: "You", Lead: "Lead" };

function indent(lines: readonly string[]): string[] {
  return lines.map((line) => `  ${line}`);
}

function renderTool(item: Extract<Item, { kind: "tool" }>, theme: Theme, width: number, isExpanded: boolean): string[] {
  const isDone = item.result !== undefined;
  const mark = item.isError ? theme.fg("error", "x") : isDone ? theme.fg("success", "✓") : theme.fg("muted", "…");
  const title = `${mark} ${theme.fg("muted", toLine(describeTool(item.name, item.input)))}`;
  if (!isExpanded) return [truncateToWidth(title, width, "…")];
  const body = [...toLines(JSON.stringify(item.input, null, 2) ?? ""), "", ...toLines(item.result ?? "(still running)")];
  const wrapped = body.flatMap((line) => wrapTextWithAnsi(theme.fg("dim", line), width - 2));
  return [truncateToWidth(title, width, "…"), ...indent(wrapped)];
}

export class Transcript {
  private readonly replies = new WeakMap<Item, Markdown>();
  private readonly theme: Theme;

  constructor(theme: Theme) {
    this.theme = theme;
  }

  render(items: Item[], width: number, isExpanded: boolean): string[] {
    return items.flatMap((item) => {
      switch (item.kind) {
        case "tool":
          return renderTool(item, this.theme, width, isExpanded);
        case "reply":
          return ["", ...this.renderReply(item, width), ""];
        case "message": {
          const sender = this.theme.fg("accent", `${SENDER_NAMES[item.from] ?? toLine(item.from)}:`);
          return ["", sender, ...indent(toLines(item.text).flatMap((line) => wrapTextWithAnsi(line, width - 2))), ""];
        }
      }
    });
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
