-- lays the outline out as rows in three sections (imports, definitions,
-- exports), and as nets: a source row and the rows that use it. a mark with a
-- pos is colored like that spot in the source file; one with only hl takes
-- that group.
local M = {}

-- a row from pieces: a plain string, or { text, pos = ?, hl = ? } for a colored one
local function add_row(rows, target, ...)
  local row = { text = "", marks = {}, target = target }
  for _, piece in ipairs({ ... }) do
    if type(piece) == "table" then
      table.insert(row.marks, { col = #row.text, end_col = #row.text + #piece[1], pos = piece.pos, hl = piece.hl })
      piece = piece[1]
    end
    row.text = row.text .. piece
  end
  table.insert(rows, row)
  return #rows
end

local function add_imports(rows, imports, sources)
  add_row(rows, nil, { "imports", hl = "Title" })
  for _, import in ipairs(imports) do
    local target = { lnum = import.lnum, top = import.lnum, last = import.last }
    add_row(rows, target, "  ", { import.source, pos = import.source_pos, hl = "String" })
    for _, entry in ipairs(import.names) do
      sources[entry.name] = add_row(rows, target, "    ", { entry.name, pos = entry.pos })
    end
  end
  add_row(rows)
end

local function add_definitions(rows, defs, sources, row_of)
  add_row(rows, nil, { "definitions", hl = "Title" })
  for _, def in ipairs(defs) do
    local export = def.is_exported and { "export ", pos = def.export_pos, hl = "@keyword" } or ""
    local kind, name = { def.kind, pos = def.kind_pos }, { def.name, pos = def.name_pos }
    row_of[def] = add_row(rows, { lnum = def.name_pos[1] + 1, top = def.top, last = def.last }, "  ", export, kind, " ", name)
    sources[def.name] = row_of[def]
  end
end

-- returns export name -> the rows of the files that use it
local function add_exports(rows, exports)
  add_row(rows)
  add_row(rows, nil, { "used by", hl = "Title" })
  local message = exports.message or (#exports.files == 0 and "no other file uses them")
  if message then
    add_row(rows, nil, { "  " .. message, hl = "Comment" })
  end
  local file_rows = {}
  for _, file in ipairs(exports.files or {}) do
    local row = add_row(rows, { file = file.path, lnum = file.lnum }, "  ", { file.file, hl = "Directory" })
    for name in pairs(file.names) do
      file_rows[name] = file_rows[name] or {}
      table.insert(file_rows[name], row)
    end
  end
  return file_rows
end

---@param exports { files: table[] }|{ message: string }|nil nil when nothing is exported
function M.build(model, users, exports)
  local rows, sources, row_of = {}, {}, {}
  if #model.imports > 0 then
    add_imports(rows, model.imports, sources)
  end
  add_definitions(rows, model.defs, sources, row_of)
  local file_rows = exports and add_exports(rows, exports) or {}

  local nets = {}
  for name, source in pairs(sources) do
    local targets = vim.tbl_map(function(user)
      return row_of[user]
    end, users[name] or {})
    vim.list_extend(targets, file_rows[name] or {})
    if #targets > 0 then
      table.insert(nets, { source = source, targets = targets })
    end
  end
  return rows, nets
end

return M
