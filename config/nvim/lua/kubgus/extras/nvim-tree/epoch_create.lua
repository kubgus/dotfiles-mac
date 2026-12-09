-- nvim-tree's create with the epoch time typed in, so the new name sorts by
-- creation and cannot collide - prompts, migrations.
local M = {}

-- nvim-tree takes no default for its prompt, so the one vim.ui.input call it
-- makes is wrapped, and the original put back whatever happens.
function M.create()
  local input = vim.ui.input
  vim.ui.input = function(input_opts, on_confirm)
    vim.ui.input = input
    input_opts.default = input_opts.default .. os.time()
    input(input_opts, on_confirm)
  end
  local ok, err = pcall(require("nvim-tree.api").fs.create)
  vim.ui.input = input
  if not ok then
    error(err, 0)
  end
end

return M
