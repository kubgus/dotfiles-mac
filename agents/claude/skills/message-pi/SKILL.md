---
name: message-pi
description: >-
  Message a pi session on this machine, or find out which ones are open. ListAgents does
  not show them. Use for "tell pi", "ask the pi session", "which pi sessions are open".
---

# Message a pi session

1. List the open ones. Each has an `id`, `cwd`, `status`, an `address`, and a `name` if it was
   given one. No output means that none is open.

   ```sh
   find ~/.pi/agent/peers -name '*.json' | while read -r f; do kill -0 "$(basename "$f" .json)" 2>/dev/null && cat "$f" && echo; done
   ```

2. Pick by name or directory. If more than one fits, ask Kubo which he means.
3. Call SendMessage with `to` set to the whole `address`, `uds:` included. A name fails.

An answer arrives as a message of its own, so do not poll for it.
