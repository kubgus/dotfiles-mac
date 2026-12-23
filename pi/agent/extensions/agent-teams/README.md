# agent-teams

Lets the model in pi start a named team of coding agents and watch them. Each member is
an interactive Claude Code session in its own Rex tab, so the user can open a tab, read
along, answer a dialog or take over.

The orchestrating model does three things:

1. picks the model for the team,
2. passes on the user's request,
3. introduces the team: names, roles and goals.

The extension does the rest: it opens the tabs, writes each member's introduction,
hands out the task, relays messages and reports status.

## Tools

| Tool | What it does |
|---|---|
| `team_create` | Opens one tab per member, waits until all are ready, then sends the task. If one fails, it closes them all. |
| `team_status` | Name, role, goal, whether the member is alive, and the last 12 lines above its prompt box. |
| `team_send` | Types a message into a member's tab, prefixed with `Orchestrator:`. |
| `team_stop` | Closes one member's tab, or all of them. |

The user has `/teams`: a table of name, role, goal and last activity that refreshes every
two seconds until escape.

Teams are recorded in `~/.pi/agent/agent-teams/teams.json`, so a restarted pi still
knows them. That file is machine state and is not in the repo. pi sees only the teams
started in its own directory. When a session starts, teams with no open tab are dropped.

## Files

- `index.ts` - the trust boundary and the wiring
- `config.ts` - timeouts and limits
- `tools/`, `commands/` - one file per tool, and `/teams`
- `lib/teams.ts` - create, inspect, message and stop
- `lib/providers.ts` - the provider registry
- `lib/rex.ts`, `lib/screen.ts`, `lib/state.ts` - the Rex commands, reading a screen, the state file

## Why it is built this way

Checked on 2026-12-23 with Claude Code 2.1.356 and pi 1.10.0.

- **Members start through `claudeswitch last --mode operator --`**, as nvim's 99 does.
  They run as the last picked account and count against its limits. There is no picker,
  `operator.md` is loaded, and the plugin and the connectors are not. The introduction
  goes in with `--append-system-prompt`, which adds to `operator.md`.
- **A `❯` on the screen does not mean ready.** The folder trust, permission and question
  dialogs mark their options with it, so a message plus enter would accept one. Only the
  prompt box has its `❯` right under a rule. `readyPattern` matches that, and both
  `team_create` and `team_send` type nothing until it does.
- **A dialog is the user's to answer.** `team_status` reports it, and `team_send` refuses.
- **An untrusted folder fails.** `team_create` gives up after 30 seconds and returns the
  trust dialog's text. Run `claudeswitch` in that folder once and accept it, then try again.
- **Names are addresses.** `claude --name` is what `ListAgents` shows and `SendMessage`
  takes, so a name must be unique among all open members. The tab title adds the role:
  `Bob the Developer`.
- **Nothing asks before a team starts.** What a member may do unasked is decided by the
  permission mode in Claude Code's own settings, which the members inherit.

## Adding a provider

Add one object to `PROVIDERS` in `lib/providers.ts`, and its id to the `provider`
description in `tools/team-create.ts`:

| Field | Meaning |
|---|---|
| `id`, `label` | The name the model passes, and the name in errors. |
| `binary` | Must be on `PATH`, or `team_create` refuses. |
| `argvFor` | The arguments after the binary, with the introduction in them. |
| `readyPattern` | Matches where the prompt box starts, and matches no dialog. Capture the dialogs with `rex capture` and check. |
| `nativeMessaging` | Whether members can message each other. If not, the orchestrator is told to relay. |
| `introFor` | The introduction. `introduce()` writes the shared part and takes the lines on communication. |

`antigravity` is in the registry, but its CLI (`agy`) is not installed here. Its flags come from
the [CLI reference](https://antigravity.google/docs/cli/reference/) and its
`readyPattern` is a guess, so check both before the first use.

Claude Code on another vendor's model needs `ANTHROPIC_BASE_URL` and
`ANTHROPIC_AUTH_TOKEN`. Do not pass the token with `rex window new --env`: Rex saves
those values with the terminal. Not tried yet.
