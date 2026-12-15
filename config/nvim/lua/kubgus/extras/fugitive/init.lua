-- what this config adds to fugitive: a file diffed against a compare base,
-- the files changed against it in a quickfix list, where Haiku describes each
-- one visited, and a picker for that base, which is main until a commit is picked.
local base_picker = require("kubgus.extras.fugitive.base_picker")
local main_changes = require("kubgus.extras.fugitive.main_changes")
local main_diff = require("kubgus.extras.fugitive.main_diff")

local M = {}

M.diff_against_main = main_diff.diff_against_main
M.list_main_changes = main_changes.list
M.pick_base = base_picker.pick

return M
