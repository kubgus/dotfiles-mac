-- what this config adds to nvim-tree: a right-aligned line count on each row,
-- and a create that types the epoch time in.
local epoch_create = require("kubgus.extras.nvim-tree.epoch_create")

local M = {}

M.line_counts = require("kubgus.extras.nvim-tree.line_counts")
M.create_with_epoch = epoch_create.create

return M
