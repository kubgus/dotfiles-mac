---
name: shell-scripts
description: Kubo's conventions for writing, reviewing or fixing a shell script - bash or zsh, a one-off, a dotfiles helper, or anything on his PATH. Use for "write a script", "make this a script", "add a command", "automate this", "wrap this in a shell script", "fix this bash", or any edit to a .sh file. Covers strict mode, shellcheck, symlink-safe paths and macOS/Linux portability.
---

# Shell scripts

## Always

- `set -euo pipefail`, immediately after the header comment.
- `shellcheck`-clean. Every disable is inline and says why: `# shellcheck disable=SC2034`.
- Quote everything - `"$var"`, and `"${var:-}"` when it may be unset. `local` at the top
  of a function.
- Quiet on success. A script that prints nothing found nothing to do.
- `--help` lists the real flags, not a summary of them.
- A header comment saying why the file exists, in prose.

Three standing exceptions to strict mode, each stated in a comment where it applies:

| Case | Use | Why |
|---|---|---|
| Hook handler | `set -uo pipefail` | It must never fail the tool call that invoked it. |
| `/bin/sh` script | `set -eu` | `pipefail` is not POSIX. |
| Sourced library | none | Shell options set in a sourced file change the caller. |

## Anchoring paths

Scripts get symlinked onto `PATH`. Resolve the whole chain before anchoring anything, and
never rely on the working directory. `readlink -f` and `realpath` are GNU-only:

    _src="${BASH_SOURCE[0]}"
    while [ -L "$_src" ]; do
        _dir="$(cd -P "$(dirname "$_src")" && pwd)"
        _src="$(readlink "$_src")"
        case "$_src" in /*) ;; *) _src="$_dir/$_src" ;; esac
    done
    ROOT="$(cd -P "$(dirname "$_src")" && pwd)"
    unset _src _dir

## Portability

BSD against GNU is where portability actually breaks:

| Trap | What bites |
|---|---|
| `sed -i` | BSD requires an argument: `sed -i ''`. Write through a temp file instead. |
| `readlink -f`, `realpath` | GNU-only. Walk the chain, as above. |
| `date`, `stat`, `mktemp` | Different flags entirely. Check before reaching for one. |
| `timeout(1)` | Does not exist on macOS. |
| `grep -P` | Not in BSD grep. |
| Terminal writes in `/bin/bash` | macOS ships bash 3.2, where a background child that exits during a blocked write fails it with EINTR, and `set -e` ends the script. A long-running script adds `\|\| true` to each. |
| Unicode filenames | macOS hands back many names decomposed (NFD); Linux keeps the bytes it got. Normalise both sides to NFC before comparing, or a Slovak name matches nothing. |

## Idempotency

Compare, act, print - and only on a difference. A second run says nothing.

    set_thing() {
        local key="$1" want="$2" have
        have="$(read_current "$key" || true)"
        [ "$have" = "$want" ] && return 0
        echo "Setting $key -> $want"
        write_it "$key" "$want"
    }
