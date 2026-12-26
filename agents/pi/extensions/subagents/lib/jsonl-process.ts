import { spawn } from "node:child_process";

import { STOP_GRACE_MS } from "../config.ts";

const STDERR_TAIL_CHARS = 1_000;

export interface JsonlProcess {
  pid: number | undefined;
  write(record: unknown): void;
  stop(): Promise<void>;
}

export interface JsonlHandlers {
  onRecord(record: unknown): void;
  onExit(reason: string): void;
}

// A child that talks in lines of JSON. When pi dies, its stdin closes and it ends too.
export function startJsonl(command: string, args: string[], cwd: string, handlers: JsonlHandlers): JsonlProcess {
  const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "";
  let stderr = "";

  function keepForExit(text: string): void {
    stderr = (stderr + text).slice(-STDERR_TAIL_CHARS);
  }

  function readLine(line: string): void {
    // A warning that a hook or a library printed. It must not end the lead.
    if (!line.startsWith("{")) {
      keepForExit(`${line}\n`);
      return;
    }
    handlers.onRecord(JSON.parse(line));
  }

  // Not readline: it also splits on U+2028, which is valid inside a JSON string.
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop() ?? "";
    lines.filter(Boolean).forEach(readLine);
  });
  child.stderr.setEncoding("utf8").on("data", keepForExit);
  // A write to a child that just ended. Its exit says why.
  child.stdin.on("error", () => {});

  const exited = new Promise<void>((resolve) => {
    child.once("error", (err) => {
      handlers.onExit(err.message);
      resolve();
    });
    child.once("close", (code, signal) => {
      handlers.onExit([`${command} ended with ${signal ?? `code ${code}`}`, stderr.trim()].filter(Boolean).join(": "));
      resolve();
    });
  });

  return {
    pid: child.pid,
    write: (record) => child.stdin.write(`${JSON.stringify(record)}\n`),
    stop: async () => {
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE_MS);
      await exited;
      clearTimeout(timer);
    },
  };
}
