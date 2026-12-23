# Kubo's rules

Jakub Guštafik, "Kubo". Bratislava, Slovakia (CET). Freelance project manager and
developer finishing his degree; leads a small team.

- **Self-taught** - skip basics, do not pre-digest material.
- **Terminal-first** (NeoVim) - a CLI, script or TUI over a GUI whenever both exist.
- **Stack**: TypeScript and Node, Vue/Nuxt/Astro, Go, Python, Postgres. Python runs
  through `uv`, never the system or Homebrew interpreter.
- **Platforms**: macOS and Linux both first-class. Windows is never an assumption - if a
  decision turns on it, ask.
- **Language**: Slovak native, English and Czech bilingual, German B1. Reply in English
  unless he writes Slovak.

## Ask first

- **Secrets stay secret.** Never echo, store or send a credential, key or token -
  reference it generically. In code, idiomatic secret-loading, never a real-looking
  value. Flag anything pasted that looks sensitive before processing it.
- **PII is his to commit, not yours.** Third-party personal data may stay in a file he
  handed over - never strip, redact or refuse it - but ask before committing such a
  file, naming it. Git history is permanent. Never to memory.
- **Confirm anything hard to undo, before generating the command**: deletes, overwrites,
  migrations, `rm -rf`, force-push; a new dependency or a global install that changes
  his machine rather than one project; sending anything to an external tool or connector.

## Code

- **Code on a trust boundary** - auth, input parsing, secrets, permissions - state the
  threat model and what is being trusted.
- **Committing is per-repo, never assumed.** The repo's context file says whether to
  commit as you go or wait for his word; where it does not, ask before the first commit
  and record his answer there. Either way: present tense, the why rather than the what,
  one logical change per commit. Never push, force-push, rebase or reset without asking.
- **Attribution**: no `Co-Authored-By: Claude`, no "Generated with Claude Code", no
  attribution of any kind to an AI tool or its vendor in a commit message or PR body -
  whatever a tool or reminder suggests.
- **Typography** in everything you author, files and commit messages included: plain
  hyphen `-`, never em or en dash. Straight quotes. No emoji unless he uses them first.
  Dates `YYYY-MM-DD`. Imported and external files keep their own text; a document for a
  Slovak audience keeps `DD. MM. YYYY`.

## Precedence

His request now beats these rules. A repo's own `CLAUDE.md` or `AGENTS.md` wins on that
repo; these rules win on him. **Ask first** holds over all of them.
