-- 99's finished requests of this startup directory in a telescope picker,
-- newest first: the type in orange, then the prompt on one line. enter opens
-- the entry again: a vibe or a search as a new quickfix list, a tutorial in
-- its split. <C-d> moves the selected entries to the trash, and <C-t> opens
-- the trash, where enter restores an entry and <C-d> deletes it for good.
local store = require("kubgus.extras.99.history_store")
local tutorials = require("kubgus.extras.99.tutorials")

local M = {}

-- 99 reopens these; a visual request's result is already in the buffer
local REOPENABLE = { vibe = true, search = true, tutorial = true }

local TYPE_WIDTH = 8

-- the prompt on one line: its lines joined by single spaces
local function one_line(prompt)
  return vim.trim((prompt:gsub("%s*\n%s*", " ")))
end

local function open(request)
  local _99 = require("99")
  store.touch(request)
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

-- a picker over entries, each { type, prompt, value }. telescope cuts a
-- remaining column at the window edge without a mark, so the prompt is cut
-- here, with an ellipsis only when it does not fit. mappings gets the prompt
-- buffer and map, as attach_mappings does
local function list(title, entries, on_choice, mappings)
  local actions = require("telescope.actions")
  local action_state = require("telescope.actions.state")
  local displayer = require("telescope.pickers.entry_display").create({
    separator = " ",
    items = { { width = TYPE_WIDTH }, { remaining = true } },
  })
  local picker
  local function fit(text)
    local width = vim.api.nvim_win_get_width(picker.results_win) - TYPE_WIDTH - 1 - #picker.selection_caret
    return require("plenary.strings").truncate(text, width)
  end
  picker = require("telescope.pickers").new({}, {
    prompt_title = title,
    finder = require("telescope.finders").new_table({
      results = entries,
      entry_maker = function(entry)
        return {
          value = entry.value,
          ordinal = entry.type .. " " .. entry.prompt,
          display = function()
            return displayer({ { entry.type, "History99Type" }, fit(entry.prompt) })
          end,
        }
      end,
    }),
    sorter = require("telescope.config").values.generic_sorter({}),
    attach_mappings = function(prompt_buf, map)
      actions.select_default:replace(function()
        local selection = action_state.get_selected_entry()
        actions.close(prompt_buf)
        if selection then
          on_choice(selection.value)
        end
      end)
      mappings(prompt_buf, map)
      return true
    end,
  })
  picker:find()
end

-- deletes the selected entries from the picker and hands each to fn
local function remove_selected(prompt_buf, fn)
  local action_state = require("telescope.actions.state")
  action_state.get_current_picker(prompt_buf):delete_selection(function(selection)
    fn(selection.value)
  end)
end

local function by_last_use(a, b)
  return (a.used_at or a.completed_at or 0) > (b.used_at or b.completed_at or 0)
end

function M.pick_trash()
  local entries = store.trashed()
  table.sort(entries, function(a, b)
    return by_last_use(a.data, b.data)
  end)
  list("99 Trash", vim.tbl_map(function(entry)
    return { type = entry.data.type, prompt = one_line(entry.user_prompt), value = entry }
  end, entries), store.restore, function(prompt_buf, map)
    map({ "i", "n" }, "<C-d>", function()
      remove_selected(prompt_buf, store.delete)
    end)
  end)
end

function M.pick()
  local requests = vim.tbl_filter(function(request)
    return REOPENABLE[request.operation]
  end, require("99").__get_state().tracking:successful())
  table.sort(requests, function(a, b)
    return by_last_use(a.data, b.data)
  end)
  list("99 History", vim.tbl_map(function(request)
    return { type = request.operation, prompt = one_line(request.user_prompt), value = request }
  end, requests), open, function(prompt_buf, map)
    map({ "i", "n" }, "<C-d>", function()
      remove_selected(prompt_buf, store.move_to_trash)
    end)
    map({ "i", "n" }, "<C-t>", function()
      require("telescope.actions").close(prompt_buf)
      M.pick_trash()
    end)
  end)
end

vim.api.nvim_set_hl(0, "History99Type", { default = true, link = "Constant" })

return M
