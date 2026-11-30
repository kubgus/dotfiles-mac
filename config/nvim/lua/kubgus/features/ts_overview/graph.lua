-- draws the edges of one row. a net is a vertical line in its own track
-- right of the labels and a stub from each of its rows to that line. a stub
-- to a row that uses the source ends in an arrowhead, early rather than cross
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

-- the column right of the nearest line a stub from track would cross on row
local function find_clear_column(canvas, row, track)
  for col = track - 1, 1, -1 do
    local cell = canvas[row][col]
    if cell and not cell.is_end and bit.band(cell.mask, UP + DOWN) ~= 0 then
      return col + 1
    end
  end
  return 0
end

-- the source's stub reaches its label; a stub to a user ends in an arrowhead
-- before it would cross another line
local function draw_stubs(canvas, net, index)
  local track = index * 2
  for _, row in ipairs({ net.source, unpack(net.targets) }) do
    local start = row == net.source and 0 or find_clear_column(canvas, row, track)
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
  end
end

local function render(cell)
  if cell.arrow then
    return { "◀", edge_group(cell.arrow) }
  end
  local is_crossing = not cell.is_end and bit.band(cell.mask, UP + DOWN) ~= 0
  return { GLYPHS[is_crossing and UP + DOWN or cell.mask], edge_group(cell.color) }
end

---@return table<integer, string[][]> chunks row -> virtual text, then the width they take
function M.draw(nets, focus)
  -- everything that uses focus, and of what focus uses only the line to focus
  local shown = {}
  for _, net in ipairs(nets) do
    if net.source == focus then
      table.insert(shown, net)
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

  -- a blank column between tracks keeps them apart, so net i runs in column 2i
  local canvas = {}
  for index, net in ipairs(shown) do
    draw_line(canvas, net, index)
  end
  for index, net in ipairs(shown) do
    draw_stubs(canvas, net, index)
  end

  local width = #shown * 2 + 1
  local chunks = {}
  for row, cells in pairs(canvas) do
    chunks[row] = {}
    for col = 0, width - 1 do
      table.insert(chunks[row], cells[col] and render(cells[col]) or { " " })
    end
  end
  return chunks, width
end

return M
