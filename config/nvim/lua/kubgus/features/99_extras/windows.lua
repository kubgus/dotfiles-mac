-- 99 opens its windows from the current one, and a :vsplit or :copen from a 99
-- prompt float puts the new buffer in the float.
local M = {}

local function is_normal(win)
  return vim.api.nvim_win_get_config(win).relative == ""
end

-- runs fn in a normal window. nvim_win_call puts focus back where it was, so
-- typing in the prompt goes on
function M.from_normal_window(fn)
  if is_normal(vim.api.nvim_get_current_win()) then
    return fn()
  end
  local target = vim.fn.win_getid(vim.fn.winnr("#"))
  if target == 0 or not is_normal(target) then
    target = vim.tbl_filter(is_normal, vim.api.nvim_tabpage_list_wins(0))[1]
  end
  return vim.api.nvim_win_call(target, fn)
end

return M
