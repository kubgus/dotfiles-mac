// Settings for April.
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { getAgentDir } from "@earendil-works/pi-coding-agent";

// In the folder of this pi, so that one with another folder, as in a test, has another April.
export const FOLDER = process.env.APRIL_FOLDER ?? join(getAgentDir(), "april");
export const LISTENER = process.env.APRIL_LISTENER ?? join(homedir(), ".local/libexec/dotfiles-april");
export const SPEAKER = process.env.APRIL_SPEAKER
  ? [process.env.APRIL_SPEAKER]
  : ["uv", "run", "--script", fileURLToPath(new URL("speak.py", import.meta.url)), "af_heart"];
export const PLAYER = process.env.APRIL_PLAYER ?? "afplay";
// Played when April hears its name. Undefined for silence.
export const CHIME: string[] | undefined = ["-v", "0.3", "/System/Library/Sounds/Pop.aiff"];
// Decides fast what happens with the words: the newest of these. Not used while any session runs a
// local model.
export const FAST_MODELS = { provider: "anthropic", id: /^claude-haiku-(\d+)-(\d{1,2})$/ };
export const LOCAL_PROVIDER = "llama.cpp";
export const FAST_TIMEOUT_MS = 6_000;
// After this much silence April thinks about the words, and "stop" counts.
export const SETTLE_MS = 500;
// After this much silence a sentence counts as finished, and she says and does what she has ready.
// The second is for one that sounds as if more has to come. The words come about 0.35 s after they
// are said, so for the user it is that much longer.
export const DONE_MS = 2_200;
export const MORE_MS = 5_500;
// How long an answer to April needs no name.
export const EXPECT_MS = 20_000;
// The room still rings when the player ends.
export const ECHO_MS = 150;
export const LOCALES = { en: "en_US", sk: "sk_SK" };
export type Language = keyof typeof LOCALES;
// What the recognizer would write as another word. The names of the models are added.
export const WORDS = ["approve", "deny", "git", "git status", "commit", "diff", "Postgres", "TypeScript", "Neovim", "Nuxt", "Astro"];
