-- an overview of a TypeScript file in a split: its imports, everything it
-- defines at file level, and the other files that use its exports. the row
-- under the cursor shows arrows to what uses it and from what it uses. names
-- and keywords carry the colors the editor gives them. the exports come from
-- the language server, so that section fills in when the answer arrives.
local consumers = require("kubgus.features.ts_overview.consumers")
local graph = require("kubgus.features.ts_overview.graph")
local outline = require("kubgus.features.ts_overview.outline")
local rows = require("kubgus.features.ts_overview.rows")

local M = {}

local labels_ns = vim.api.nvim_create_namespace("kubgus_ts_overview")
local edges_ns = vim.api.nvim_create_namespace("kubgus_ts_overview_edges")

-- the highlight groups the editor stacks on a spot, with their priorities
local function list_styles(buf, pos)
  local at = vim.inspect_pos(buf, pos[1], pos[2], { syntax = false, extmarks = false })
  local styles = {}
  for index, capture in ipairs(at.treesitter) do
    table.insert(styles, { capture.hl_group, 100 + index })
  end
  for index, token in ipairs(at.semantic_tokens) do
    table.insert(styles, { token.opts.hl_group, (token.opts.priority or 125) + index })
  end
  return styles
end

local function color_label(view, row, mark)
  local styles = mark.pos and list_styles(view.source_buf, mark.pos) or {}
  if #styles == 0 and mark.hl then
    styles = { { mark.hl, 100 } }
  end
  for _, style in ipairs(styles) do
    vim.api.nvim_buf_set_extmark(view.buf, labels_ns, row - 1, mark.col, {
      end_col = mark.end_col,
      hl_group = style[1],
      priority = style[2],
    })
  end
end

local function draw_edges(view)
  vim.api.nvim_buf_clear_namespace(view.buf, edges_ns, 0, -1)
  local lines, width = graph.draw(view.nets, vim.api.nvim_win_get_cursor(view.win)[1], view.slack)
  for row, line in pairs(lines) do
    vim.api.nvim_buf_set_extmark(view.buf, edges_ns, row - 1, 0, {
      virt_text = line.chunks,
      virt_text_win_col = view.label_width + 1 + line.col,
      hl_mode = "combine", -- keep the cursorline behind the glyphs
    })
  end
  -- the split only widens, so moving the cursor does not make it jump about
  local needed = math.min(view.label_width + width + 2, math.floor(vim.o.columns * 0.8))
  if needed > vim.api.nvim_win_get_width(view.win) then
    vim.api.nvim_win_set_width(view.win, needed)
  end
end

local function render(view, layout, nets)
  if not vim.api.nvim_win_is_valid(view.win) then
    return
  end
  local lines = vim.tbl_map(function(row)
    return row.text
  end, layout)
  vim.bo[view.buf].modifiable = true
  vim.api.nvim_buf_set_lines(view.buf, 0, -1, false, lines)
  vim.bo[view.buf].modifiable = false

  vim.api.nvim_buf_clear_namespace(view.buf, labels_ns, 0, -1)
  for index, row in ipairs(layout) do
    for _, mark in ipairs(row.marks) do
      color_label(view, index, mark)
    end
  end
  view.rows, view.nets = layout, nets
  local widths = vim.tbl_map(vim.fn.strdisplaywidth, lines)
  view.label_width = math.max(unpack(widths))
  view.slack = vim.tbl_map(function(width)
    return view.label_width - width
  end, widths)
  draw_edges(view)
end

local function jump(view)
  local target = view.rows[vim.api.nvim_win_get_cursor(view.win)[1]].target
  if not target or not vim.api.nvim_win_is_valid(view.source_win) then
    return
  end
  vim.api.nvim_set_current_win(view.source_win)
  if target.file then
    vim.cmd("edit " .. vim.fn.fnameescape(target.file))
  end
  vim.api.nvim_win_set_cursor(view.source_win, { target.lnum, 0 })
end

local function open_view(source_buf)
  local view = { source_buf = source_buf, source_win = vim.api.nvim_get_current_win() }
  vim.cmd("botright vnew")
  view.win, view.buf = vim.api.nvim_get_current_win(), vim.api.nvim_get_current_buf()
  vim.bo[view.buf].buftype = "nofile"
  vim.bo[view.buf].bufhidden = "wipe"
  vim.bo[view.buf].swapfile = false
  vim.wo[view.win].wrap = false
  vim.wo[view.win].cursorline = true

  vim.keymap.set("n", "q", "<Cmd>close<CR>", { buffer = view.buf, desc = "Close the overview" })
  vim.keymap.set("n", "<CR>", function()
    jump(view)
  end, { buffer = view.buf, desc = "Go to this line in the file" })
  vim.api.nvim_create_autocmd("CursorMoved", {
    buffer = view.buf,
    callback = function()
      draw_edges(view)
    end,
  })
  return view
end

function M.open()
  local buf = vim.api.nvim_get_current_buf()
  local filetype = vim.bo[buf].filetype
  if filetype ~= "typescript" and filetype ~= "typescriptreact" then
    vim.notify("not a TypeScript buffer, its filetype is '" .. filetype .. "'", vim.log.levels.WARN)
    return
  end

  local model = outline.collect(vim.treesitter.get_parser(buf):parse()[1]:root(), buf)
  local users = outline.find_users(model, buf)
  local has_exports = vim.iter(model.defs):any(function(def)
    return def.is_exported
  end)

  graph.define_highlights()
  local view = open_view(buf)
  local function show(exports)
    render(view, rows.build(model, users, exports))
  end
  show(has_exports and { message = "asking the language server..." } or nil)
  if has_exports then
    consumers.find(buf, model.defs, show)
  end
end

return M
