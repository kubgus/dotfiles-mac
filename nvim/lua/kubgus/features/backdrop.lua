-- dims the editor behind a popup while the popup has focus. Nvim has no such
-- option, so this is the trick lazy.nvim uses for its own window: a float of
-- its own, black and filling the screen, one layer under the popup, with
-- 'winblend' letting the text behind show through.
local M = {}

-- as lazy.nvim's own backdrop, so every popup dims the same
local BLEND = 60

-- these draw a backdrop of their own; a second would darken twice
local IGNORED_FILETYPES = { lazy = true, mason = true }

local backdrop = {}

local function hide()
  if backdrop.win and vim.api.nvim_win_is_valid(backdrop.win) then
    vim.api.nvim_win_close(backdrop.win, true)
  end
  backdrop.win = nil
end

local function show(zindex)
  local config = {
    relative = "editor",
    row = 0,
    col = 0,
    width = vim.o.columns,
    height = vim.o.lines,
    focusable = false,
    zindex = zindex,
  }
  if backdrop.win and vim.api.nvim_win_is_valid(backdrop.win) then
    vim.api.nvim_win_set_config(backdrop.win, config)
    return
  end
  if not (backdrop.buf and vim.api.nvim_buf_is_valid(backdrop.buf)) then
    backdrop.buf = vim.api.nvim_create_buf(false, true)
  end
  backdrop.win = vim.api.nvim_open_win(backdrop.buf, false, vim.tbl_extend("force", config, { style = "minimal" }))
  vim.wo[backdrop.win].winblend = BLEND
  vim.wo[backdrop.win].winhighlight = "Normal:KubgusBackdrop"
end

-- a popup is a float the cursor is in. a notification or a completion menu is
-- never the current window; telescope's prompt is, though it sets focusable
-- off, so that flag says nothing here. a popup at zindex 1 (99's prompt) has
-- no layer under it: a backdrop at the same zindex, opened later, would cover it
local function update()
  local win = vim.api.nvim_get_current_win()
  local config = vim.api.nvim_win_get_config(win)
  local filetype = vim.bo[vim.api.nvim_win_get_buf(win)].filetype
  local zindex = config.zindex or 50
  if config.relative ~= "" and zindex > 1 and not IGNORED_FILETYPES[filetype] then
    show(zindex - 1)
  else
    hide()
  end
end

function M.setup()
  local group = vim.api.nvim_create_augroup("KubgusBackdrop", {})
  -- :colorscheme clears every group, so it is set again after
  local function set_highlight()
    vim.api.nvim_set_hl(0, "KubgusBackdrop", { bg = "#000000" })
  end
  set_highlight()
  vim.api.nvim_create_autocmd("ColorScheme", { group = group, callback = set_highlight })
  -- scheduled, so a popup has its filetype and the closed window is gone
  vim.api.nvim_create_autocmd({ "WinEnter", "WinClosed", "VimResized" }, {
    group = group,
    callback = vim.schedule_wrap(update),
  })
  -- a popup closed from inside an autocmd fires neither event above, since
  -- autocmds do not nest. SafeState comes once Nvim waits for input again
  vim.api.nvim_create_autocmd("SafeState", {
    group = group,
    callback = function()
      if backdrop.win then
        update()
      end
    end,
  })
end

return M
