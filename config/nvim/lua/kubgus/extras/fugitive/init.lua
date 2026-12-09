-- what this config adds to fugitive: a file diffed against main, and the
-- files changed against main in a quickfix list with Haiku's descriptions.
local main_changes = require("kubgus.extras.fugitive.main_changes")
local main_diff = require("kubgus.extras.fugitive.main_diff")

local M = {}

M.diff_against_main = main_diff.diff_against_main
M.list_main_changes = main_changes.list

return M
