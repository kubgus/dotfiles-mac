---
name: screenshots
description: >-
  Show Kubo the visible result of your work as an image in the conversation, without being asked. Use for every change he could see on a screen - a web page or component, styling, CSS, layout, a theme, a chart or diagram, a generated or edited image, a native macOS app window. Read it twice in such a task: before the first edit, because a "before" picture cannot be taken later, and again before you report done. Also for "show me", "screenshot", "how does it look", "before and after". Not for a document or HTML page he opens himself, terminal output, or a change with nothing to see.
---

# Screenshots

He judges visible work by looking at it. Put the picture in the conversation, so that he
does not have to open the app to know what you did.

## When

- **Once per finished piece of work**, not once per iteration. Shots you take to check
  yourself along the way are yours; keep them few.
- **Before and after, when the difference is the point**: a redesign, a visual bug, a moved
  or restyled element. Take the "before" ahead of the first edit. Something new gets only
  the result. Forgot the "before"? Show the result and say so - never stash or check out
  his work to recreate it.
- **Not for documents and HTML deliverables**: he opens those himself. Only when he asks.
- **One to three images.** More only when he asked to compare variants.

## Take it

Save to a directory from `mktemp -d`, never into the repo.

**Web, chart, SVG, local HTML** - headless, so no window opens in front of him:

```sh
pw="$HOME/Dotfiles/agents/vendor/node_modules/playwright-core"
node "$pw/cli.js" screenshot --viewport-size=1280,800 --wait-for-selector=main \
  http://localhost:3000 "$dir/after.png"
```

A local file needs a full `file://` URL. `--color-scheme=dark` and
`--device="Pixel 7"` cover the usual variants; the iPhone presets need WebKit, which is not
installed.

**One component, or a state behind a click** - a throwaway script beside the images:

```js
// node shot.cjs URL OUT.png
const { chromium } = require(process.env.HOME + "/Dotfiles/agents/vendor/node_modules/playwright-core");
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    await page.goto(process.argv[2]);
    await page.getByRole("button", { name: "Menu" }).click();
    await page.locator("nav").screenshot({ path: process.argv[3] });
  } finally {
    await browser.close();
  }
})();
```

A page behind a login: read the `browsing` skill, and take the shot in that browser.

**A native macOS window** - that window only, never the whole screen. It has to be visible
on the current Space. The script is in this skill's folder:

```sh
osascript -l JavaScript scripts/list-windows.js "App Name"   # id, size, title
screencapture -x -o -l ID "$dir/after.png"
```

**An image you generated or edited** is already the picture.

## Frame it

It is drawn small: about 70 columns wide in one harness, a thumbnail in the other. Crop to
the part that changed, with enough around it to place it. A full-page shot is unreadable at
that size. "Before" and "after" share the viewport, the state and the crop.

Use test data. A shot must not show a credential, or personal data the task does not need.

## Show it

An image reaches him only as the output of a tool call. A path, or `![](...)` in a reply,
draws nothing.

1. Open the file with the tool that reads files; it returns images as images. Called from
   inside a script, the script has to output the image, or it is lost.
2. **Look at it first as a check.** Blank, unstyled, still loading, an error page, the wrong
   state: fix that and take it again. Never present a shot that contradicts your report.
3. "Before" first, then "after", as the last calls ahead of the reply, so that they sit next
   to it.
4. In the reply, one line on what to look at, and the path for full size. Do not describe
   what the picture already shows.

If you are a subagent, he does not see your images: put the paths in your report. When a
subagent reports paths, show them yourself.

Cannot take one - the app does not start, no permission, not on a Mac? Say so in one line.
Do not describe how it probably looks.
