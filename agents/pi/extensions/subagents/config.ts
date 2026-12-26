// Settings for the subagents.
export const START_TIMEOUT_MS = 30_000;
export const START_POLL_MS = 200;
export const STOP_GRACE_MS = 3_000;
export const ADOPTED_POLL_MS = 2_000;
export const PANEL_TICK_MS = 1_000;
// A dialog opens while the user may be typing, and an enter meant for the prompt would allow.
export const DIALOG_GUARD_MS = 700;
export const MAX_REPORT_CHARS = 20_000;
export const MAX_RESULT_CHARS = 10_000;
export const MAX_ITEMS = 1_000;
export const CONTEXT_WARN_PERCENT = 70;
export const CONTEXT_HIGH_PERCENT = 85;
// Members run in parallel, and the local server keeps one model loaded.
export const LOCAL_PROVIDERS = ["llama.cpp"];
// Claude Code and pi take the same levels, and lower one that the model lacks.
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
