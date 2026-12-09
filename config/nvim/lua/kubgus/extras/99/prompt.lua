-- the 99 prompt: what it starts with, how @file references reach claude, and
-- how it is submitted.
local references = require("kubgus.features.agent_copy_reference")

local M = {}

-- claude reads a bare reference from disk, so unsaved changes do not reach it
local function warn_if_unsaved(path)
  local buf = vim.fn.bufnr(path)
  if buf ~= -1 and vim.bo[buf].modified then
    vim.notify("99: " .. path .. " has unsaved changes, claude reads the file on disk", vim.log.levels.WARN)
  end
end

-- opens the vibe prompt with text typed in and the cursor on a new line after
-- it. nil text means references already said why there is none
local function vibe_prefilled(text)
  if not text then
    return
  end
  local lines = vim.list_extend(vim.split(text, "\n"), { "", "" })
  require("99").vibe()
  vim.api.nvim_buf_set_lines(0, 0, -1, false, lines)
  vim.api.nvim_win_set_cursor(0, { #lines, 0 })
  vim.cmd("startinsert")
end

-- opens the vibe prompt with what <leader>ac copies: the @-reference to the
-- current file, the node under the cursor in nvim-tree, or the selected lines
function M.vibe_with_reference()
  local path = references.current_file()
  local first, last
  if vim.fn.mode():find("^[vV\22]") then
    first, last = references.take_selection()
  elseif vim.bo.filetype == "NvimTree" then
    local node = require("nvim-tree.api").tree.get_node_under_cursor()
    path = node and node.absolute_path
  end
  if path then
    warn_if_unsaved(path)
  end
  vibe_prefilled(references.reference(path, first, last))
end

-- 99 inlines each @file of the prompt, but only a git-tracked file and only
-- whole. claude --print expands an @path itself, from disk, untracked files
-- too, so 99's copy would only send the file twice. 99 asks for the provider again on each
-- refresh, so the module function is wrapped, not the provider. 99 asks for it
-- first in its setup, so this runs before that
local function stop_file_inlining()
  local Files = require("99.extensions.files")
  local completion_provider = Files.completion_provider
  Files.completion_provider = function()
    local provider = completion_provider()
    provider.resolve = function()
      return nil
    end
    return provider
  end
end

-- :wq in a 99 prompt submits, and the float closes, so its :q would close the
-- window that took focus, or quit nvim from the last one. the abbreviation
-- expands only as the whole command, not inside :s/x/
local function submit_on_wq()
  vim.api.nvim_create_autocmd("FileType", {
    pattern = "99",
    callback = function()
      for _, cmd in ipairs({ "wq", "x" }) do
        vim.cmd(string.format(
          [[cnoreabbrev <buffer> <expr> %s getcmdtype() == ":" && getcmdline() == "%s" ? "w" : "%s"]],
          cmd, cmd, cmd
        ))
      end
    end,
  })
end

function M.setup()
  stop_file_inlining()
  submit_on_wq()
end

return M
