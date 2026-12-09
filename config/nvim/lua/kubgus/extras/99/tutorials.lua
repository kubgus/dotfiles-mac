-- finished 99 tutorials open on the right, from a normal window. 99 opens a
-- tutorial, new or from its history, with :vsplit in the current window, and
-- only tutorials use create_split.
local windows = require("kubgus.extras.99.windows")

local M = {}

-- a tutorial buffer carries a hash of the text it opened with, so it is still
-- known as that tutorial's after edits, and an unrelated buffer never is
local function fingerprint(content)
  return vim.fn.sha256(table.concat(content, "\n"))
end

-- the loaded buffer of the tutorial with this content, or nil
function M.find_buffer(content)
  local wanted = fingerprint(content)
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(buf) and vim.b[buf].kubgus_99_tutorial == wanted then
      return buf
    end
  end
  return nil
end

-- the wrapper changes four things:
-- - the split opens on the right, whatever 'splitright' says
-- - the split comes from a normal window, see windows.from_normal_window
-- - the buffer is a scratch buffer: 99 fills a plain unnamed one, which then
--   counts as an unsaved change and stops :qa
-- - the buffer is marked with its fingerprint, see M.find_buffer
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
    vim.b[split.buffer].kubgus_99_tutorial = vim.b[split.buffer].kubgus_99_tutorial or fingerprint(args[1])
    return split
  end
end

return M
