// The quit guard in the installed pi, in a real terminal: it takes handlers that pi promises to
// nobody, so a new version of pi has to pass this.
import assert from "node:assert/strict";
import { test } from "node:test";

import { sleep, until } from "./setup.mjs";
import { missing, startPi } from "./tui/pi.mjs";

const KEYS = { "ctrl+c": "\x03", "ctrl+d": "\x04" };
// As the Kitty protocol reports a key that is held down.
const HELD = { "ctrl+c": "\x1b[99;5:2u", "ctrl+d": "\x1b[100;5:2u" };

test("the quit guard in a real terminal", { skip: missing }, async (t) => {
  for (const [name, key] of Object.entries(KEYS)) {
    await t.test(`${name} ends pi only the second time`, async () => {
      const pi = await startPi(["hello"], {});
      let hasEnded = false;
      pi.closed.then(() => (hasEnded = true));
      try {
        await pi.call(1);
        await pi.press(key);
        await pi.see(`Press ${name} again to exit`);
        // Past the wait, a key counts as the first one again.
        await sleep(2500);
        assert.doesNotMatch(pi.screen(), /again to exit/);
        await pi.press(key);
        await pi.see(`Press ${name} again to exit`);
        await pi.press(HELD[name], HELD[name]);
        assert.match(pi.screen(), /again to exit/, "a held key is one press");
        // Another key in between calls it off.
        pi.type("x");
        await until(() => !pi.screen().includes("again to exit"), "the end of the warning", 1000);
        pi.type("\x7f");
        await sleep(100);
        await pi.press(key);
        await pi.see(`Press ${name} again to exit`);
        assert.equal(hasEnded, false);
        pi.type(key);
        await until(() => hasEnded, "the end of pi", 10_000);
      } finally {
        await pi.stop();
      }
    });
  }
});
