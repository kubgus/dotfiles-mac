-- reads a TypeScript syntax tree into what the overview shows: the imports,
-- the definitions at file level, and which definitions use which names. a name
-- is matched by its text, so a local that shadows a file-level name counts as
-- a use of it. names and keywords keep their position, so the overview can
-- borrow the colors the editor gives that spot.
local M = {}

-- declaration node -> the keyword token that names its kind
local KINDS = {
  function_declaration = "function",
  generator_function_declaration = "function",
  class_declaration = "class",
  abstract_class_declaration = "class",
  interface_declaration = "interface",
  type_alias_declaration = "type",
  enum_declaration = "enum",
}

local VARIABLES = { lexical_declaration = true, variable_declaration = true }
local BINDINGS = { identifier = true, shorthand_property_identifier_pattern = true }
-- the node types whose text is a name being used, in code or in a type
local REFERENCES = { identifier = true, type_identifier = true, shorthand_property_identifier = true }

local function text_of(node, buf)
  return vim.treesitter.get_node_text(node, buf)
end

local function pos_of(node)
  return { node:start() }
end

local function find_token(node, token_type)
  for child in node:iter_children() do
    if child:type() == token_type then
      return child
    end
  end
end

-- node and every descendant whose type is in types
local function find_all(node, types, found)
  found = found or {}
  if types[node:type()] then
    table.insert(found, node)
  end
  for child in node:iter_children() do
    find_all(child, types, found)
  end
  return found
end

local function add_def(defs, buf, keyword, name, node, export_token, skip)
  table.insert(defs, {
    kind = text_of(keyword, buf),
    kind_pos = pos_of(keyword),
    name = text_of(name, buf),
    name_pos = pos_of(name),
    export_pos = export_token and pos_of(export_token),
    is_exported = export_token ~= nil,
    top = (export_token or keyword):start() + 1, -- the line the statement starts on
    last = node:end_() + 1,
    node = node,
    skip = skip, -- the ids of the name nodes it binds, which are not uses
  })
end

-- `const { a, b: c } = x` defines a and c, both from the one declarator
local function add_variables(statement, buf, export_token, defs)
  for declarator in statement:iter_children() do
    if declarator:type() == "variable_declarator" then
      local names = find_all(declarator:field("name")[1], BINDINGS)
      local skip = {}
      for _, name in ipairs(names) do
        skip[name:id()] = true
      end
      for _, name in ipairs(names) do
        add_def(defs, buf, statement:child(0), name, declarator, export_token, skip)
      end
    end
  end
end

local function add_declaration(node, buf, export_token, defs)
  local keyword = KINDS[node:type()]
  local name = node:field("name")[1] -- none on `export default class {}`
  if keyword and name then
    add_def(defs, buf, find_token(node, keyword), name, node, export_token, { [name:id()] = true })
  elseif VARIABLES[node:type()] then
    add_variables(node, buf, export_token, defs)
  end
end

-- the names an import binds here: `a` in `{ a }`, `b` in `{ a as b }`, the
-- default and `* as ns`
local function add_import(statement, buf, imports)
  local clause = find_token(statement, "import_clause")
  if not clause then
    return
  end
  local names = {}
  for _, id in ipairs(find_all(clause, { identifier = true })) do
    local specifier = id:parent()
    if specifier:type() ~= "import_specifier" or id:equal(specifier:named_child(specifier:named_child_count() - 1)) then
      table.insert(names, { name = text_of(id, buf), pos = pos_of(id) })
    end
  end
  local source = statement:field("source")[1]
  table.insert(imports, {
    source = text_of(source, buf):sub(2, -2),
    source_pos = pos_of(source),
    lnum = statement:start() + 1,
    last = statement:end_() + 1,
    names = names,
  })
end

---@return { imports: table[], defs: table[] }
function M.collect(root, buf)
  local model = { imports = {}, defs = {} }
  local exported_names = {}
  for statement in root:iter_children() do
    local kind = statement:type()
    local declaration = statement:field("declaration")[1]
    if kind == "import_statement" then
      add_import(statement, buf, model.imports)
    elseif kind == "export_statement" and declaration then
      add_declaration(declaration, buf, find_token(statement, "export"), model.defs)
    elseif kind == "export_statement" and not statement:field("source")[1] then
      -- `export { a, b }` exports names declared elsewhere in the file
      for _, specifier in ipairs(find_all(statement, { export_specifier = true })) do
        exported_names[text_of(specifier:field("name")[1], buf)] = true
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

-- name -> the definitions that use it, in file order
function M.find_users(model, buf)
  local is_known = {}
  for _, def in ipairs(model.defs) do
    is_known[def.name] = true
  end
  for _, import in ipairs(model.imports) do
    for _, entry in ipairs(import.names) do
      is_known[entry.name] = true
    end
  end

  local users = {}
  for _, def in ipairs(model.defs) do
    local is_used = {}
    for _, node in ipairs(find_all(def.node, REFERENCES)) do
      if not def.skip[node:id()] then
        is_used[text_of(node, buf)] = true
      end
    end
    for name in pairs(is_used) do
      if is_known[name] and name ~= def.name then
        users[name] = users[name] or {}
        table.insert(users[name], def)
      end
    end
  end
  return users
end

return M
