# Dotfiles

Every tracked file is the real one; `$HOME` links back to it. Each folder with a
`_setup.toml` is a scope, and `./_setup.py` applies it. `README.md` has the map.

- **Each reason has one home.** Why something is installed or linked the way it is: a
  comment in that scope's `_setup.toml`, 3 lines at most. Why code is the way it is: the
  header of that file, or a comment beside the line. The README holds only the map and
  the setup steps. Do not write a reason in a second place, or a comment that restates
  the key or the code next to it. An accepted risk keeps its date.
- **Setup**: `./_setup.py <scope>`. Silence means nothing changed and nothing is missing.
  After moving, renaming or deleting a linked file, run its scope, then
  `./_setup.py prune`. Never link whole a directory where an app keeps
  logins, sessions or caches.
- **Testing setup**: with `HOME` set to a temp directory and stubs for `launchctl`,
  `sudo` and `brew` first on `PATH`. A temp `HOME` alone still reaches the real launchd.
- **launchd files are the exception**: copies, never links, so an edit needs its scope
  run again. The one in `nosleep/` is owned by root and asks for a password.
- **Swift programs**: `_setup.py` builds a scope's `*.swift`. macOS ties a permission to the
  exact binary, so an edit to `keyboardlock/` costs Kubo a trip to System Settings, and one
  to `menubar/` may ask for the camera again. Collect such edits, and say so before the build.
- **`agents/` is the switch**: `shared/` reaches Claude Code and Pi, `claude/` and `pi/`
  one of them. To change who gets a thing, move it. Text in `shared/` names no tool that
  only one of them has. A skill `description` with a colon in it needs `>-` or quotes:
  Claude Code accepts it without, Pi drops the skill.
- **Links into `~/.claude` are per file or per skill**, never a whole folder: it also holds
  sessions, logins and skills from elsewhere. Skill bodies and references are read when
  used, so an edit is live at once; descriptions, instructions, the output style and MCP
  servers load at session start.
- **Pi extensions**: after a change to one, run
  `node --test agents/pi/tests/*.mjs`. It uses a fake `claude`, so it costs nothing, and does
  not notice a change in the real one. The test of the prompt queue starts the installed pi
  with a scripted model, so run it after an update of pi too.
- **April** (`agents/pi/extensions/april/`): running Pi sessions load her from this repo, so build
  a change in a git worktree and merge it once it passes. After a change to a prompt, also run
  `pi -p x --no-session --no-extensions -e agents/pi/tests/april-live.ts`: real model, ~1 min.
- **`agents/shared/mcp.json`** reaches Claude Code only through `./_setup.py claude`.
- Never name a file `CLAUDE.md` or `AGENTS.md` under `agents/`: a session in this repo
  would load it.
- **Claude Code's `settings.json` is not tracked**, deliberately. Do not bring it back.
- **Shell**: clean under `shellcheck -x $(git grep -lE '^#!/bin/' -- ':!*.md')`, and
  `set -euo pipefail` unless there is a reason not to.
- **nvim Lua layout**: `lua/kubgus/lazy/` holds plugin specs - options, keys, setup
  calls. What the config adds to one plugin goes in `lua/kubgus/extras/<plugin>/`;
  what stands on its own goes in `lua/kubgus/features/`.
- **nvim Lua**: a package's `init.lua` holds its requires and re-exports, plus at most
  minor glue such as a `setup()` that calls the submodules' setups. Logic goes in a
  module named after its job. Where it is unclear, ask.
- **Commits**: commit as you go. `type(scope): summary` - lowercase, present tense, the
  scope is the folder's name (`shell`, `nvim`, `claude`, `pi`, `shared`), or `repo`. The
  body says why.
