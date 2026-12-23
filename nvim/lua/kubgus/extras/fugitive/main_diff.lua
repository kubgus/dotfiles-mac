-- a file diffed against the compare base, main unless another commit is
-- picked, with fugitive, which cannot diff a file that the base does not have.
local base = require("kubgus.extras.fugitive.base")

local M = {}

-- true when git resolves rev from dir; exit code 1 means no such object, anything higher is a real failure
local function has_revision(dir, rev)
  local result = vim.system({ "git", "rev-parse", "--verify", "--quiet", rev }, { cwd = dir, text = true }):wait()
  if result.code > 1 then
    error("git rev-parse " .. rev .. " failed in " .. dir .. ": " .. result.stderr)
  end
  return result.code == 0
end

-- diffs the current buffer's file against rev, or the work tree's compare base without one
function M.diff_current(rev)
  local file = vim.api.nvim_buf_get_name(0)
  if vim.bo.buftype ~= "" or file == "" then
    vim.notify("Not a file buffer: " .. file, vim.log.levels.WARN)
    return
  end

  rev = rev or base.get(vim.fn.FugitiveWorkTree())
  local dir, name, label = vim.fs.dirname(file), vim.fs.basename(file), base.label(rev)
  if not has_revision(dir, rev) then
    vim.notify("No " .. label .. " in " .. dir, vim.log.levels.ERROR)
    return
  end
  if not has_revision(dir, rev .. ":./" .. name) then
    vim.notify(name .. " is not on " .. label .. ", so there is no diff to show")
    return
  end
  vim.cmd.Gvdiffsplit(rev)
end

-- in nvim-tree, opens the file under the cursor first, so the diff is of that file and not the tree
function M.diff_against_main()
  if vim.bo.filetype == "NvimTree" then
    local api = require("nvim-tree.api")
    local node = api.tree.get_node_under_cursor()
    if not node or node.type ~= "file" then
      vim.notify("The cursor is not on a file", vim.log.levels.WARN)
      return
    end
    api.node.open.edit(node)
  end
  M.diff_current()
end

return M
