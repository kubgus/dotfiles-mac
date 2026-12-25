#!/bin/bash
# Give Claude Code the MCP servers in ../shared/mcp.json. It keeps its own list in
# ~/.claude.json, next to its state, so that file cannot be a link. A server that leaves
# the shared list stays there until `claude mcp remove -s user <name>`.
set -euo pipefail

shared="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../shared" && pwd)/mcp.json"
state="${CLAUDE_CONFIG_DIR:-$HOME}/.claude.json"

command -v claude >/dev/null || exit 0

while read -r name; do
    # Without the keys that only Pi knows, which its /mcp writes: Claude Code drops them.
    want="$(jq -cS --arg name "$name" '.mcpServers[$name] | del(.enabled, .exposure, .toolExposure)' "$shared")"
    have=""
    [ -f "$state" ] && have="$(jq -cS --arg name "$name" '.mcpServers[$name] // {} | if .env == {} then del(.env) else . end' "$state")"
    [ "$have" = "$want" ] && continue
    echo "Giving Claude Code the MCP server $name"
    claude mcp remove -s user "$name" >/dev/null 2>&1 || true
    claude mcp add-json -s user "$name" "$want" >/dev/null
done < <(jq -r '.mcpServers | keys[]' "$shared")
