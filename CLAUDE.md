# Dotfiles

Every tracked file is the real one; `$HOME` links back to it. `README.md` holds the why -
read it before changing the layout, a setup domain or how the plugin loads.

- **Personal setup is chosen per session**: kubgus mode, the `bin/claudeswitch`
  default, loads `claude/operator.md` as an appended system prompt and
  `claude/kubgus/` with `--plugin-dir`. Nothing personal is linked into `~/.claude`;
  do not link it back.
- **`claude/kubgus/`** is the `kubgus` plugin, read in place - no install, no version
  bump. Skill bodies and references are read when used, so an edit is live at once.
  Skill descriptions, the output style, `operator.md`, hooks and `.mcp.json` load at
  session start; a new session picks them up.
- Never name a file `CLAUDE.md` under `claude/`: a session in this repo would load it.
- **`settings.json` is not tracked**, deliberately. Do not bring it back.
- **Setup**: `./_setup.sh <domain>`. Silence means nothing changed. After moving or
  renaming a linked file, run its domain so the link follows - setup never prunes.
- **`launchdaemons/` is the exception**: root-owned copies in `/Library`, never links.
  An edit needs `./_setup.sh launchdaemons`, which asks for a password.
- **Shell**: `shellcheck`-clean, checked with the command in the README.
- **nvim Lua layout**: `lua/kubgus/lazy/` holds plugin specs - options, keys, setup
  calls. What the config adds to one plugin goes in `lua/kubgus/extras/<plugin>/`;
  what stands on its own goes in `lua/kubgus/features/`.
- **nvim Lua**: a package's `init.lua` holds its requires and re-exports, plus at most
  minor glue such as a `setup()` that calls the submodules' setups. Logic goes in a
  module named after its job. Where it is unclear, ask.
- **Commits**: commit as you go. `type(scope): summary` - lowercase, present tense,
  scope the top-level area (`claude`, `bin`, `config`, `shell`). The body says why.
- **The README is part of the change.** Layout, a new domain or a new non-obvious reason
  goes into it in the same commit.
