const TARGET_KEYS = ["file_path", "path", "command", "pattern", "query", "url", "to", "description", "code"];

// "Bash: npm test": the tool and the one argument that says what it is about. Paths under cwd are relative.
export function describeTool(name: string, input: unknown, cwd: string): string {
  const args = (input ?? {}) as Record<string, unknown>;
  const target = TARGET_KEYS.map((key) => args[key]).find((value) => typeof value === "string");
  return target ? `${name}: ${target.replaceAll(`${cwd}/`, "")}` : name;
}

// The content of a tool result: text, or blocks of which only the text ones can be shown.
export function toText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as { type?: string; text?: string }[])
    .map((block) => block.text ?? `[${block.type ?? "unknown"}]`)
    .join("\n");
}
