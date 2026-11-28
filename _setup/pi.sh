#!/bin/bash
# Pi agent: only the portable config. auth.json, sessions/ and npm/ are machine
# state and stay local.
set -euo pipefail
# shellcheck source=_setup/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

for f in settings.json models.json extensions; do
    link_file "$DOTFILES_DIR/pi/agent/$f" "$HOME/.pi/agent/$f"
done

# SearXNG reads its secret from here. Generated per machine, never tracked.
searxng_env="$DOTFILES_DIR/pi/searxng/.env"
if [ ! -e "$searxng_env" ]; then
    echo "Creating $searxng_env with a new SearXNG secret"
    (umask 077 && printf 'SEARXNG_SECRET=%s\n' "$(openssl rand -hex 32)" > "$searxng_env")
fi
