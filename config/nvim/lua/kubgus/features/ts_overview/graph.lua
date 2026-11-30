-- draws the edges of one row. a net is a vertical line in its own track
-- right of the labels and a stub from each of its rows to that line. a stub
-- to a row that uses the source ends in an arrowhead, early rather than meet
-- another line. a junction glyph always means a join: where the source's stub
-- crosses a line, the line is drawn plain and the stub carries on past it.
local bit = require("bit")

local M = {}

local UP, DOWN, LEFT, RIGHT = 1, 2, 4, 8

-- stubs always come from the left, so no glyph opens to the right alone
local GLYPHS = {
  [LEFT + RIGHT] = "─",
  [UP + DOWN] = "│",
  [DOWN + LEFT] = "┐",
  [UP + LEFT] = "┘",
  [UP + DOWN + LEFT] = "┤",
  [LEFT + RIGHT + DOWN] = "┬",
  [LEFT + RIGHT + UP] = "┴",
  [UP + DOWN + LEFT + RIGHT] = "┼",
}

-- the groups the nets take their colors from, in turn
local EDGE_LINKS = { "Function", "String", "Type", "Constant", "Keyword", "Special", "Identifier", "Number" }

local function edge_group(index)
  return "KubgusTsOverviewEdge" .. ((index - 1) % #EDGE_LINKS + 1)
end

function M.define_highlights()
  for index, link in ipairs(EDGE_LINKS) do
    vim.api.nvim_set_hl(0, edge_group(index), { link = link, default = true })
  end
  vim.api.nvim_set_hl(0, "KubgusTsOverviewSelected", { reverse = true, default = true })
end

local function span_of(net)
  local ends = { net.source, unpack(net.targets) }
  return math.min(unpack(ends)), math.max(unpack(ends)), ends
end

local function cell_at(canvas, row, col)
  canvas[row] = canvas[row] or {}
  canvas[row][col] = canvas[row][col] or { mask = 0 }
  return canvas[row][col]
end

local function draw_line(canvas, net, index)
  local top, bottom, ends = span_of(net)
  for row = top, bottom do
    local cell = cell_at(canvas, row, index * 2)
    cell.mask = bit.bor(cell.mask, (row > top and UP or 0) + (row < bottom and DOWN or 0))
    cell.color = index -- a line keeps its color where a stub crosses it
  end
  for _, row in ipairs(ends) do
    cell_at(canvas, row, index * 2).is_end = true
  end
end

-- the column right of the nearest line a stub from track would meet on row,
-- whether it crosses or ends there, or label_col if it meets none
local function find_clear_column(canvas, row, track, label_col)
  for col = track - 1, 1, -1 do
    local cell = canvas[row][col]
    if cell and bit.band(cell.mask, UP + DOWN) ~= 0 then
      return col + 1
    end
  end
  return label_col
end

-- the source's stub reaches its label; a stub to a user ends in an arrowhead
-- at its label, or before it would cross another line. returns row -> the
-- column each stub starts in.
local function draw_stubs(canvas, net, index, slack)
  local track = index * 2
  local starts = {}
  for _, row in ipairs({ net.source, unpack(net.targets) }) do
    local label_col = -slack[row]
    local start = row == net.source and label_col or find_clear_column(canvas, row, track, label_col)
    for col = start, track - 1 do
      local cell = cell_at(canvas, row, col)
      cell.mask = bit.bor(cell.mask, LEFT + RIGHT)
      cell.color = cell.color or index
    end
    local corner = cell_at(canvas, row, track)
    corner.mask = bit.bor(corner.mask, LEFT)
    if row ~= net.source then
      cell_at(canvas, row, start).arrow = index
    end
    starts[row] = start
  end
  return starts
end

-- marks the cells of the one edge from source to target, in the net on track:
-- both stubs and the stretch of line between them
local function mark_edge(canvas, track, edge, starts)
  for _, row in ipairs({ edge.source, edge.target }) do
    for col = starts[row], track do
      canvas[row][col].is_selected = true
    end
  end
  for row = math.min(edge.source, edge.target), math.max(edge.source, edge.target) do
    canvas[row][track].is_selected = true
  end
end

-- the cells of a selected edge are inverted
local function render(cell)
  local glyph, color = "◀", cell.arrow
  if not cell.arrow then
    local is_crossing = not cell.is_end and bit.band(cell.mask, UP + DOWN) ~= 0
    glyph, color = GLYPHS[is_crossing and UP + DOWN or cell.mask], cell.color
  end
  return { glyph, cell.is_selected and { edge_group(color), "KubgusTsOverviewSelected" } or edge_group(color) }
end

-- the edges of focus, ordered by the row at their other end: "from" the rows
-- focus uses, or "to" the rows that use it
function M.list_edges(nets, focus, kind)
  local edges = {}
  for _, net in ipairs(nets) do
    if kind == "from" and vim.list_contains(net.targets, focus) then
      table.insert(edges, { source = net.source, target = focus, other = net.source })
    elseif kind == "to" and net.source == focus then
      vim.list_extend(edges, vim.tbl_map(function(target)
        return { source = focus, target = target, other = target }
      end, net.targets))
    end
  end
  table.sort(edges, function(a, b)
    return a.other < b.other
  end)
  return edges
end

-- the columns right of the longest label that the busiest row's lines take
function M.measure(nets)
  local count = {}
  for _, net in ipairs(nets) do
    for _, row in ipairs({ net.source, unpack(net.targets) }) do
      count[row] = (count[row] or 0) + 1
    end
  end
  return math.max(0, unpack(vim.tbl_values(count))) * 2 + 1
end

-- column 0 is the first one right of the longest label; a row's own label
-- ends slack[row] columns before that, so its stubs start at -slack[row]
---@return table<integer, { col: integer, chunks: string[][] }> lines row -> virtual text from col
---@return integer width the columns right of column 0 that the tracks take
function M.draw(nets, focus, slack, selected)
  -- of what focus uses, only the line to focus
  local outgoing, shown = nil, {}
  for _, net in ipairs(nets) do
    if net.source == focus then
      outgoing = net
    elseif vim.list_contains(net.targets, focus) then
      table.insert(shown, { source = net.source, targets = { focus } })
    end
  end
  -- every shown net passes focus, so each takes its own track; short ones go
  -- nearest the labels, where they cross fewest lines
  table.sort(shown, function(a, b)
    local a_top, a_bottom = span_of(a)
    local b_top, b_bottom = span_of(b)
    return a_bottom - a_top < b_bottom - b_top
  end)
  -- the stub of focus must reach its label, so its line takes the first track
  -- and the arrows into focus stop short of it rather than run over that stub
  if outgoing then
    table.insert(shown, 1, outgoing)
  end

  -- a blank column between tracks keeps them apart, so net i runs in column 2i
  local canvas = {}
  for index, net in ipairs(shown) do
    draw_line(canvas, net, index)
  end
  for index, net in ipairs(shown) do
    local starts = draw_stubs(canvas, net, index, slack)
    if selected and net.source == selected.source and vim.list_contains(net.targets, selected.target) then
      mark_edge(canvas, index * 2, selected, starts)
    end
  end

  local width = #shown * 2 + 1
  local lines = {}
  for row, cells in pairs(canvas) do
    local first = math.min(unpack(vim.tbl_keys(cells)))
    local chunks = {}
    for col = first, width - 1 do
      table.insert(chunks, cells[col] and render(cells[col]) or { " " })
    end
    lines[row] = { col = first, chunks = chunks }
  end
  return lines, width
end

return M
