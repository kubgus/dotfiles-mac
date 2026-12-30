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
// Decides fast what happens with the words: the newest of these. Not used while any session runs a
// local model.
export const FAST_MODELS = { provider: "anthropic", id: /^claude-haiku-(\d+)-(\d{1,2})$/ };
export const LOCAL_PROVIDER = "llama.cpp";
export const FAST_TIMEOUT_MS = 3_000;
// After this much silence the fast model gets the words, and "stop" counts.
export const SETTLE_MS = 500;
// After this much the user has finished. Until then more words undo what was decided. The words
// come about 0.35 s after they are said, so for the user it is that much longer.
export const FINISHED_MS = 1_700;
// How long an answer to April needs no name.
export const EXPECT_MS = 12_000;
// The room still rings when the player ends.
export const ECHO_MS = 150;
export const LOCALES = { en: "en_US", sk: "sk_SK" };
export type Language = keyof typeof LOCALES;
// What the recognizer would write as another word. The names of the models are added.
export const WORDS = ["approve", "deny", "git", "git status", "commit", "diff", "Postgres", "TypeScript", "Neovim", "Nuxt", "Astro"];
