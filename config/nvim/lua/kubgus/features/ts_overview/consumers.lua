-- the other files that use what this file exports, asked of the language
-- server: it resolves relative paths, aliases and re-exports the way the
-- project does, which a text search would have to guess.
local M = {}

local METHOD = "textDocument/references"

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

---@param on_done fun(result: { files: table[] }|{ message: string })
function M.find(buf, defs, on_done)
  if #vim.lsp.get_clients({ bufnr = buf, method = METHOD }) == 0 then
    on_done({ message = "no language server is attached to this buffer" })
    return
  end

  local exported = vim.tbl_filter(function(def)
    return def.is_exported
  end, defs)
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

return M
