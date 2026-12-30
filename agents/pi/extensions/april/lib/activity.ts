// What a session has been doing, a line for each step, for April to look at.
//
// Trust boundary: the lines go to a hosted model. They hold what was asked, what the agent said and
// which tools it called, never what a tool returned: that is where the contents of files are. A
// call can still carry a secret, so what looks like one is hidden, which catches the usual forms only.

const MAX_LINES = 30;
const MAX_CHARS = 200;

const SECRETS = [
  /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}|\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{16,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAKIA[A-Z0-9]{16}/g,
  /(\b(?:bearer|basic)\s+)[A-Za-z0-9._~+\/=-]{8,}/gi,
  /((?:token|secret|passw(?:or)?d|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s"']{4,}/gi,
  /(:\/\/[^\s/:@]+:)[^\s/@]+(?=@)/g,
];

export function toActivity(who: string, text: string): string {
  let line = text.replace(/\s+/g, " ").trim();
  for (const secret of SECRETS) line = line.replace(secret, (_, keep) => `${typeof keep === "string" ? keep : ""}[hidden]`);
  return `${who}: ${line.length > MAX_CHARS ? `${line.slice(0, MAX_CHARS)}...` : line}`;
}

/** The argument that says most: a command, a path, else all of them. */
export function describeCall(name: string, args: unknown): string {
  const given = (args ?? {}) as Record<string, unknown>;
  const main = [given.command, given.path, given.code, given.query, given.url].find((value) => typeof value === "string");
  return toActivity(name, typeof main === "string" ? main : JSON.stringify(given));
}

export class Activity {
  lines: string[] = [];

  add(line: string): void {
    this.lines = [...this.lines, line].slice(-MAX_LINES);
  }
}
