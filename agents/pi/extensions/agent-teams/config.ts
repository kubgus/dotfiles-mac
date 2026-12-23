// Settings for the agent teams.
export const REX_TIMEOUT_MS = 10_000;
export const READY_TIMEOUT_MS = 30_000;
export const READY_POLL_MS = 300;
export const STATUS_LINES = 12;
export const MAX_MEMBERS = 8;
// `claude --effort` and `agy --effort` take the same levels. Claude Code lowers a level
// that the model lacks to its highest, and a CLAUDE_CODE_EFFORT_LEVEL in the member's
// environment wins over the flag.
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export const DASHBOARD_POLL_MS = 2_000;
