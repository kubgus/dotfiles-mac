// Settings for April.
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const FOLDER = process.env.APRIL_FOLDER ?? join(homedir(), ".pi/agent/april");
export const LISTENER = process.env.APRIL_LISTENER ?? join(homedir(), ".local/libexec/dotfiles-april");
export const SPEAKER = ["uv", "run", "--script", fileURLToPath(new URL("speak.py", import.meta.url)), "af_heart"];
export const PLAYER = "afplay";
// Played when April hears its name. Undefined for silence.
export const CHIME: string[] | undefined = ["-v", "0.3", "/System/Library/Sounds/Pop.aiff"];
// Decides fast what happens with the words: the newest of these. Not used while a session runs a
// local model.
export const FAST_MODELS = { provider: "anthropic", id: /^claude-haiku-(\d+)-(\d{1,2})$/ };
export const LOCAL_PROVIDER = "llama.cpp";
export const FAST_TIMEOUT_MS = 3_000;
// The user has probably finished after this. An answer to a question gets more time to think.
export const SETTLE_MS = 500;
export const SETTLE_ANSWER_MS = 900;
// How long an answer to April needs no name.
export const EXPECT_MS = 12_000;
// The room still rings when the player ends.
export const ECHO_MS = 150;
export const LOCALES = { en: "en_US", sk: "sk_SK" };
export type Language = keyof typeof LOCALES;
// What the recognizer would write as another word. The names of the models and folders are added.
export const WORDS = ["approve", "deny", "git", "git status", "commit", "diff", "Postgres", "TypeScript", "Neovim", "Nuxt", "Astro"];
