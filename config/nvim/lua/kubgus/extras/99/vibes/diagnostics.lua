-- sends the LSP diagnostics of the current buffer to a vibe with no prompt
-- window, as a 99 rule. a rule is a file 99 inlines into the prompt as
-- <name>...</name>, so it carries what a prompt window cannot.
local labels = require("kubgus.extras.99.labels")
local prompt = require("kubgus.extras.99.prompt")

local M = {}

local DIAGNOSTICS_PROMPT = "Fix the LSP diagnostics listed in <diagnostics>. Change only what the fixes need."

-- the current buffer's diagnostics that touch lines first..last (1-based, nil
-- for the whole buffer) as a rule, one "path:line:col: SEVERITY [source] message" each
local function diagnostics_rule(first, last)
  local buf = vim.api.nvim_get_current_buf()
  local name = vim.api.nvim_buf_get_name(buf)
  local lines = {}
  for _, d in ipairs(vim.diagnostic.get(buf)) do
    local end_lnum = d.end_lnum or d.lnum
    if not first or (d.lnum < last and end_lnum >= first - 1) then
      table.insert(lines, string.format("%s:%d:%d: %s [%s] %s", name, d.lnum + 1, d.col + 1,
        vim.diagnostic.severity[d.severity], d.source or "?", (d.message:gsub("\n", " "))))
    end
  end
  if #lines == 0 then
    return nil
  end
  local path = vim.fn.tempname()
  vim.fn.writefile(lines, path)
  return { name = "diagnostics", path = path }
end

-- the diagnostics of the file, or in visual mode only those in the selection,
-- with the @-reference that <leader>ac copies, so claude sees the code they are on
function M.fix()
  local reference, first, last = prompt.current_reference()
  if not reference then
    return
  end
  local rule = diagnostics_rule(first, last)
  if not rule then
    vim.notify(first and "99: no diagnostics in the selection" or "99: no diagnostics in this buffer")
    return
  end
  local xid = require("99").vibe({
    additional_prompt = DIAGNOSTICS_PROMPT .. "\n\n" .. reference,
    additional_rules = { rule },
  })
  labels.set(xid, "diagnostics")
end

return M
