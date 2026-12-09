-- 99's finished requests of this startup directory in a telescope picker,
-- newest first: the type in orange, then the prompt. enter opens the entry
-- again: a vibe or a search as its quickfix list, a tutorial in its split.
-- <C-d> deletes the selected entries from the history.
local tutorials = require("kubgus.extras.99.tutorials")

local M = {}

-- 99 reopens these; a visual request's result is already in the buffer
local REOPENABLE = { vibe = true, search = true, tutorial = true }

-- drops the requests that finished more than max_age_days ago and writes the
-- history if any went. a request saved before completed_at existed gets the
-- current time, so its age counts from the first start that sees it
local function expire(max_age_days)
  local state = require("99").__get_state()
  local now = os.time()
  local cutoff = now - max_age_days * 24 * 60 * 60
  local kept = {}
  for _, request in ipairs(state.tracking.history) do
    request.data.completed_at = request.data.completed_at or now
    if request.data.completed_at >= cutoff then
      table.insert(kept, request)
    else
      state.tracking.id_to_request[request.xid] = nil
    end
  end
  if #kept < #state.tracking.history then
    state.tracking.history = kept
    state:sync()
  end
end

-- keeps every finished vibe, search and tutorial that is at most max_age_days
-- old, across restarts. 99's own limits are 1 vibe, 1 search and 3 tutorials,
-- and its setup does not pass them on, so the internal tracking setup takes
-- them. the expiry waits until 99's setup has read the history
function M.keep(max_age_days)
  require("99.state.tracking").setup({
    serialize_counts = { vibe = math.huge, search = math.huge, tutorial = math.huge, visual = 0 },
  })
  vim.schedule(function()
    expire(max_age_days)
  end)
end

-- the prompt on one line: its lines joined by single spaces
local function one_line(prompt)
  return vim.trim((prompt:gsub("%s*\n%s*", " ")))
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

local function open(request)
  local _99 = require("99")
  if request.operation == "tutorial" then
    -- 99's stored buffer number can name another buffer after a restart, and
    -- open_tutorial does not store the buffer it makes, so the buffer is
    -- looked up by the tutorial's fingerprint: an open one, edited or not, or
    -- none, for a new one
    request.data.buffer = tutorials.find_buffer(request.data.tutorial)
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
  local TYPE_WIDTH = 8
  local displayer = require("telescope.pickers.entry_display").create({
    separator = " ",
    items = { { width = TYPE_WIDTH }, { remaining = true } },
  })
  local picker
  -- telescope cuts a remaining column at the window edge without a mark, so
  -- the prompt is cut here, with an ellipsis only when it does not fit
  local function fit(text)
    local width = vim.api.nvim_win_get_width(picker.results_win) - TYPE_WIDTH - 1 - #picker.selection_caret
    return require("plenary.strings").truncate(text, width)
  end
  local requests = vim.tbl_filter(function(request)
    return REOPENABLE[request.operation]
  end, require("99").__get_state().tracking:successful())
  -- completed_at comes from providers/claude; a request from before it sorts last
  table.sort(requests, function(a, b)
    return (a.data.completed_at or 0) > (b.data.completed_at or 0)
  end)

  picker = require("telescope.pickers").new({}, {
    prompt_title = "99 History",
    finder = require("telescope.finders").new_table({
      results = requests,
      entry_maker = function(request)
        local prompt = one_line(request.user_prompt)
        return {
          value = request,
          ordinal = request.operation .. " " .. prompt,
          display = function()
            return displayer({ { request.operation, "History99Type" }, fit(prompt) })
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
  picker:find()
end

vim.api.nvim_set_hl(0, "History99Type", { default = true, link = "Constant" })

return M
