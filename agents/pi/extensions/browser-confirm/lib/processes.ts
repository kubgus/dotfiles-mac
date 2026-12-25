import { execFile } from "node:child_process";
import { promisify } from "node:util";

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
// Where Playwright installs its browsers.
const BROWSER_COMMAND = /\/ms-playwright\/[^/]+\//;

/** Whether a Playwright browser runs below this pi, so another session's does not count. */
export async function isBrowserRunning(): Promise<boolean> {
  // The process list, because a window that the user closes by hand reports to no one.
  const { stdout } = await promisify(execFile)("ps", ["-axo", "pid=,ppid=,command="], { maxBuffer: MAX_OUTPUT_BYTES });
  const parents = new Map<number, number>();
  const browsers: number[] = [];
  for (const line of stdout.split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    parents.set(pid, Number(match[2]));
    if (BROWSER_COMMAND.test(match[3])) browsers.push(pid);
  }
  return browsers.some((browser) => {
    let pid: number | undefined = browser;
    while (pid && pid !== process.pid) pid = parents.get(pid);
    return pid === process.pid;
  });
}
