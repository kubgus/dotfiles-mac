-- what this config adds to the 99 plugin: claude and claudeswitch providers
-- with sessions, pickers for the provider, model and effort, follow-ups from
-- a vibe's quickfix list, a history picker, prompts that start with a
-- reference, a diagnostics fix and fidget progress. setup runs before
-- 99's own.
--
-- these reach into 99 internals, so recheck each when 99 updates:
-- - require("99.window").create_split, wrapped in tutorials
-- - require("99.state.tracking").setup and its serialize_counts, called in
--   history to keep more requests, and tracking:successful(), listed there
-- - require("99.utils").write_file_json_safe, which 99 uses only for its
--   history file, replaced in history to close the file
-- - _99.open_qfix_for_request, wrapped in followup, and looked up through
--   require("99") by ops/vibe and ops/search
-- - _99.__get_state().tracking and its requests' fields, polled in progress
-- - require("99.extensions.files").completion_provider, wrapped in prompt to
--   stop @file inlining
-- - _99.vibe() focuses its prompt float before it returns, which prompt
--   prefills and followup starts insert mode in
-- - a request's xid and data, which survive to open_qfix_for_request, for
--   follow-ups
-- - BaseProvider.make_request and the observer it calls, wrapped in
--   providers/claude to queue follow-ups
-- - _99.set_provider resetting the model, which switchers undoes
-- - the prompt buffer's filetype "99", for prompt's :wq abbreviation
local diagnostics = require("kubgus.extras.99.diagnostics")
local followup = require("kubgus.extras.99.followup")
local history = require("kubgus.extras.99.history")
local progress = require("kubgus.extras.99.progress")
local prompt = require("kubgus.extras.99.prompt")
local switchers = require("kubgus.extras.99.switchers")
local tutorials = require("kubgus.extras.99.tutorials")

local M = {}

M.providers = {
  claude = require("kubgus.extras.99.providers.claude"),
  claudeswitch = require("kubgus.extras.99.providers.claudeswitch"),
}

M.pick_provider = switchers.pick_provider
M.pick_model = switchers.pick_model
M.pick_effort = switchers.pick_effort
M.continue_vibe = followup.continue_vibe
M.vibe_with_reference = prompt.vibe_with_reference
M.tutorial_with_reference = prompt.tutorial_with_reference
M.fix_diagnostics = diagnostics.fix
M.keep_history = history.keep
M.pick_history = history.pick

function M.setup()
  prompt.setup()
  history.setup()
  followup.setup()
  tutorials.setup()
  progress.setup()
end

return M
