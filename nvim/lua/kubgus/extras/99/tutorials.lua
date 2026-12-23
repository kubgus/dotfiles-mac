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

-- the history request of the tutorial whose buffer carries this fingerprint
local function request_of(mark)
  for _, request in ipairs(require("99").__get_state().tracking.history) do
    if request.operation == "tutorial" and request.data.tutorial and fingerprint(request.data.tutorial) == mark then
      return request
    end
  end
  return nil
end

-- :w writes the buffer's text into its history entry, not to a file, and
-- the buffer takes the fingerprint of the saved text
local function save_into_history(buf)
  local request = request_of(vim.b[buf].kubgus_99_tutorial)
  if not request then
    vim.notify("99: this tutorial is not in the history, so :w has nowhere to save it", vim.log.levels.WARN)
    return
  end
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  -- the history's id of the entry comes from its original text
  request.data.kubgus_origin = request.data.kubgus_origin or table.concat(request.data.tutorial, "\n")
  request.data.tutorial = lines
  request.data.updated_at = os.time()
  vim.b[buf].kubgus_99_tutorial = fingerprint(lines)
  vim.bo[buf].modified = false
  require("99").__get_state():sync()
end

-- a tutorial buffer is no file: an acwrite buffer that starts unmodified, so
-- it never blocks :qa until it is edited, and that :w saves into the history.
-- it needs a name for :w, and is marked with its fingerprint once
local function make_tutorial_buffer(buf, content)
  if vim.b[buf].kubgus_99_tutorial then
    return
  end
  vim.b[buf].kubgus_99_tutorial = fingerprint(content)
  vim.bo[buf].buftype = "acwrite"
  vim.bo[buf].swapfile = false
  vim.bo[buf].modified = false
  local title = (content[1] or ""):gsub("^#+%s*", "")
  vim.api.nvim_buf_set_name(buf, string.format("99-tutorial://%d/%s", buf, title))
  vim.api.nvim_create_autocmd("BufWriteCmd", {
    buffer = buf,
    callback = function()
      save_into_history(buf)
    end,
  })
end

-- the wrapper changes three things:
-- - the split opens on the right, whatever 'splitright' says
-- - the split comes from a normal window, see windows.from_normal_window
-- - the buffer is a tutorial buffer, see make_tutorial_buffer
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
    make_tutorial_buffer(split.buffer, args[1])
    return split
  end
end

return M
