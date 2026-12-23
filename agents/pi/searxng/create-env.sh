#!/bin/bash
# Give SearXNG its secret: compose.yaml reads it from .env, which is per machine and never
# tracked. An existing one stays, so a second run does nothing.
set -euo pipefail

env_file="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.env"
[ -e "$env_file" ] && exit 0

echo "Creating $env_file with a new SearXNG secret"
(umask 077 && printf 'SEARXNG_SECRET=%s\n' "$(openssl rand -hex 32)" > "$env_file")
