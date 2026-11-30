-- an outline of a TypeScript file in a split: its imports, then everything it
-- defines at file level. `a -> b, c` reads "a is used by b and c". a name is
-- matched by its text, so a local that shadows a file-level name counts as a
-- use of it, and an import or definition nothing uses has no arrow.
local M = {}

local KINDS = {
  function_declaration = "function",
  generator_function_declaration = "function",
  class_declaration = "class",
  abstract_class_declaration = "class",
  interface_declaration = "interface",
  type_alias_declaration = "type",
  enum_declaration = "enum",
}

local VARIABLE_STATEMENTS = { lexical_declaration = true, variable_declaration = true }

-- the node types whose text is a name being used, in code or in a type
local REFERENCES = {
  identifier = true,
  type_identifier = true,
  shorthand_property_identifier = true,
}

local BINDINGS = { identifier = true, shorthand_property_identifier_pattern = true }

local function text_of(node, buf)
  return vim.treesitter.get_node_text(node, buf)
end

local function line_of(node)
  return (node:start()) + 1
end

-- every name a pattern binds: `a`, or `a` and `c` in `{ a, b: c }`
local function list_bindings(node, found)
  if BINDINGS[node:type()] then
    table.insert(found, node)
    return
  end
  for child in node:iter_children() do
    list_bindings(child, found)
  end
end

local function add_variables(statement, buf, is_exported, defs)
  local kind = text_of(statement:child(0), buf)
  for declarator in statement:iter_children() do
    if declarator:type() == "variable_declarator" then
      local names = {}
      list_bindings(declarator:field("name")[1], names)
      local skip = {}
      for _, name in ipairs(names) do
        skip[name:id()] = true
      end
      for _, name in ipairs(names) do
        table.insert(defs, {
          kind = kind,
          name = text_of(name, buf),
          lnum = line_of(name),
          is_exported = is_exported,
          node = declarator,
          skip = skip,
        })
      end
    end
  end
end

local function add_declaration(node, buf, is_exported, defs)
  local kind = KINDS[node:type()]
  if kind then
    local name = node:field("name")[1]
    table.insert(defs, {
      kind = kind,
      name = text_of(name, buf),
      lnum = line_of(name),
      is_exported = is_exported,
      node = node,
      skip = { [name:id()] = true },
    })
  elseif VARIABLE_STATEMENTS[node:type()] then
    add_variables(node, buf, is_exported, defs)
  end
end

-- `export { a, b }` exports names declared elsewhere in the file
local function add_export_clause(statement, buf, exported_names)
  if statement:field("source")[1] then
    return
  end
  for clause in statement:iter_children() do
    if clause:type() == "export_clause" then
      for specifier in clause:iter_children() do
        if specifier:type() == "export_specifier" then
          exported_names[text_of(specifier:field("name")[1], buf)] = true
        end
      end
    end
  end
end

local function list_named_imports(named_imports, buf)
  local names = {}
  for specifier in named_imports:iter_children() do
    if specifier:type() == "import_specifier" then
      local local_name = specifier:field("alias")[1] or specifier:field("name")[1]
      table.insert(names, text_of(local_name, buf))
    end
  end
  return names
end

-- the local names an import clause binds: default, `* as ns` and `{ a, b as c }`
local function list_imported_names(clause, buf)
  local names = {}
  for part in clause:iter_children() do
    local kind = part:type()
    if kind == "identifier" then
      table.insert(names, text_of(part, buf))
    elseif kind == "namespace_import" then
      table.insert(names, text_of(part:named_child(0), buf))
    elseif kind == "named_imports" then
      vim.list_extend(names, list_named_imports(part, buf))
    end
  end
  return names
end

local function add_import(statement, buf, imports)
  for clause in statement:iter_children() do
    if clause:type() == "import_clause" then
      table.insert(imports, {
        source = text_of(statement:field("source")[1], buf):sub(2, -2),
        lnum = line_of(statement),
        names = list_imported_names(clause, buf),
      })
    end
  end
end

local function collect(root, buf)
  local model = { imports = {}, defs = {} }
  local exported_names = {}
  for statement in root:iter_children() do
    local kind = statement:type()
    if kind == "import_statement" then
      add_import(statement, buf, model.imports)
    elseif kind == "export_statement" then
      local declaration = statement:field("declaration")[1]
      if declaration then
        add_declaration(declaration, buf, true, model.defs)
      else
        add_export_clause(statement, buf, exported_names)
      end
    else
      add_declaration(statement, buf, false, model.defs)
    end
  end
  for _, def in ipairs(model.defs) do
    def.is_exported = def.is_exported or exported_names[def.name] == true
  end
  return model
end

local function find_references(def, buf)
  local names = {}
  local function visit(node)
    if REFERENCES[node:type()] and not def.skip[node:id()] then
      names[text_of(node, buf)] = true
    end
    for child in node:iter_children() do
      visit(child)
    end
  end
  visit(def.node)
  return names
end

-- name -> the definitions that use it, in file order
local function find_users(model, buf)
  local known = {}
  for _, def in ipairs(model.defs) do
    known[def.name] = true
  end
  for _, import in ipairs(model.imports) do
    for _, name in ipairs(import.names) do
      known[name] = true
    end
  end

  local users = {}
  local is_listed = {}
  for _, def in ipairs(model.defs) do
    for name in pairs(find_references(def, buf)) do
      local key = name .. "\0" .. def.name
      if known[name] and name ~= def.name and not is_listed[key] then
        is_listed[key] = true
        users[name] = users[name] or {}
        table.insert(users[name], def.name)
      end
    end
  end
  return users
end

local function build_rows(model, users)
  local rows = {}
  local function push(left, name, lnum)
    table.insert(rows, { left = left, users = name and users[name], lnum = lnum })
  end

  if #model.imports > 0 then
    push("imports")
    for _, import in ipairs(model.imports) do
      push("  " .. import.source, nil, import.lnum)
      for _, name in ipairs(import.names) do
        push("    " .. name, name, import.lnum)
      end
    end
    push("")
  end
  push("definitions")
  for _, def in ipairs(model.defs) do
    local export = def.is_exported and "export " or ""
    push(("  %s%s %s"):format(export, def.kind, def.name), def.name, def.lnum)
  end
  return rows
end

-- the arrows line up in one column; targets maps a row to the source line it opens
local function format_rows(rows)
  local width = 0
  for _, row in ipairs(rows) do
    width = math.max(width, vim.fn.strdisplaywidth(row.left))
  end

  local lines, targets = {}, {}
  for index, row in ipairs(rows) do
    local line = row.left
    if row.users then
      local padding = (" "):rep(width - vim.fn.strdisplaywidth(row.left))
      line = line .. padding .. "  ->  " .. table.concat(row.users, ", ")
    end
    lines[index] = line
    targets[index] = row.lnum
  end
  return lines, targets
end

local function show(lines, targets)
  local source_win = vim.api.nvim_get_current_win()
  vim.cmd("botright vnew")
  local win = vim.api.nvim_get_current_win()
  local buf = vim.api.nvim_get_current_buf()

  vim.bo[buf].buftype = "nofile"
  vim.bo[buf].bufhidden = "wipe"
  vim.bo[buf].swapfile = false
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false

  local widest = 0
  for _, line in ipairs(lines) do
    widest = math.max(widest, vim.fn.strdisplaywidth(line))
  end
  vim.api.nvim_win_set_width(win, math.min(widest + 2, math.floor(vim.o.columns / 2)))
  vim.wo[win].wrap = false

  vim.keymap.set("n", "q", "<Cmd>close<CR>", { buffer = buf, desc = "Close the overview" })
  vim.keymap.set("n", "<CR>", function()
    local lnum = targets[vim.api.nvim_win_get_cursor(win)[1]]
    if lnum and vim.api.nvim_win_is_valid(source_win) then
      vim.api.nvim_set_current_win(source_win)
      vim.api.nvim_win_set_cursor(source_win, { lnum, 0 })
    end
  end, { buffer = buf, desc = "Go to this line in the file" })
end

function M.open()
  local buf = vim.api.nvim_get_current_buf()
  local filetype = vim.bo[buf].filetype
  if filetype ~= "typescript" and filetype ~= "typescriptreact" then
    vim.notify("not a TypeScript buffer, its filetype is '" .. filetype .. "'", vim.log.levels.WARN)
    return
  end

  local root = vim.treesitter.get_parser(buf):parse()[1]:root()
  local model = collect(root, buf)
  show(format_rows(build_rows(model, find_users(model, buf))))
end

return M
