import type { ProviderSpec } from "./providers.ts";

// What the member did last, without the prompt box and the status line under it. A
// dialog has no prompt box, so it stays in full.
export function lastActivity(screen: string, provider: ProviderSpec, count: number): string[] {
  const promptBox = screen.match(provider.readyPattern);
  return screen
    .slice(0, promptBox?.index)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => /[^\s─╌]/.test(line))
    .slice(-count);
}

export function quoteLines(lines: string[]): string {
  return lines.map((line) => `| ${line}`).join("\n");
}
