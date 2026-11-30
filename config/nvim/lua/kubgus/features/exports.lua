-- the exports of the current buffer in a Telescope list, each shown as its own
-- line rather than as a path. read from the buffer, not the disk, so an
-- unsaved edit still counts. the entry carries the file and line, so the
-- preview highlights the export and <CR> jumps to it.
local M = {}

local function list_exports(buf)
  local exports = {}
  for lnum, line in ipairs(vim.api.nvim_buf_get_lines(buf, 0, -1, false)) do
    if vim.startswith(line, "export ") then
      table.insert(exports, { lnum = lnum, text = line })
    end
  end
  return exports
end

function M.pick()
  local conf = require("telescope.config").values
  local path = vim.api.nvim_buf_get_name(0)
  require("telescope.pickers")
    .new({}, {
      prompt_title = "Exports",
      finder = require("telescope.finders").new_table({
        results = list_exports(0),
        entry_maker = function(export)
          return {
            value = export,
            display = export.text,
            ordinal = export.text,
            filename = path,
            lnum = export.lnum,
            col = 1,
          }
        end,
      }),
      sorter = conf.generic_sorter({}),
      previewer = conf.grep_previewer({}),
    })
    :find()
end

return M
