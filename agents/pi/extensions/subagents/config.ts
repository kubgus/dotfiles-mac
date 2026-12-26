// Settings for the subagents.
export const START_TIMEOUT_MS = 30_000;
export const START_POLL_MS = 200;
export const STOP_GRACE_MS = 3_000;
export const ATTACHED_POLL_MS = 2_000;
// Shorter, because the user can quit right after a /clear.
export const OPEN_POLL_MS = 300;
// How long /team waits for the tool call that runs, before it takes the member out of its turn.
export const STEP_GRACE_MS = 10_000;
export const STEP_POLL_MS = 50;
// Claude Code and pi take two presses of Ctrl+C to quit, and the first one ends the turn.
export const QUIT_WINDOW_MS = 3_000;
export const PANEL_TICK_MS = 1_000;
// A dialog opens while the user may be typing, and an enter meant for the prompt would allow.
export const DIALOG_GUARD_MS = 700;
export const MAX_REPORT_CHARS = 20_000;
// A command can be a whole file, and subagent_list puts the activity into the lead's context.
export const MAX_ACTIVITY_CHARS = 200;
export const CONTEXT_WARN_PERCENT = 70;
export const CONTEXT_HIGH_PERCENT = 85;
// Where a member compacts. The models take up to 1M tokens, but every turn reads all of it
// again. Claude Code accepts no less than 100k here.
export const MAX_CONTEXT_TOKENS = 200_000;
// Labels the tab after each turn of the lead: see ui/program-status.ts.
export const VERDICT_MODEL = { provider: "anthropic", id: "claude-haiku-5-5" };
export const VERDICT_TIMEOUT_MS = 6_000;
// Members run in parallel, and the local server keeps one model loaded.
export const LOCAL_PROVIDERS = ["llama.cpp"];
// Claude Code and pi take the same levels, and lower one that the model lacks.
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
