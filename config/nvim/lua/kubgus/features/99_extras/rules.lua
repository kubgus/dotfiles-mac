-- 99 rules built from the buffer. a rule is a file 99 inlines into the prompt
-- as <name>...</name>, so it carries what a prompt window cannot.
local M = {}

local DIAGNOSTICS_PROMPT = "Fix the LSP diagnostics listed in <diagnostics>. Change only what the fixes need."

-- the first and last line of the visual selection, 1-based
local function selected_lines()
  local first, last = vim.fn.line("v"), vim.fn.line(".")
  if first > last then
    return last, first
  end
  return first, last
end

-- vibe and tutorial take no selection, so in visual mode the selected lines go
-- in as a rule: 99 inlines a rule's file as <selection>...</selection>
function M.selection()
  local buf = vim.api.nvim_get_current_buf()
  local first, last = selected_lines()
  local location = string.format("%s:%d-%d", vim.api.nvim_buf_get_name(buf), first, last)
  local path = vim.fn.tempname()
  local lines = vim.list_extend({ location }, vim.api.nvim_buf_get_lines(buf, first - 1, last, false))
  vim.fn.writefile(lines, path)
  vim.api.nvim_feedkeys(vim.keycode("<Esc>"), "nx", false)
  return { name = "selection", path = path }
end

-- the current buffer's diagnostics that touch lines first..last (1-based, nil
-- for the whole buffer) as a rule, one "path:line:col: SEVERITY [source] message" each
local function diagnostics(first, last)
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

-- sends the diagnostics with no prompt window; in visual mode only those in
-- the selection, with the selected lines as context
function M.fix_diagnostics()
  local _99 = require("99")
  if not vim.fn.mode():find("^[vV\22]") then
    local rule = diagnostics()
    if not rule then
      vim.notify("99: no diagnostics in this buffer")
      return
    end
    _99.vibe({ additional_prompt = DIAGNOSTICS_PROMPT, additional_rules = { rule } })
    return
  end
  local rule = diagnostics(selected_lines())
  if not rule then
    vim.api.nvim_feedkeys(vim.keycode("<Esc>"), "nx", false)
    vim.notify("99: no diagnostics in the selection")
    return
  end
  _99.vibe({ additional_prompt = DIAGNOSTICS_PROMPT, additional_rules = { rule, M.selection() } })
end

return M
