import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { REX_TIMEOUT_MS } from "../config.ts";

const execFileAsync = promisify(execFile);
// A tab keeps up to about 64 MiB of scrollback, and a capture returns all of it.
const MAX_CAPTURE_BYTES = 128 * 1024 * 1024;

async function rex(args: string[], signal?: AbortSignal): Promise<string> {
  try {
    const { stdout } = await execFileAsync("rex", args, {
      signal,
      timeout: REX_TIMEOUT_MS,
      maxBuffer: MAX_CAPTURE_BYTES,
    });
    return stdout;
  } catch (err) {
    if (signal?.aborted) throw err;
    // execFile's own message repeats every argument, the whole intro included.
    const { stderr, code } = err as { stderr?: string; code?: string | number };
    throw new Error(`rex ${args[0]} failed: ${stderr?.trim() || code}`, { cause: err });
  }
}

export async function openTab(label: string, cwd: string, command: string[], signal?: AbortSignal) {
  const out = await rex(["window", "new", label, "--focus=false", "-c", cwd, "--json", "--", ...command], signal);
  const { window_id, block_ids } = JSON.parse(out) as { window_id: string; block_ids: string[] };
  return { windowId: window_id, blockId: block_ids[0] };
}

export async function closeTab(windowId: string): Promise<void> {
  await rex(["window", "close", windowId]);
}

export async function listBlocks(signal?: AbortSignal): Promise<Set<string>> {
  const out = await rex(["block", "ls", "--all", "--quiet", "--short=false", "--autostart=false"], signal);
  return new Set(out.split("\n").filter(Boolean));
}

export async function captureScreen(blockId: string, signal?: AbortSignal): Promise<string> {
  return rex(["capture", "-b", blockId, "--trim"], signal);
}

// Bracketed pastes, since a prompt box in vim NORMAL mode runs plain typed text as commands.
// Claude Code folds a paste of over 800 characters or 2 newlines, and the model then reads
// it as quoted material, not as a message. So each line is its own paste, cut when long.
function toPastes(text: string): string {
  const chunks = text.match(/[^\n]{0,399}\n|[^\n]{1,400}/gu) ?? [];
  return chunks.map((chunk) => `\x1b[200~${chunk}\x1b[201~`).join("");
}

export async function typeLine(blockId: string, text: string, signal?: AbortSignal): Promise<void> {
  // A terminal reads control characters as keys, and an escape could end the paste. Newlines stay.
  const plain = text.replace(/\t/g, "  ").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "");
  await rex(["send", "-b", blockId, "--", toPastes(plain)], signal);
  await rex(["send-key", "-b", blockId, "enter"], signal);
}
