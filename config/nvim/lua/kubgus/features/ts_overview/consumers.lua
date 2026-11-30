-- the other files that use what this file exports, asked of the language
-- server: it resolves relative paths, aliases, packages and re-exports the way
-- the project does, which a text search would have to guess.
--
-- tsserver looks for references only in the projects it has loaded, and in a
-- monorepo each package is a project that nothing loads until one of its files
-- is open. so a text search first finds the files that mention an exported
-- name, and one of them per other project is opened in the server, not in the
-- editor, for as long as the search runs.
local M = {}

local METHOD = "textDocument/references"
local LANGUAGES = { ts = "typescript", mts = "typescript", cts = "typescript", tsx = "typescriptreact" }

-- one file per other project that mentions a name, skipping projects that
-- already have a file open
local function find_project_files(path, names, on_found)
  local cmd = { "rg", "--files-with-matches", "--word-regexp", "--glob", "*.{ts,tsx,mts,cts}" }
  for _, name in ipairs(names) do
    vim.list_extend(cmd, { "-e", name })
  end
  table.insert(cmd, vim.fs.root(path, ".git") or vim.uv.cwd())
  local own_project = vim.fs.root(path, "tsconfig.json")

  vim.system(cmd, { text = true }, vim.schedule_wrap(function(result)
    if result.code > 1 then
      vim.notify("rg could not search every file: " .. result.stderr, vim.log.levels.WARN)
    end
    local files, is_open = {}, {}
    for _, file in ipairs(vim.split(result.stdout, "\n", { trimempty = true })) do
      local project = vim.fs.root(file, "tsconfig.json")
      if project and project ~= own_project then
        files[project] = files[project] or file
        is_open[project] = is_open[project] or vim.fn.bufloaded(file) == 1
      end
    end
    on_found(vim.tbl_values(vim.tbl_filter(function(file)
      return not is_open[vim.fs.root(file, "tsconfig.json")]
    end, files)))
  end))
end

local function open_in_server(client, files)
  return vim.tbl_map(function(file)
    local uri = vim.uri_from_fname(file)
    client:notify("textDocument/didOpen", {
      textDocument = {
        uri = uri,
        languageId = LANGUAGES[file:match("%.(%w+)$")],
        version = 0,
        text = table.concat(vim.fn.readfile(file), "\n"),
      },
    })
    return uri
  end, files)
end

local function make_params(buf, def)
  return function(client)
    local row, col = def.name_pos[1], def.name_pos[2]
    local line = vim.api.nvim_buf_get_lines(buf, row, row + 1, false)[1]
    return {
      textDocument = vim.lsp.util.make_text_document_params(buf),
      position = { line = row, character = vim.str_utfindex(line, client.offset_encoding, col, false) },
      context = { includeDeclaration = false },
    }
  end
end

-- adds the other files in the results to files; returns the first error message
local function record_locations(results, own_uri, name, files)
  local failure
  for _, response in pairs(results) do
    failure = failure or (response.err and response.err.message)
    for _, location in ipairs(response.result or {}) do
      local uri = location.uri or location.targetUri
      if uri ~= own_uri then
        local path = vim.uri_to_fname(uri)
        local range = location.range or location.targetSelectionRange
        local entry = files[path] or { names = {}, lnum = math.huge }
        entry.names[name] = true
        entry.lnum = math.min(entry.lnum, range.start.line + 1)
        files[path] = entry
      end
    end
  end
  return failure
end

local function list_files(files)
  local list = {}
  for path, entry in pairs(files) do
    table.insert(list, { file = vim.fn.fnamemodify(path, ":."), path = path, lnum = entry.lnum, names = entry.names })
  end
  table.sort(list, function(a, b)
    return a.file < b.file
  end)
  return list
end

local function request_references(buf, exported, on_done)
  local own_uri = vim.uri_from_bufnr(buf)
  local files, failure = {}, nil
  local pending = #exported
  for _, def in ipairs(exported) do
    vim.lsp.buf_request_all(buf, METHOD, make_params(buf, def), function(results)
      failure = record_locations(results, own_uri, def.name, files) or failure
      pending = pending - 1
      if pending > 0 then
        return
      end
      if next(files) == nil and failure then
        on_done({ message = "the language server failed: " .. failure })
      else
        on_done({ files = list_files(files) })
      end
    end)
  end
end

---@param on_done fun(result: { files: table[] }|{ message: string })
function M.find(buf, defs, on_done)
  local client = vim.lsp.get_clients({ bufnr = buf, method = METHOD })[1]
  if not client then
    on_done({ message = "no language server is attached to this buffer" })
    return
  end

  local exported = vim.tbl_filter(function(def)
    return def.is_exported
  end, defs)
  local names = vim.tbl_map(function(def)
    return def.name
  end, exported)
  find_project_files(vim.api.nvim_buf_get_name(buf), names, function(files)
    local opened = open_in_server(client, files)
    request_references(buf, exported, function(result)
      for _, uri in ipairs(opened) do
        client:notify("textDocument/didClose", { textDocument = { uri = uri } })
      end
      on_done(result)
    end)
  end)
end

return M
