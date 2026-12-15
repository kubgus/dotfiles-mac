-- marks 99's vibes and searches as finished. the mark is data.finished_at on
-- the request, which 99 saves with the rest of its data, so the history picker
-- shows it and it survives a restart. a vibe and its follow-ups share one
-- quickfix list and one claude session, so they are marked together. each
-- change of the mark goes into the list as a row, like a prompt or a reply:
-- "Marked as finished" in light blue, "Marked as unfinished" in gray.
local store = require("kubgus.extras.99.history_store")

local M = {}

local NS = vim.api.nvim_create_namespace("kubgus_99_finished")

-- the user_data of the log rows, which render and logged_state look for
local FINISHED_ROW = "kubgus_99_finished"
local UNFINISHED_ROW = "kubgus_99_unfinished"

-- a log row has no location, so :cnext skips it
local function log_row(finished)
  return {
    text = finished and "Marked as finished" or "Marked as unfinished",
    valid = 0,
    user_data = finished and FINISHED_ROW or UNFINISHED_ROW,
  }
end

-- what the last log row of a list's items says. a list with none is unfinished
local function logged_state(items)
  local state = false
  for _, item in ipairs(items) do
    if item.user_data == FINISHED_ROW then
      state = true
    elseif item.user_data == UNFINISHED_ROW then
      state = false
    end
  end
  return state
end

-- the context key of a quickfix list that names the request behind it
local XID = "kubgus_99_xid"

local function tracking()
  return require("99").__get_state().tracking
end

function M.is(request)
  return request.data.finished_at ~= nil
end

-- the requests that stand for one quickfix list: a vibe with its follow-ups,
-- or a search alone. the request itself is always in it; another not yet
-- saved as a success is left out
local function group(request)
  local session = request.data.claude_session
  if request.operation ~= "vibe" or not session then
    return { request }
  end
  return vim.tbl_filter(function(other)
    return other == request
      or other.state == "success" and other.operation == "vibe" and other.data.claude_session == session
  end, tracking().history)
end

local function all_finished(requests)
  return vim.iter(requests):all(M.is)
end

-- the title of the list a request makes
function M.title(request)
  return all_finished(group(request)) and "99 Results (finished)" or "99 Results"
end

-- the context of the list a request makes, which names the request again
function M.context(request, session)
  return { [XID] = request.xid, claude_session = session }
end

-- the rows a new list starts with besides its results: a list made from a
-- finished request, opened again from the history, starts marked
function M.initial_rows(request)
  return all_finished(group(request)) and { log_row(true) } or {}
end

-- the request behind a quickfix list, nil for another list or a request that
-- has left the history
local function request_of(list)
  local xid = type(list.context) == "table" and list.context[XID]
  return xid and tracking().id_to_request[xid] or nil
end

-- the log rows of the shown list in their color, over the whole line. an
-- append fires no BufReadPost, so the rows are rendered after one
function M.render()
  local list = vim.fn.getqflist({ qfbufnr = 0, items = 0 })
  local buf = list.qfbufnr
  if buf == 0 or not vim.api.nvim_buf_is_loaded(buf) then
    return
  end
  vim.api.nvim_buf_clear_namespace(buf, NS, 0, -1)
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  for index, item in ipairs(list.items) do
    local group_name = (item.user_data == FINISHED_ROW and "Qf99Finished")
      or (item.user_data == UNFINISHED_ROW and "Qf99Unfinished")
    if group_name and lines[index] then
      vim.api.nvim_buf_set_extmark(buf, NS, index - 1, 0, { end_col = #lines[index], hl_group = group_name })
    end
  end
end

-- every list on the quickfix stack gets the title its request's state gives,
-- and a log row when the state is not the one its last log row says
local function refresh_lists()
  for nr = 1, vim.fn.getqflist({ nr = "$" }).nr do
    -- by number, not id: with both, the id wins, and 0 means the current list
    local list = vim.fn.getqflist({ nr = nr, context = 0, title = 0, items = 0 })
    local request = request_of(list)
    if request then
      local finished = all_finished(group(request))
      local what = { nr = nr }
      if list.title ~= M.title(request) then
        what.title = M.title(request)
      end
      if logged_state(list.items) ~= finished then
        what.items = { log_row(finished) }
      end
      if what.title or what.items then
        vim.fn.setqflist({}, "a", what)
      end
    end
  end
  vim.schedule(M.render)
end

-- finished when some of its group is not, unfinished when all of it is.
-- returns the new state
function M.toggle(request)
  local requests = group(request)
  local finished = not all_finished(requests)
  store.set_finished(requests, finished)
  refresh_lists()
  return finished
end

function M.toggle_list()
  local list = vim.fn.getqflist({ id = 0, context = 0 })
  local request = request_of(list)
  if not request then
    vim.notify("99: the current quickfix list does not come from a vibe or search still in the history")
    return
  end
  vim.notify(M.toggle(request) and "99: marked finished" or "99: marked unfinished")
end

-- a follow-up submitted in a finished list is new work in it, so the list is
-- open again
function M.reopen(qf_id)
  local request = request_of(vim.fn.getqflist({ id = qf_id, context = 0 }))
  if not request then
    return
  end
  local requests = group(request)
  if vim.iter(requests):any(M.is) then
    store.set_finished(requests, false)
    refresh_lists()
  end
end

-- the rows are colored again whenever the quickfix buffer is filled, as
-- :colder and :cnewer do, after the fill is done
function M.setup()
  vim.api.nvim_set_hl(0, "Qf99Finished", { default = true, fg = "#89ddff" })
  vim.api.nvim_set_hl(0, "Qf99Unfinished", { default = true, link = "Comment" })
  vim.api.nvim_create_autocmd("BufReadPost", {
    group = vim.api.nvim_create_augroup("kubgus_99_finished", {}),
    pattern = "quickfix",
    callback = function()
      vim.schedule(M.render)
    end,
  })
end

return M
