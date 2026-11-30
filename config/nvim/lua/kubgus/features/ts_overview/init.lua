-- an overview of a TypeScript file in a split: its imports, everything it
-- defines at file level, and the other files that use its exports, with an
-- arrow from each thing to what uses it. names and keywords carry the colors
-- the editor gives them. the exports come from the language server, so the
-- split opens at once and that section fills in when the answer arrives.
local consumers = require("kubgus.features.ts_overview.consumers")
local graph = require("kubgus.features.ts_overview.graph")
local outline = require("kubgus.features.ts_overview.outline")
local rows = require("kubgus.features.ts_overview.rows")

local M = {}

local ns = vim.api.nvim_create_namespace("kubgus_ts_overview")

-- the highlight groups the editor stacks on a spot, lowest priority first. a
-- treesitter capture sits at priority 100 and a semantic token above it.
local function list_styles(buf, pos)
  local at = vim.inspect_pos(buf, pos[1], pos[2], {
    syntax = false,
    extmarks = false,
    treesitter = true,
    semantic_tokens = true,
  })
  local styles = {}
  for index, capture in ipairs(at.treesitter) do
    table.insert(styles, { group = capture.hl_group, priority = 100 + index })
  end
  for index, token in ipairs(at.semantic_tokens) do
    table.insert(styles, { group = token.opts.hl_group, priority = (token.opts.priority or 125) + index })
  end
  return styles
end

local function apply_mark(view, source_buf, mark)
  local styles = mark.pos and list_styles(source_buf, mark.pos) or {}
  if #styles == 0 and mark.hl then
    styles = { { group = mark.hl, priority = 100 } }
  end
  for _, style in ipairs(styles) do
    vim.api.nvim_buf_set_extmark(view.buf, ns, mark.row, mark.col, {
      end_col = mark.end_col,
      hl_group = style.group,
      priority = style.priority,
    })
  end
end

local function jump(target, source_win)
  if not target or not vim.api.nvim_win_is_valid(source_win) then
    return
  end
  vim.api.nvim_set_current_win(source_win)
  if target.file then
    vim.cmd("edit " .. vim.fn.fnameescape(target.file))
  end
  vim.api.nvim_win_set_cursor(source_win, { target.lnum, 0 })
end

local function open_view()
  local source_win = vim.api.nvim_get_current_win()
  vim.cmd("botright vnew")
  local view = { win = vim.api.nvim_get_current_win(), buf = vim.api.nvim_get_current_buf(), targets = {} }

  vim.bo[view.buf].buftype = "nofile"
  vim.bo[view.buf].bufhidden = "wipe"
  vim.bo[view.buf].swapfile = false
  vim.bo[view.buf].modifiable = false
  vim.wo[view.win].wrap = false

  vim.keymap.set("n", "q", "<Cmd>close<CR>", { buffer = view.buf, desc = "Close the overview" })
  vim.keymap.set("n", "<CR>", function()
    jump(view.targets[vim.api.nvim_win_get_cursor(view.win)[1]], source_win)
  end, { buffer = view.buf, desc = "Go to this line in the file" })
  return view
end

local function update_view(view, source_buf, layout)
  if not vim.api.nvim_buf_is_valid(view.buf) then
    return
  end
  vim.api.nvim_buf_clear_namespace(view.buf, ns, 0, -1)
  vim.bo[view.buf].modifiable = true
  vim.api.nvim_buf_set_lines(view.buf, 0, -1, false, layout.lines)
  vim.bo[view.buf].modifiable = false
  for _, mark in ipairs(layout.marks) do
    apply_mark(view, source_buf, mark)
  end
  view.targets = layout.targets
  if vim.api.nvim_win_is_valid(view.win) then
    vim.api.nvim_win_set_width(view.win, math.min(layout.width + 2, math.floor(vim.o.columns * 0.8)))
  end
end

function M.open()
  local buf = vim.api.nvim_get_current_buf()
  local filetype = vim.bo[buf].filetype
  if filetype ~= "typescript" and filetype ~= "typescriptreact" then
    vim.notify("not a TypeScript buffer, its filetype is '" .. filetype .. "'", vim.log.levels.WARN)
    return
  end

  local root = vim.treesitter.get_parser(buf):parse()[1]:root()
  local model = outline.collect(root, buf)
  local users = outline.find_users(model, buf)
  local has_exports = vim.iter(model.defs):any(function(def)
    return def.is_exported
  end)

  graph.define_highlights()
  local view = open_view()
  local function render(exports)
    update_view(view, buf, graph.layout(rows.build(model, users, exports)))
  end

  render(has_exports and { message = "asking the language server..." } or nil)
  if has_exports then
    consumers.find(buf, model.defs, render)
  end
end

return M
