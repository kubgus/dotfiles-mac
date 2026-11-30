-- draws rows of labels as text with their nets between them. a net is one
-- vertical line in a track to the right of the labels, a stub from each of its
-- rows to that line, and an arrowhead where a stub meets a row that uses the
-- source. a net has one color. short nets take the inner tracks, so long ones
-- cross fewer lines.
local bit = require("bit")

local M = {}

local UP, DOWN, LEFT, RIGHT = 1, 2, 4, 8

local GLYPHS = {
  [UP] = "│", [DOWN] = "│", [UP + DOWN] = "│",
  [LEFT] = "─", [RIGHT] = "─", [LEFT + RIGHT] = "─",
  [DOWN + RIGHT] = "┌", [DOWN + LEFT] = "┐", [UP + RIGHT] = "└", [UP + LEFT] = "┘",
  [UP + DOWN + RIGHT] = "├", [UP + DOWN + LEFT] = "┤",
  [LEFT + RIGHT + DOWN] = "┬", [LEFT + RIGHT + UP] = "┴",
  [UP + DOWN + LEFT + RIGHT] = "┼",
}

local ARROW = "◀"

-- the groups a net takes its color from, in turn
local EDGE_LINKS = { "Function", "String", "Type", "Constant", "Keyword", "Special", "Identifier", "Number" }

local function edge_group(index)
  return "KubgusTsOverviewEdge" .. ((index - 1) % #EDGE_LINKS + 1)
end

function M.define_highlights()
  for index, link in ipairs(EDGE_LINKS) do
    vim.api.nvim_set_hl(0, "KubgusTsOverviewEdge" .. index, { link = link, default = true })
  end
end

local function measure_spans(nets)
  for _, net in ipairs(nets) do
    net.top, net.bottom = net.source, net.source
    for _, row in ipairs(net.targets) do
      net.top = math.min(net.top, row)
      net.bottom = math.max(net.bottom, row)
    end
  end
end

local function is_overlapping(a, b)
  return not (a.bottom < b.top or a.top > b.bottom)
end

-- sets net.track (1 is the nearest to the labels); returns how many tracks it took
local function assign_tracks(nets)
  local order = {}
  for index = 1, #nets do
    order[index] = index
  end
  table.sort(order, function(a, b)
    local length_a, length_b = nets[a].bottom - nets[a].top, nets[b].bottom - nets[b].top
    if length_a ~= length_b then
      return length_a < length_b
    end
    return a < b
  end)

  local tracks = {}
  for _, index in ipairs(order) do
    local net = nets[index]
    local track = 1
    while tracks[track] and vim.iter(tracks[track]):any(function(other)
      return is_overlapping(net, other)
    end) do
      track = track + 1
    end
    tracks[track] = tracks[track] or {}
    table.insert(tracks[track], net)
    net.track = track
  end
  return #tracks
end

local function cell_at(canvas, row, col)
  canvas[row] = canvas[row] or {}
  canvas[row][col] = canvas[row][col] or { mask = 0 }
  return canvas[row][col]
end

-- a track sits two cells from the one before it, so its line stays apart from its neighbours
local function column_of(track)
  return track * 2
end

local function draw_net(canvas, net, index)
  local column = column_of(net.track)
  for row = net.top, net.bottom do
    local cell = cell_at(canvas, row, column)
    cell.mask = bit.bor(cell.mask, (row > net.top and UP or 0) + (row < net.bottom and DOWN or 0))
    cell.v_owner = index
  end

  local ends = vim.list_extend({ net.source }, net.targets)
  for _, row in ipairs(ends) do
    for col = 0, column - 1 do
      local cell = cell_at(canvas, row, col)
      cell.mask = bit.bor(cell.mask, LEFT + RIGHT)
      if row == net.source or not cell.h_owner then
        cell.h_owner = index
      end
    end
    local corner = cell_at(canvas, row, column)
    corner.mask = bit.bor(corner.mask, LEFT)
    corner.is_endpoint = true
    corner.h_owner = corner.h_owner or index
  end

  for _, row in ipairs(net.targets) do
    cell_at(canvas, row, 0).arrow = index
  end
end

-- the text of a row's label; adds a mark for each segment that carries color
local function build_label(row, row_index, marks)
  local parts, offset = {}, 0
  for _, segment in ipairs(row.segments) do
    if segment.pos or segment.hl then
      table.insert(marks, {
        row = row_index - 1,
        col = offset,
        end_col = offset + #segment.text,
        pos = segment.pos,
        hl = segment.hl,
      })
    end
    table.insert(parts, segment.text)
    offset = offset + #segment.text
  end
  return table.concat(parts)
end

-- the glyphs of one row's tracks. where a stub meets a line that does not end on
-- its row, the line wins and the stub carries on past it, so a junction glyph
-- always means a join and a plain line means a crossing, starting at byte offset; adds a mark for each colored one
local function build_gutter(cells, last_column, offset, row_index, marks)
  local glyphs = {}
  for col = 0, last_column do
    local cell = cells and cells[col]
    local glyph, owner = " ", nil
    if cell then
      local has_vertical = bit.band(cell.mask, UP + DOWN) ~= 0
      glyph = cell.arrow and ARROW or GLYPHS[cell.mask] or " "
      if has_vertical and not cell.is_endpoint then
        glyph = GLYPHS[UP + DOWN] -- another net's stub passes under this line
      end
      owner = cell.arrow or (has_vertical and cell.v_owner or cell.h_owner)
    end
    if owner and glyph ~= " " then
      table.insert(marks, { row = row_index - 1, col = offset, end_col = offset + #glyph, hl = edge_group(owner) })
    end
    offset = offset + #glyph
    table.insert(glyphs, glyph)
  end
  return table.concat(glyphs)
end

---@return { lines: string[], marks: table[], targets: table[], width: integer }
function M.layout(rows, nets)
  measure_spans(nets)
  local track_count = assign_tracks(nets)
  local canvas = {}
  for index, net in ipairs(nets) do
    draw_net(canvas, net, index)
  end

  local marks, labels, label_width = {}, {}, 0
  for index, row in ipairs(rows) do
    labels[index] = build_label(row, index, marks)
    label_width = math.max(label_width, vim.fn.strdisplaywidth(labels[index]))
  end

  local lines, targets, width = {}, {}, 0
  for index, row in ipairs(rows) do
    local line = labels[index] .. (" "):rep(label_width - vim.fn.strdisplaywidth(labels[index]) + 1)
    line = line .. build_gutter(canvas[index], column_of(track_count), #line, index, marks)
    lines[index] = (line:gsub("%s+$", ""))
    targets[index] = row.target
    width = math.max(width, vim.fn.strdisplaywidth(lines[index]))
  end
  return { lines = lines, marks = marks, targets = targets, width = width }
end

return M
