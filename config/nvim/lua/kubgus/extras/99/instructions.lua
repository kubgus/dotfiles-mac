-- the instructions this config adds to 99's own, as claude reads them. the
-- modules that send them say how they are sent.
local M = {}

-- the rule of an ask. it adds to the vibe instructions and contradicts none:
-- the output rules stay
M.ask = [[
This <Prompt> is a question, so to implement it is to answer it, with no change to the project's files.
The NOTES are the answer, each on the location it is about, the direct answer first.]]

-- the prompt of a diagnostics fix, before the reference
M.diagnostics = "Fix the LSP diagnostics listed in <diagnostics>. Change only what the fixes need."

-- in the system prompt of every request, not only a vibe's. 99 reads only
-- TEMP_FILE and drops claude's reply, so a question asked the usual way would
-- reach no one. a vibe's location lines go to the quickfix list, where a
-- follow-up answers in the same session
M.headless = [[
This run is non-interactive: no person reads your reply, and no one can answer
while you work. Where your instructions say to ask first, do not take that
action. Write the question into TEMP_FILE in the form the output rules allow:
as the NOTES of a location line, as a comment above the unchanged selection, or
as the tutorial. The person reads location lines and can answer in a later turn
of this session, so put a question on the line it concerns, and do not guess
the answer.]]

return M
