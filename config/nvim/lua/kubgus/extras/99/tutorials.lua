-- finished 99 tutorials open on the right, from a normal window. 99 opens a
-- tutorial, new or from its history, with :vsplit in the current window, and
-- only tutorials use create_split.
local windows = require("kubgus.extras.99.windows")

local M = {}

-- the wrapper changes three things:
-- - the split opens on the right, whatever 'splitright' says
-- - the split comes from a normal window, see windows.from_normal_window
-- - the buffer is a scratch buffer: 99 fills a plain unnamed one, which then
--   counts as an unsaved change and stops :qa
function M.setup()
  local Window = require("99.window")
  local create_split = Window.create_split
  Window.create_split = function(...)
    local args = { ... }
    local split = windows.from_normal_window(function()
      local splitright = vim.o.splitright
      vim.o.splitright = true
      local ok, result = pcall(create_split, unpack(args))
      vim.o.splitright = splitright
      if not ok then
        error(result, 0)
      end
      return result
    end)
    vim.bo[split.buffer].buftype = "nofile"
    vim.bo[split.buffer].swapfile = false
    vim.bo[split.buffer].modified = false
    return split
  end
end

return M
