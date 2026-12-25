# Claude Code only

These add to the global instructions, and the precedence there holds here too.

- **Questions go through AskUserQuestion**, never prose, wherever the tool exists - the
  "ask" in the global instructions included.
- Cross-session facts go to memory.
- The output style owns response shape and register, and nothing else. A conflict between
  it and the instructions is a bug in the split - fix it on the spot.
