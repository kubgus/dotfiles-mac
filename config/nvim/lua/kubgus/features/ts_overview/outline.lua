-- reads a TypeScript syntax tree into what the overview shows: the imports,
-- the definitions at file level, and which definitions use which names. a name
-- is matched by its text, so a local that shadows a file-level name counts as
-- a use of it. every name and keyword keeps its position, so the overview can
-- borrow the colors the editor gives that spot.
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

local function pos_of(node)
  local row, col = node:start()
  return { row, col }
end

local function find_token(node, token_type)
  for child in node:iter_children() do
    if child:type() == token_type then
      return child
    end
  end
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

local function add_variables(statement, buf, export_token, defs)
  local keyword = statement:child(0)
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
          kind = text_of(keyword, buf),
          kind_pos = pos_of(keyword),
          name = text_of(name, buf),
          name_pos = pos_of(name),
          export_pos = export_token and pos_of(export_token),
          lnum = line_of(name),
          is_exported = export_token ~= nil,
          node = declarator,
          skip = skip,
        })
      end
    end
  end
end

local function add_declaration(node, buf, export_token, defs)
  local kind = KINDS[node:type()]
  if kind then
    local name = node:field("name")[1]
    table.insert(defs, {
      kind = kind,
      kind_pos = pos_of(find_token(node, kind) or node),
      name = text_of(name, buf),
      name_pos = pos_of(name),
      export_pos = export_token and pos_of(export_token),
      lnum = line_of(name),
      is_exported = export_token ~= nil,
      node = node,
      skip = { [name:id()] = true },
    })
  elseif VARIABLE_STATEMENTS[node:type()] then
    add_variables(node, buf, export_token, defs)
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
      table.insert(names, { name = text_of(local_name, buf), pos = pos_of(local_name) })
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
      table.insert(names, { name = text_of(part, buf), pos = pos_of(part) })
    elseif kind == "namespace_import" then
      local alias = part:named_child(0)
      table.insert(names, { name = text_of(alias, buf), pos = pos_of(alias) })
    elseif kind == "named_imports" then
      vim.list_extend(names, list_named_imports(part, buf))
    end
  end
  return names
end

local function add_import(statement, buf, imports)
  local source = statement:field("source")[1]
  for clause in statement:iter_children() do
    if clause:type() == "import_clause" then
      table.insert(imports, {
        source = text_of(source, buf):sub(2, -2),
        source_pos = pos_of(source),
        lnum = line_of(statement),
        names = list_imported_names(clause, buf),
      })
    end
  end
end

---@return { imports: table[], defs: table[] }
function M.collect(root, buf)
  local model = { imports = {}, defs = {} }
  local exported_names = {}
  for statement in root:iter_children() do
    local kind = statement:type()
    if kind == "import_statement" then
      add_import(statement, buf, model.imports)
    elseif kind == "export_statement" then
      local declaration = statement:field("declaration")[1]
      if declaration then
        add_declaration(declaration, buf, find_token(statement, "export"), model.defs)
      else
        add_export_clause(statement, buf, exported_names)
      end
    else
      add_declaration(statement, buf, nil, model.defs)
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

-- name -> the names of the definitions that use it, in file order
function M.find_users(model, buf)
  local known = {}
  for _, def in ipairs(model.defs) do
    known[def.name] = true
  end
  for _, import in ipairs(model.imports) do
    for _, entry in ipairs(import.names) do
      known[entry.name] = true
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

return M
