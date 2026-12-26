// The variable is for tests, which cannot wait that long.
export const CLOCK_MS = Number(process.env.PROMPT_QUEUE_CLOCK_MS) || 5 * 60_000;
export const COUNTDOWN_MS = Math.min(30_000, CLOCK_MS / 2);
