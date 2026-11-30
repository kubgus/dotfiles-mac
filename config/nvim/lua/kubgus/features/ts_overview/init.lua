-- an overview of a TypeScript file in a popup: its imports, everything it
-- defines at file level, and the other files that use its exports. the row
-- under the cursor shows arrows to what uses it and from what it uses, and the
-- pane on the right shows its code. names and keywords carry the colors the
-- editor gives them. the exports come from the language server, so that
-- section fills in when the answer arrives.
local consumers = require("kubgus.features.ts_overview.consumers")
local graph = require("kubgus.features.ts_overview.graph")
local outline = require("kubgus.features.ts_overview.outline")
local rows = require("kubgus.features.ts_overview.rows")
local references = require("kubgus.features.references")

local M = {}

local labels_ns = vim.api.nvim_create_namespace("kubgus_ts_overview")
local edges_ns = vim.api.nvim_create_namespace("kubgus_ts_overview_edges")

-- a telescope picker's look, through telescope's own groups, so whatever a
-- colorscheme does to telescope it does here too
local LIST_OPTIONS = {
  wrap = false,
  number = false,
  relativenumber = false,
  cursorline = true,
  signcolumn = "yes:1", -- the selection caret
  winhighlight = "Normal:TelescopeResultsNormal,FloatBorder:TelescopeResultsBorder,"
    .. "FloatTitle:TelescopeResultsTitle,CursorLine:TelescopeSelection",
}
local PREVIEW_OPTIONS = {
  number = false,
  relativenumber = false,
  cursorline = true,
  signcolumn = "no",
  foldenable = false,
  winhighlight = "Normal:TelescopePreviewNormal,FloatBorder:TelescopePreviewBorder,"
    .. "FloatTitle:TelescopePreviewTitle,CursorLine:TelescopePreviewLine",
}

local function set_options(win, options)
  for option, value in pairs(options) do
    vim.wo[win][option] = value
  end
end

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

-- another file shows as it is open in the editor, or as a highlighted copy
-- that is wiped with the popup, so previewing loads nothing into the session
local function find_file_buffer(view, path)
  local loaded = vim.fn.bufnr(path)
  if loaded ~= -1 and vim.api.nvim_buf_is_loaded(loaded) then
    return loaded
  end
  if not view.copies[path] then
    local buf = vim.api.nvim_create_buf(false, true)
    vim.api.nvim_buf_set_lines(buf, 0, -1, false, vim.fn.readfile(path))
    local lang = vim.treesitter.language.get_lang(vim.filetype.match({ filename = path }) or "")
    if lang then
      pcall(vim.treesitter.start, buf, lang) -- a file with no parser shows plain
    end
    view.copies[path] = buf
  end
  return view.copies[path]
end

local function show_preview(view, target)
  local buf = target.file and find_file_buffer(view, target.file) or view.source_buf
  local name = vim.fn.fnamemodify(target.file or vim.api.nvim_buf_get_name(buf), ":.")
  vim.api.nvim_win_set_buf(view.preview_win, buf)
  vim.api.nvim_win_set_config(view.preview_win, { title = " " .. name .. " ", title_pos = "center" })
  set_options(view.preview_win, PREVIEW_OPTIONS) -- a window switching buffers can lose them
  vim.api.nvim_win_set_cursor(view.preview_win, { target.lnum, 0 })
  vim.api.nvim_win_call(view.preview_win, function()
    vim.fn.winrestview({ topline = target.top or math.max(1, target.lnum - 3) })
  end)
end

local function find_selected_edge(view)
  return view.selection and view.selection.edge
end

-- the row whose arrows are drawn: the one an arrow was selected from, or else
-- the cursor's
local function find_focus(view)
  return view.selection and view.selection.focus or vim.api.nvim_win_get_cursor(view.win)[1]
end

local MAX_PREVIEW_WIDTH = 80
local MIN_SIDE_BY_SIDE_SCREEN = 80

-- the list and the code side by side, past a one-column gap; the code takes
-- at most 80 columns. the list is as wide as its labels and the busiest row's
-- arrows, so it never moves as the cursor does - unless that leaves the code
-- under 80 columns, when it narrows to the arrows on show (gutter_width) and
-- the code widens and narrows with it. on a screen under 80 columns the code
-- goes above the list, as in telescope's vertical layout. each border adds a
-- column or a row on both sides, and the caret column adds two.
local function place_windows(view, gutter_width)
  local width, height = math.floor(vim.o.columns * 0.9), math.floor(vim.o.lines * 0.8)
  local row = math.floor((vim.o.lines - height) / 2) - 1
  local list_width = view.label_width + 1 + view.max_gutter + 2
  local list, preview
  if vim.o.columns < MIN_SIDE_BY_SIDE_SCREEN then
    local col = math.floor((vim.o.columns - width) / 2)
    local preview_height = math.floor((height - 2) / 2)
    preview = { row = row, col = col, width = width - 2, height = preview_height }
    list = { row = row + preview_height + 2, col = col, width = width - 2, height = height - 2 - preview_height }
  else
    if width - list_width - 5 < MAX_PREVIEW_WIDTH then
      list_width = view.label_width + 1 + gutter_width + 2
    end
    local preview_width = math.max(math.min(width - list_width - 5, MAX_PREVIEW_WIDTH), 1)
    local col = math.floor((vim.o.columns - (list_width + preview_width + 5)) / 2)
    list = { row = row, col = col, width = list_width, height = height }
    preview = { row = row, col = col + list_width + 3, width = preview_width, height = height }
  end
  vim.api.nvim_win_set_config(view.win, vim.tbl_extend("force", list, { relative = "editor" }))
  vim.api.nvim_win_set_config(view.preview_win, vim.tbl_extend("force", preview, { relative = "editor" }))
end

-- with an arrow selected, its path stands out and the preview shows its other end
local function draw_edges(view)
  local focus = find_focus(view)
  local edge = find_selected_edge(view)
  local lines, gutter_width = graph.draw(view.nets, focus, view.slack, edge)
  place_windows(view, gutter_width)
  vim.api.nvim_buf_clear_namespace(view.buf, edges_ns, 0, -1)
  for row, line in pairs(lines) do
    vim.api.nvim_buf_set_extmark(view.buf, edges_ns, row - 1, 0, {
      virt_text = line.chunks,
      virt_text_win_col = view.label_width + 1 + line.col,
      hl_mode = "combine", -- keep the cursorline behind the glyphs
    })
  end
  -- the caret stays on the row; the selection highlight follows the arrow
  vim.api.nvim_buf_set_extmark(view.buf, edges_ns, focus - 1, 0, {
    sign_text = ">",
    sign_hl_group = "TelescopeSelectionCaret",
  })
  vim.wo[view.win].cursorline = edge == nil
  if edge then
    vim.api.nvim_buf_set_extmark(view.buf, edges_ns, edge.other - 1, 0, { line_hl_group = "TelescopeSelection" })
  end
  local target = view.rows[edge and edge.other or focus].target
  if target then
    show_preview(view, target)
  end
end

-- sets or clears the selected arrow. the cursor goes to the highlighted row,
-- so the list scrolls to it, while the arrows stay those of the focus row
local function set_selection(view, selection)
  local focus = find_focus(view)
  view.selection = selection
  local edge = find_selected_edge(view)
  vim.api.nvim_win_set_cursor(view.win, { edge and edge.other or focus, 0 })
  draw_edges(view)
end

-- a reference to the code of the highlighted row, the code itself along with
-- it when with_lines; a file that uses the exports is referenced whole
local function copy_reference(view, with_lines)
  local target = view.rows[vim.api.nvim_win_get_cursor(view.win)[1]].target
  local path = target and (target.file or vim.api.nvim_buf_get_name(view.source_buf))
  if not target or target.file then
    references.copy_path(path)
  elseif with_lines then
    references.copy_lines(path, view.source_buf, target.top, target.last)
  else
    references.copy_path(path, target.top, target.last)
  end
end

-- l and h step right and left through the arrowheads of the focus row as they
-- sit on screen, top to bottom within a column. past either end they come
-- back to the row itself, and then go round again.
local function step_arrow(view, delta)
  local focus = find_focus(view)
  local _, _, heads = graph.draw(view.nets, focus, view.slack)
  local index = ((view.selection and view.selection.index or 0) + delta) % (#heads + 1)
  set_selection(view, index > 0 and { focus = focus, index = index, edge = heads[index] } or nil)
end

-- j and k always move from the focus row, and leave any selected arrow
local function move_row(view, motion)
  set_selection(view, nil)
  vim.cmd.normal({ args = { vim.v.count1 .. motion }, bang = true })
  draw_edges(view)
end

-- <CR> on an arrow makes the row at its other end, where the cursor is, the focus
local function follow_edge(view)
  view.selection = nil
  draw_edges(view)
end

-- how many lines lie between line and the code a row stands for; 0 inside it
local function measure_distance(target, line)
  if not target or target.file then
    return math.huge
  end
  return math.max(target.top - line, line - target.last, 0)
end

-- the row whose code holds line, or else the one whose code is nearest it
local function find_start_row(layout, line)
  local best, best_distance = 1, math.huge
  for index, row in ipairs(layout) do
    local distance = measure_distance(row.target, line)
    if distance < best_distance then
      best, best_distance = index, distance
    end
  end
  return best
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
  if not view.rows then
    vim.api.nvim_win_set_cursor(view.win, { find_start_row(layout, view.source_line), 0 })
  end
  view.rows, view.nets = layout, nets
  local widths = vim.tbl_map(vim.fn.strdisplaywidth, lines)
  view.label_width = math.max(unpack(widths))
  view.slack = vim.tbl_map(function(width)
    return view.label_width - width
  end, widths)
  view.max_gutter = graph.measure(nets)
  draw_edges(view)
end

local function close(view)
  for _, win in ipairs({ view.win, view.preview_win }) do
    if vim.api.nvim_win_is_valid(win) then
      vim.api.nvim_win_close(win, true)
    end
  end
  for _, buf in pairs(view.copies) do
    if vim.api.nvim_buf_is_valid(buf) then
      vim.api.nvim_buf_delete(buf, { force = true })
    end
  end
end

local function jump(view)
  local target = view.rows[vim.api.nvim_win_get_cursor(view.win)[1]].target
  if not target then
    return
  end
  close(view)
  vim.api.nvim_set_current_win(view.source_win)
  if target.file then
    vim.cmd("edit " .. vim.fn.fnameescape(target.file))
  end
  vim.api.nvim_win_set_cursor(0, { target.lnum, 0 })
end

local function open_view(source_buf)
  local view = {
    source_buf = source_buf,
    source_win = vim.api.nvim_get_current_win(),
    source_line = vim.api.nvim_win_get_cursor(0)[1],
    copies = {},
  }
  require("telescope") -- loads the plugin, which defines the groups the windows use
  local config = { relative = "editor", row = 0, col = 0, width = 1, height = 1, border = "rounded" }
  view.buf = vim.api.nvim_create_buf(false, true)
  view.preview_win = vim.api.nvim_open_win(source_buf, false, vim.tbl_extend("force", config, { focusable = false }))
  view.win = vim.api.nvim_open_win(view.buf, true, vim.tbl_extend("force", config, {
    title = " Overview ",
    title_pos = "center",
  }))
  vim.bo[view.buf].bufhidden = "wipe"
  set_options(view.win, LIST_OPTIONS)
  set_options(view.preview_win, PREVIEW_OPTIONS)

  local function map(lhs, rhs, desc)
    vim.keymap.set("n", lhs, rhs, { buffer = view.buf, desc = desc })
  end
  map("q", function() close(view) end, "Close the overview")
  map("<Esc>", function()
    if view.selection then
      set_selection(view, nil)
    else
      close(view)
    end
  end, "Leave the arrows, or close the overview")
  map("<CR>", function()
    if view.selection then
      follow_edge(view)
    else
      jump(view)
    end
  end, "Go to the other end of the arrow, or to this line")
  for keys, delta in pairs({ h = -1, ["<Left>"] = -1, l = 1, ["<Right>"] = 1 }) do
    map(keys, function() step_arrow(view, delta) end, "Select the next arrow to this side")
  end
  for keys, motion in pairs({ j = "j", ["<Down>"] = "j", k = "k", ["<Up>"] = "k" }) do
    map(keys, function() move_row(view, motion) end, "Move between rows")
  end
  map("<leader>ac", function() copy_reference(view, false) end, "Copy reference to this code")
  map("<leader>aC", function() copy_reference(view, true) end, "Copy reference and this code")
  map("<ScrollWheelLeft>", "<Nop>", "Do not scroll sideways")
  map("<ScrollWheelRight>", "<Nop>", "Do not scroll sideways")
  vim.api.nvim_create_autocmd("CursorMoved", {
    buffer = view.buf,
    callback = function()
      -- the cursor stays in the first column, so the list never scrolls sideways
      vim.api.nvim_win_call(view.win, function()
        vim.fn.winrestview({ col = 0, leftcol = 0 })
      end)
      -- with an arrow selected the cursor sits on its other end; a move by any
      -- other means leaves the arrows
      local edge = find_selected_edge(view)
      if edge and edge.other ~= vim.api.nvim_win_get_cursor(view.win)[1] then
        view.selection = nil
      end
      draw_edges(view)
    end,
  })
  -- like a picker, the popup goes when focus leaves it
  vim.api.nvim_create_autocmd("WinLeave", {
    buffer = view.buf,
    once = true,
    callback = vim.schedule_wrap(function()
      close(view)
    end),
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
