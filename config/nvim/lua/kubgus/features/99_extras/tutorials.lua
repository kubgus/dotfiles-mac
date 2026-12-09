-- finished 99 tutorials open on the right and are saved, one markdown file
-- each, across all projects, so a picker can open them again.
local windows = require("kubgus.features.99_extras.windows")

local M = {}

local TUTORIAL_DIR = vim.fn.stdpath("cache") .. "/99/tutorials"

-- names the buffer after the tutorial's first line, which 99's prompt makes
-- the title, and writes it to TUTORIAL_DIR
local function save(buf)
  local title = vim.api.nvim_buf_get_lines(buf, 0, 1, false)[1] or ""
  local slug = title:gsub("^#+%s*", ""):lower():gsub("[^%w]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
  slug = slug ~= "" and slug:sub(1, 60) or "tutorial"
  local stem = string.format("%s/%s-%s", TUTORIAL_DIR, os.date("%Y-%m-%d"), slug)
  local path, n = stem .. ".md", 1
  while vim.uv.fs_stat(path) do
    n = n + 1
    path = string.format("%s-%d.md", stem, n)
  end
  vim.fn.mkdir(TUTORIAL_DIR, "p")
  vim.api.nvim_buf_set_name(buf, path)
  vim.api.nvim_buf_call(buf, function()
    vim.cmd("silent write")
  end)
  vim.bo[buf].buflisted = true
end

-- 99 opens a finished tutorial with :vsplit in the current window, and only
-- tutorials use create_split. the wrapper changes three things:
-- - the split opens on the right, whatever 'splitright' says
-- - the split comes from a normal window, see windows.from_normal_window
-- - a new tutorial is named and saved, see save
function M.setup()
  local Window = require("99.window")
  local create_split = Window.create_split
  Window.create_split = function(...)
    local args = { ... }
    local function open_right()
      local splitright = vim.o.splitright
      vim.o.splitright = true
      local ok, result = pcall(create_split, unpack(args))
      vim.o.splitright = splitright
      if not ok then
        error(result, 0)
      end
      return result
    end
    local split = windows.from_normal_window(open_right)
    -- a reopened tutorial already has its name and file
    if vim.api.nvim_buf_get_name(split.buffer) == "" then
      save(split.buffer)
    end
    return split
  end
end

-- saved tutorials, newest first, opened on the right like a new one
function M.pick()
  local actions = require("telescope.actions")
  local action_state = require("telescope.actions.state")
  vim.fn.mkdir(TUTORIAL_DIR, "p")
  require("telescope.builtin").find_files({
    prompt_title = "99 Tutorials",
    cwd = TUTORIAL_DIR,
    find_command = { "ls", "-t" },
    attach_mappings = function(prompt_buf)
      actions.select_default:replace(function()
        local entry = action_state.get_selected_entry()
        actions.close(prompt_buf)
        windows.from_normal_window(function()
          vim.cmd("rightbelow vsplit " .. vim.fn.fnameescape(entry.path))
        end)
      end)
      return true
    end,
  })
end

return M
