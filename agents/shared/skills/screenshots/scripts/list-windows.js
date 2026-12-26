// Print the id, size and title of each window of one app, for `screencapture -l ID`.
// Usage: osascript -l JavaScript list-windows.js "App Name"
//
// Asks for the app name, so that the titles of his other windows stay out of the context.
ObjC.import("CoreGraphics");

function run(argv) {
  if (argv.length !== 1) {
    throw new Error('usage: list-windows.js "App Name"');
  }
  const app = argv[0].toLowerCase();
  const options = $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements;
  const info = ObjC.castRefToObject($.CGWindowListCopyWindowInfo(options, $.kCGNullWindowID));
  // Layer 0 is normal windows, without menus and overlays.
  const windows = ObjC.deepUnwrap(info).filter(
    (w) => w.kCGWindowLayer === 0 && w.kCGWindowOwnerName.toLowerCase() === app,
  );
  if (windows.length === 0) {
    throw new Error(`no window of "${argv[0]}" on the current Space`);
  }
  return windows
    .map((w) => {
      const { Width, Height } = w.kCGWindowBounds;
      return [w.kCGWindowNumber, `${Width}x${Height}`, w.kCGWindowName ?? ""].join("\t");
    })
    .join("\n");
}
