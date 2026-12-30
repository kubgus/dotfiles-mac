// Settings for the voice.
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const VOICE = "af_heart";
export const TALK_KEY = "alt+m";
export const LISTENER = process.env.VOICE_LISTENER ?? join(homedir(), ".local/libexec/dotfiles-voice-listen");
export const SPEAKER = ["uv", "run", "--script", fileURLToPath(new URL("speak.py", import.meta.url)), VOICE];
export const PLAYER = "afplay";
export const LOCALES = { en: "en_US", sk: "sk_SK" };
export type Language = keyof typeof LOCALES;
// What the recognizer would write as another word. The names of the models and commands are added.
export const WORDS = ["pi", "git", "git status", "commit", "diff", "Postgres", "TypeScript", "Neovim", "Nuxt", "Astro"];
// Hands-free: how long after pi stopped talking an answer needs no wake word.
export const FOLLOW_UP_MS = 15_000;
// The room is still ringing when the player ends.
export const UNMUTE_DELAY_MS = 300;
