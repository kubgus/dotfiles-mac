#!/bin/bash
# The launchd daemon that re-enables sleep when bin/nosleep dies or freezes.
#
# Copied, unlike everything else here: it runs as root, so a link into the repo would let
# anything running as the user become root. After an edit in launchdaemons/, run this
# again.
# sudo asks for a password only when there is something to install.
set -euo pipefail
# shellcheck source=_setup/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

label="com.kubgus.nosleep-watchdog"
plist="/Library/LaunchDaemons/$label.plist"
is_changed=""

install_as_root() {
    local src="$1" dest="$2" mode="$3"
    if cmp -s "$src" "$dest"; then
        return 0
    fi
    echo "Installing $dest"
    sudo mkdir -p "$(dirname "$dest")"
    sudo install -o root -g wheel -m "$mode" "$src" "$dest"
    is_changed=1
}

is_loaded() {
    launchctl print "system/$label" >/dev/null 2>&1
}

install_as_root "$DOTFILES_DIR/launchdaemons/nosleep-watchdog" \
    "/Library/PrivilegedHelperTools/nosleep-watchdog" 755
install_as_root "$DOTFILES_DIR/launchdaemons/$label.plist" "$plist" 644

if [[ -n "$is_changed" ]] && is_loaded; then
    sudo launchctl bootout "system/$label"
fi
if ! is_loaded; then
    echo "Loading $label"
    sudo launchctl bootstrap system "$plist"
fi
