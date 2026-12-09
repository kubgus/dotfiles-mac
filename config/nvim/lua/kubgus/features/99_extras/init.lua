-- what this config adds to the 99 plugin: a claude provider with sessions,
-- follow-ups from a vibe's quickfix list, saved tutorials, prompts that start
-- with a reference, rules from the buffer and fidget progress. setup runs
-- before 99's own.
--
-- these reach into 99 internals, so recheck each when 99 updates:
-- - require("99.window").create_split, wrapped in tutorials
-- - _99.open_qfix_for_request, wrapped in followup, and looked up through
--   require("99") by ops/vibe and ops/search
-- - _99.__get_state().tracking and its requests' fields, polled in progress
-- - require("99.extensions.files").completion_provider, wrapped in prompt to
--   stop @file inlining
-- - _99.vibe() focuses its prompt float before it returns, which prompt
--   prefills and followup starts insert mode in
-- - a request's xid and data, which survive to open_qfix_for_request, for
--   follow-ups
-- - BaseProvider.make_request and the observer it calls, wrapped in provider
--   to queue follow-ups
-- - the prompt buffer's filetype "99", for prompt's :wq abbreviation
local followup = require("kubgus.features.99_extras.followup")
local progress = require("kubgus.features.99_extras.progress")
local prompt = require("kubgus.features.99_extras.prompt")
local rules = require("kubgus.features.99_extras.rules")
local tutorials = require("kubgus.features.99_extras.tutorials")

local M = {}

M.provider = require("kubgus.features.99_extras.provider")

M.continue_vibe = followup.continue_vibe
M.vibe_with_reference = prompt.vibe_with_reference
M.selection_rule = rules.selection
M.fix_diagnostics = rules.fix_diagnostics
M.pick_tutorial = tutorials.pick

function M.setup()
  prompt.setup()
  followup.setup()
  tutorials.setup()
  progress.setup()
end

return M
