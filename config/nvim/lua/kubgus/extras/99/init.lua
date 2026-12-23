-- what this config adds to the 99 plugin: claude and claudeswitch providers
-- with sessions, pickers for the provider, model and effort, follow-ups from
-- a vibe's quickfix list, marking those lists finished, a history picker,
-- prompts that start with a reference, a diagnostics fix, questions
-- answered in the quickfix list and fidget progress. setup runs before 99's
-- own.
--
-- vibes/ holds the vibes with instructions of their own, one file each, and
-- each sets its label, at most as wide as history's type column.
--
-- these reach into 99 internals, so recheck each when 99 updates:
-- - require("99.window").create_split, wrapped in tutorials
-- - require("99.state.tracking").setup and its serialize_counts, called in
--   history_store to keep more requests, and tracking:successful(), listed
--   in history
-- - require("99.utils").write_file_json_safe, which 99 uses only for its
--   history file, replaced in history_store to merge and close the file
-- - tracking.history, tracking.id_to_request, request:serialize() and
--   require("99.prompt").deserialize, which history_store uses to move
--   entries between 99's memory, the file and the trash, and followup uses
--   to take a reply out of 99's memory
-- - State:tmp_dir() and require("99.utils").named_tmp_file, which
--   history_store uses to find the history file
-- - _99.open_qfix_for_request, replaced in followup, and looked up through
--   require("99") by ops/vibe and ops/search
-- - _99.__get_state().tracking and its requests' fields, polled in progress
-- - require("99.extensions.files").completion_provider, wrapped in prompt to
--   stop @file inlining
-- - _99.vibe() and _99.tutorial() focus their prompt float before they return,
--   which prompt prefills, followup starts insert mode in and ask retitles
-- - a request's xid and data, which survive to open_qfix_for_request, for
--   follow-ups, and its user_prompt, which followup shows at the top of the list
-- - a request's data being saved whole, which keeps finished_at, the finished
--   mark, and the label from labels, and tracking.id_to_request, which finds
--   the request behind a list
-- - _99.vibe() returning the request's xid, which followup and vibes/ use
-- - BaseProvider.make_request and the observer it calls, wrapped in
--   providers/claude to queue follow-ups
-- - _99.set_provider resetting the model, which switchers undoes
-- - the prompt buffer's filetype "99", for prompt's :wq abbreviation
local finished = require("kubgus.extras.99.finished")
local followup = require("kubgus.extras.99.followup")
local history = require("kubgus.extras.99.history")
local history_store = require("kubgus.extras.99.history_store")
local progress = require("kubgus.extras.99.progress")
local prompt = require("kubgus.extras.99.prompt")
local switchers = require("kubgus.extras.99.switchers")
local tutorials = require("kubgus.extras.99.tutorials")
local ask = require("kubgus.extras.99.vibes.ask")
local diagnostics = require("kubgus.extras.99.vibes.diagnostics")

local M = {}

M.providers = {
  claude = require("kubgus.extras.99.providers.claude"),
  claudeswitch = require("kubgus.extras.99.providers.claudeswitch"),
}

M.pick_provider = switchers.pick_provider
M.pick_model = switchers.pick_model
M.pick_effort = switchers.pick_effort
M.continue_vibe = followup.continue_vibe
M.continue_vibe_with_reference = followup.continue_vibe_with_reference
M.vibe_with_reference = prompt.vibe_with_reference
M.tutorial_with_reference = prompt.tutorial_with_reference
M.ask = ask.ask
M.ask_with_reference = ask.ask_with_reference
M.fix_diagnostics = diagnostics.fix
M.toggle_finished = finished.toggle_list
M.keep_history = history_store.keep
M.pick_history = history.pick

function M.setup()
  prompt.setup()
  history_store.setup()
  followup.setup()
  finished.setup()
  tutorials.setup()
  progress.setup()
end

return M
