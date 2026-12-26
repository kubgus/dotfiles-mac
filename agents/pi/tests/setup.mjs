// Lets node load the extensions as they are, with pi's own packages, and gives the tests a
// home of their own: no real session is listed, and the fake claude comes first on PATH.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
function findPiPackage() {
  const name = "node_modules/@earendil-works/pi-coding-agent";
  let dir = realpathSync(execFileSync("/bin/sh", ["-c", "command -v pi"], { encoding: "utf8" }).trim());
  while (dir !== dirname(dir)) {
    dir = dirname(dir);
    // npm puts it next to the binary, Homebrew under libexec.
    const found = [dir, join(dir, name), join(dir, "libexec/lib", name)].find((path) => existsSync(join(path, "dist/index.js")));
    if (found) return found;
  }
  throw new Error("pi is on PATH, but its package was not found");
}
const packages = findPiPackage();

registerHooks({
  resolve(specifier, context, next) {
    if (!/^(@earendil-works\/|typebox)/.test(specifier)) return next(specifier, context);
    if (specifier === "@earendil-works/pi-coding-agent") {
      return next(pathToFileURL(join(packages, "dist/index.js")).href, context);
    }
    return next(specifier, { ...context, parentURL: pathToFileURL(join(packages, "dist/index.js")).href });
  },
});

export const home = realpathSync(mkdtempSync(join(tmpdir(), "pi-tests-")));
process.env.CLAUDE_CONFIG_DIR = join(home, "claude");
process.env.PI_CODING_AGENT_DIR = join(home, "pi");
process.env.PATH = `${join(here, "fake")}:${process.env.PATH}`;
mkdirSync(join(home, "claude/sessions"), { recursive: true });
process.on("exit", () => rmSync(home, { recursive: true, force: true }));

// Another checkout can be tested too, for example to see a test fail without its fix.
export const extensions = process.env.EXTENSIONS_DIR ?? join(here, "../extensions");
export const load = (path) => import(pathToFileURL(join(extensions, path)).href);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(check, what, ms = 5000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(20);
  }
  throw new Error(`not within ${ms} ms: ${what}`);
}
