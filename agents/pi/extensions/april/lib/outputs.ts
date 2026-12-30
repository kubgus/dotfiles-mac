// Where the Mac plays its sound, music included. April's voice goes there too.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { toLine } from "../../peers/lib/text.ts";
import { LISTENER } from "../config.ts";
import type { Output } from "./types.ts";

const run = promisify(execFile);

export async function listOutputs(): Promise<Output[]> {
  const { stdout } = await run(LISTENER, ["--outputs"]);
  const { outputs } = JSON.parse(stdout) as { outputs: Output[] };
  // What could look like more than a name to the fast model stays out.
  return outputs.filter(({ name }) => name === toLine(name) && !name.includes("|"));
}

export async function useOutput(name: string): Promise<void> {
  await run(LISTENER, ["--output", name]);
}
