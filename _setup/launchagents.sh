#!/bin/bash
# User launchd agents: the llama.cpp router that serves local models.
#
# Copied, not linked, like launchdaemons/: launchd may skip a symlinked plist at login,
# and an edit is not live until the agent reloads anyway, so run this after one.
set -euo pipefail
# shellcheck source=_setup/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

domain="gui/$(id -u)"

for src in "$DOTFILES_DIR"/launchagents/*.plist; do
    label="$(basename "$src" .plist)"
    dest="$HOME/Library/LaunchAgents/$label.plist"

    if ! cmp -s "$src" "$dest"; then
        echo "Installing $dest"
        mkdir -p "$(dirname "$dest")"
        install -m 644 "$src" "$dest"
        if launchctl print "$domain/$label" >/dev/null 2>&1; then
            launchctl bootout "$domain/$label"
        fi
    fi

    if ! launchctl print "$domain/$label" >/dev/null 2>&1; then
        echo "Loading $label"
        launchctl bootstrap "$domain" "$dest"
    fi
done
