// No single key ends pi: ctrl+c and ctrl+d both have to come twice, and the first says so in red.
// pi has no hook for this, so this takes the editor's handlers after pi has wired them.
//
// Known gaps: until the session has started, pi's own keys apply. A terminal without the Kitty
// keyboard protocol sends a held key as many presses, so holding it there still ends pi.
import { CustomEditor, type ExtensionAPI, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, isKeyRepeat, matchesKey, parseKey } from "@earendil-works/pi-tui";

const CONFIRM_MS = 2000;
const WIDGET = "quit-guard";

type QuitKey = "ctrl+c" | "ctrl+d";

export default function (pi: ExtensionAPI) {
  let timer: NodeJS.Timeout | undefined;
  let armedKey: QuitKey | undefined;

  const disarm = (ui: ExtensionUIContext) => {
    clearTimeout(timer);
    armedKey = undefined;
    ui.setWidget(WIDGET, undefined);
  };

  const confirmQuit = (ui: ExtensionUIContext, key: QuitKey, quit: () => void) => {
    if (armedKey === key) {
      disarm(ui);
      quit();
      return;
    }
    clearTimeout(timer);
    armedKey = key;
    ui.setWidget(WIDGET, (_tui, theme) => {
      const text = theme.fg("error", `Press ${key} again to exit`);
      return { render: () => [text], invalidate() {} };
    });
    timer = setTimeout(() => disarm(ui), CONFIRM_MS);
  };

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    const { ui } = ctx;
    let editor: CustomEditor | undefined;
    ui.setEditorComponent((tui, theme, keybindings) => {
      editor = new CustomEditor(tui, theme, keybindings, { embedWorkingStatus: true });
      return editor;
    });
    if (!editor) return;
    const quit = editor.onCtrlD;
    if (!quit) {
      ui.notify("quit-guard: this pi wires its editor differently, so one key can end it", "error");
      return;
    }
    ui.onTerminalInput((data) => {
      if (!armedKey || isKeyRelease(data)) return;
      if (matchesKey(data, armedKey)) {
        return isKeyRepeat(data) ? { consume: true } : undefined;
      }
      // A mouse or focus report is no key, and leaves the warning alone.
      if (parseKey(data)) disarm(ui);
    });
    editor.onCtrlD = () => confirmQuit(ui, "ctrl+d", quit);
    editor.actionHandlers.set("app.clear", () => {
      // The first ctrl+c still clears the editor, as it does without this.
      ui.setEditorText("");
      confirmQuit(ui, "ctrl+c", quit);
    });
  });

  pi.on("session_shutdown", () => clearTimeout(timer));
}
