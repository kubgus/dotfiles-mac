-- turns the outline into rows of labeled segments, in three sections (imports,
-- definitions, exports), and into nets: one source row and the rows that use
-- it. a segment with a pos is colored like that spot in the source file; one
-- with only an hl takes that group.
local M = {}

local function text(str, hl)
  return { text = str, hl = hl }
end

local function token(str, pos, hl)
  return { text = str, pos = pos, hl = hl }
end

local function add_imports(rows, model, sources)
  if #model.imports == 0 then
    return
  end
  table.insert(rows, { segments = { text("imports", "Title") } })
  for _, import in ipairs(model.imports) do
    table.insert(rows, {
      segments = { text("  "), token(import.source, import.source_pos, "String") },
      target = { lnum = import.lnum },
    })
    for _, entry in ipairs(import.names) do
      table.insert(rows, {
        segments = { text("    "), token(entry.name, entry.pos) },
        target = { lnum = import.lnum },
      })
      table.insert(sources, { row = #rows, name = entry.name })
    end
  end
  table.insert(rows, { segments = {} })
end

local function add_definitions(rows, model, sources, def_row)
  table.insert(rows, { segments = { text("definitions", "Title") } })
  for _, def in ipairs(model.defs) do
    local segments = { text("  ") }
    if def.is_exported then
      table.insert(segments, token("export", def.export_pos, "@keyword"))
      table.insert(segments, text(" "))
    end
    vim.list_extend(segments, {
      token(def.kind, def.kind_pos),
      text(" "),
      token(def.name, def.name_pos),
    })
    table.insert(rows, { segments = segments, target = { lnum = def.lnum } })
    def_row[def.name] = def_row[def.name] or #rows
    table.insert(sources, { row = #rows, name = def.name })
  end
end

-- returns export name -> the rows of the files that use it
local function add_exports(rows, exports)
  local file_rows = {}
  table.insert(rows, { segments = {} })
  table.insert(rows, { segments = { text("exports", "Title") } })
  if exports.message then
    table.insert(rows, { segments = { text("  " .. exports.message, "Comment") } })
  elseif #exports.files == 0 then
    table.insert(rows, { segments = { text("  no other file uses them", "Comment") } })
  end
  for _, file in ipairs(exports.files or {}) do
    table.insert(rows, {
      segments = { text("  "), text(file.file, "Directory") },
      target = { file = file.path, lnum = file.lnum },
    })
    for name in pairs(file.names) do
      file_rows[name] = file_rows[name] or {}
      table.insert(file_rows[name], #rows)
    end
  end
  return file_rows
end

local function build_nets(sources, users, def_row, file_rows)
  local nets = {}
  for _, source in ipairs(sources) do
    local targets, is_listed = {}, {}
    local function add(row)
      if row and row ~= source.row and not is_listed[row] then
        is_listed[row] = true
        table.insert(targets, row)
      end
    end
    for _, name in ipairs(users[source.name] or {}) do
      add(def_row[name])
    end
    for _, row in ipairs(file_rows[source.name] or {}) do
      add(row)
    end
    if #targets > 0 then
      table.insert(nets, { source = source.row, targets = targets })
    end
  end
  return nets
end

---@param exports { files: table[] }|{ message: string }|nil nil when nothing is exported
function M.build(model, users, exports)
  local rows, sources, def_row = {}, {}, {}
  add_imports(rows, model, sources)
  add_definitions(rows, model, sources, def_row)
  local file_rows = exports and add_exports(rows, exports) or {}
  return rows, build_nets(sources, users, def_row, file_rows)
end

return M
