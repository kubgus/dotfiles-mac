-- 99's finished requests of this startup directory in a telescope picker,
-- newest first: the type in orange, then the prompt. enter opens the entry
-- again: a vibe or a search as its quickfix list, a tutorial in its split.
-- <C-d> deletes the selected entries from the history.
local M = {}

-- 99 reopens these; a visual request's result is already in the buffer
local REOPENABLE = { vibe = true, search = true, tutorial = true }

-- how many finished requests of each type 99 keeps across restarts, math.huge
-- for all. 99's own defaults are 1 vibe, 1 search and 3 tutorials, and its
-- setup does not pass this on, so the internal tracking setup takes it
function M.keep(counts)
  require("99.state.tracking").setup({ serialize_counts = counts })
end

-- 99 writes its history file with io.open and never closes the handle, so
-- only the first 8 KB reach the disk until garbage collection closes it. a
-- longer history then reads back as invalid JSON, which 99 drops whole on
-- the next start. this writes the whole file under a temp name and renames
-- it over the old one, so a reader never sees half a file
local function write_history_whole()
  local utils = require("99.utils")
  utils.write_file_json_safe = function(obj, path)
    local text = vim.json.encode(obj)
    local tmp = path .. ".tmp"
    local fh, open_err = io.open(tmp, "w")
    if not fh then
      vim.notify("99: cannot write the history: " .. open_err, vim.log.levels.ERROR)
      return
    end
    fh:write(text)
    fh:close()
    local renamed, rename_err = os.rename(tmp, path)
    if not renamed then
      vim.notify("99: cannot replace the history " .. path .. ": " .. rename_err, vim.log.levels.ERROR)
    end
  end
end

function M.setup()
  write_history_whole()
end

-- 99 keeps the tutorial's buffer number, which after a restart can name
-- another buffer, and create_split would show that one as the tutorial. the
-- number is kept only while its buffer still holds the tutorial
local function forget_stale_buffer(data)
  local buf = data.buffer
  if not buf then
    return
  end
  local is_tutorial = vim.api.nvim_buf_is_valid(buf)
    and vim.deep_equal(vim.api.nvim_buf_get_lines(buf, 0, -1, false), data.tutorial)
  if not is_tutorial then
    data.buffer = nil
  end
end

local function open(request)
  local _99 = require("99")
  if request.operation == "tutorial" then
    forget_stale_buffer(request.data)
    _99.open_tutorial(request)
  else
    _99.open_qfix_for_request(request)
  end
end

-- removes the request from 99's history and writes the history file now,
-- rather than when nvim exits
local function delete(request)
  local state = require("99").__get_state()
  local tracking = state.tracking
  for i, r in ipairs(tracking.history) do
    if r == request then
      table.remove(tracking.history, i)
      break
    end
  end
  tracking.id_to_request[request.xid] = nil
  state:sync()
end

function M.pick()
  local actions = require("telescope.actions")
  local action_state = require("telescope.actions.state")
  local displayer = require("telescope.pickers.entry_display").create({
    separator = " ",
    items = { { width = 8 }, { remaining = true } },
  })
  local requests = vim.tbl_filter(function(request)
    return REOPENABLE[request.operation]
  end, require("99").__get_state().tracking:successful())
  -- completed_at comes from providers/claude; a request from before it sorts last
  table.sort(requests, function(a, b)
    return (a.data.completed_at or 0) > (b.data.completed_at or 0)
  end)

  require("telescope.pickers")
    .new({}, {
      prompt_title = "99 History",
      finder = require("telescope.finders").new_table({
        results = requests,
        entry_maker = function(request)
          local prompt = vim.split(request.user_prompt, "\n")[1]
          return {
            value = request,
            ordinal = request.operation .. " " .. request.user_prompt,
            display = function()
              return displayer({ { request.operation, "History99Type" }, prompt })
            end,
          }
        end,
      }),
      sorter = require("telescope.config").values.generic_sorter({}),
      attach_mappings = function(prompt_buf, map)
        actions.select_default:replace(function()
          local entry = action_state.get_selected_entry()
          actions.close(prompt_buf)
          if entry then
            open(entry.value)
          end
        end)
        map({ "i", "n" }, "<C-d>", function()
          action_state.get_current_picker(prompt_buf):delete_selection(function(entry)
            delete(entry.value)
          end)
        end)
        return true
      end,
    })
    :find()
end

vim.api.nvim_set_hl(0, "History99Type", { default = true, link = "Constant" })

return M
