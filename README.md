# Dotfiles

macOS configuration, one folder per scope. Every file here is the real one, and what
lives in `$HOME` links back to it, so an edit in the repo is live. Each scope has a
`_setup.toml` that says what it needs, what it links and what is left to do by hand, and
`_setup.py` applies them.

## A new Mac

1. Install [Homebrew](https://brew.sh), which brings Apple's command line tools and git.
   Run the `brew shellenv` line that its installer prints, then `brew install uv`.
2. Add an SSH key to GitHub, then
   `git clone --recurse-submodules git@github.com:kubgus/dotfiles-mac ~/Dotfiles`. Rex and the
   Playwright MCP server expect that folder.
3. Run `./_setup.py`. It links the core scopes and prints one `brew install` line for
   the packages they miss. Run that line and open a new shell.
4. Run `./_setup.py macos` for the preferences, and `brew bundle --file=apps/Brewfile` for
   the apps. Then add the optional scopes you want by name, such as `./_setup.py pi`. Each
   brings the scopes it needs. `--all` takes every one.
5. Run `./_setup.py check`. It changes nothing, and lists what is missing and the steps
   only you can do: logins, clones, model weights, app settings.
6. Run `./_setup.py` once more. It starts the background jobs that waited for something
   missing, and prints nothing when everything is in place.

From then on `./_setup.py` alone covers the core scopes and the optional ones this Mac
has.

## Map

| Folder | What it is | Needs |
|---|---|---|
| `shell/` | zsh profile, settings of git and uv, general commands in `~/Bin` | - |
| `apps/` * | the apps and command line tools of this Mac, as a Brewfile | - |
| `macos/` * | macOS preferences and system shortcuts; run by name, never on its own | - |
| `rex/` | the Rex terminal: keys, sessions, theme | - |
| `agents/claude/` | Claude Code: what only it gets, and the links to what it shares | `shell` |
| `nvim/` | Neovim | `claude` |
| `llama/` * | the llama.cpp router and its model presets | `shell` |
| `agents/pi/` * | Pi: settings, extensions, the SearXNG behind its web search | `claude`, `llama` |
| `nosleep/` * | keeps the Mac awake with the lid shut, and a root watchdog for it | `shell` |
| `keyboardlock/` * | blocks the keyboard and the trackpad for cleaning; the only one with Accessibility | - |
| `menubar/` * | menu bar cup: keep awake, app switcher, starts the keyboard lock | `nosleep`, `keyboardlock` |
| `musicremote/` * | controls Music from a phone | `shell` |
| `airplay/` * | mirroring to a TV is optimized for the Mac | - |
| `games/` * | downloads games from Epic and Steam | `shell` |
| `agents/pi/april/` * | the ear of April, the voice of Pi: microphone and dictation | `pi` |
| `agents/shared/` | what Claude Code and Pi both get; linked by them, not a scope | |
| `agents/vendor/` | other people's repos as submodules: `caveman`, `playwright-mcp`; not a scope | |
| `.archive/` | retired files at their old path, loaded by nothing: `claudeswitch`, `clauderestore`, the `speak` skill, notification hooks, Rex's travel session | |

\* optional: left out until you name it once.

- **Claude Code is the hub.** nvim (99, commit messages, diff descriptions) and Pi's
  subagents start it too, without its MCP servers and output style, on the same account.
- **`~/.zprofile.d/`** is where a scope adds to the shell: `shell/zprofile` loads each
  `profile.zsh` that a scope links there.
- **`menubar/`** starts `nosleep`, and stops one that runs in a terminal.

## What Claude Code and Pi get

The folder decides. To change who gets a thing, move it, then run `./_setup.py claude pi`
and `./_setup.py prune`. An edit to anything linked is live in the next session.

| In `agents/` | Claude Code | Pi |
|---|---|---|
| `shared/instructions.md` | `~/.claude/rules/shared.md` | `~/.pi/agent/AGENTS.md` |
| `shared/skills/` | `~/.claude/skills/` | `~/.agents/skills/` |
| `shared/prompts/` | `/wrap`, `/reyjam-apply-comments`; `labeled` as the output style | `/wrap`, `/reyjam-apply-comments`, `/labeled` |
| `shared/mcp.json` | copied into `~/.claude.json` by the setup | `~/.pi/agent/mcp.json` |
| `claude/` | its own skills, status line | - |
| `pi/` | - | settings, extensions |
| `vendor/caveman` | a plugin; its mode starts with `/caveman` | - |

- **Another agent**: link `shared/instructions.md` to where it reads global instructions.
- **Only in this repo**: `snapshot-mac`, which updates `apps/` and `macos/` from this Mac. The
  file is in `.agents/skills/`, where Pi reads it, and linked from `.claude/skills/`.
- **Only in `~/Documents/Workspaces`**: `whatsapp`, `scouting-teepee` and
  `calendar-reminders` are real files in its `.agents/skills/`, where Pi reads them, and
  links in its `.claude/skills/`. They are not in this repo, so a new Mac needs them copied.
  A git repo inside that folder does not see them.
- **Not decided here**: Claude Code's own `settings.json`, the skill that Rex installs for
  both, and the skills and connectors of the claude.ai account.

## Changing things

- **Edit a file**: nothing to run, unless launchd reads it. Those are copies, so run the
  scope again.
- **Add a command**: put it in the `bin/` of its scope, executable, and run the scope.
- **Install an app or change a setting**: ask for the `snapshot-mac` skill, or run
  `brew bundle dump --force --file=apps/Brewfile` and `macos/apply.py --save`.
- **Add a scope**: a folder with a `_setup.toml`. `./_setup.py --help` has the format.
- **Update a submodule**: check out the new version in it and commit. For `playwright-mcp`,
  copy the versions it pins into `agents/vendor/package.json`, run `npm install` there, then
  `npm ci` and `npx playwright-core install chromium`.
  After a `git pull`, run `git submodule update --init`.
- **Move or delete a file**: run its scope, then `./_setup.py prune`, which removes links
  into this repo that no scope claims.
- **Find a reason**: `_setup.toml` says why a scope is installed the way it is, and the
  header of a file why it works the way it does.
