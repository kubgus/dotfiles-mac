---
name: message-pi
description: >-
  Message a pi session on this machine, or find out which ones are open. ListAgents does
  not show them. Use for "tell pi", "ask the pi session", "which pi sessions are open".
---

# Message a pi session

1. List the open ones: `cat ~/.pi/agent/peers/*.json`. Each has an `id`, `cwd`, `status`, an
   `address`, and a `name` if it was given one. If no file matches, none is open.
2. Pick by name or directory. If more than one fits, ask Kubo which he means.
3. Call SendMessage with `to` set to the whole `address`, `uds:` included. A name fails.

An answer arrives as a message of its own, so do not poll for it. Kubo confirms every
message that pi sends, so it can take a while or never come.
