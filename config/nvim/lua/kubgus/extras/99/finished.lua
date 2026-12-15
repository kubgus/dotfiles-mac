-- marks 99's vibes and searches as finished. the mark is data.finished_at on
-- the request, which 99 saves with the rest of its data, so the history picker
-- shows it and it survives a restart. a vibe and its follow-ups share one
-- quickfix list and one claude session, so they are marked together. a
-- finished list shows a light blue "finished" line under its last row.
local store = require("kubgus.extras.99.history_store")

local M = {}

local NS = vim.api.nvim_create_namespace("kubgus_99_finished")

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

-- the request behind a quickfix list, nil for another list or a request that
-- has left the history
local function request_of(list)
  local xid = type(list.context) == "table" and list.context[XID]
  return xid and tracking().id_to_request[xid] or nil
end

-- the finished line of the shown list. a virtual line, not a row, so it is no
-- item to :cnext to and moves no row number a follow-up keeps. it hangs under
-- the last line, so every change to the rows renders again
function M.render()
  local list = vim.fn.getqflist({ qfbufnr = 0, context = 0 })
  local buf = list.qfbufnr
  if buf == 0 or not vim.api.nvim_buf_is_loaded(buf) then
    return
  end
  vim.api.nvim_buf_clear_namespace(buf, NS, 0, -1)
  local request = request_of(list)
  local count = vim.api.nvim_buf_line_count(buf)
  if request and count > 0 and all_finished(group(request)) then
    vim.api.nvim_buf_set_extmark(buf, NS, count - 1, 0, {
      virt_lines = { { { "finished", "Qf99Finished" } } },
    })
  end
end

-- every list on the quickfix stack gets the title its request's state gives
local function refresh_titles()
  for nr = 1, vim.fn.getqflist({ nr = "$" }).nr do
    -- by number, not id: with both, the id wins, and 0 means the current list
    local list = vim.fn.getqflist({ nr = nr, context = 0, title = 0 })
    local request = request_of(list)
    if request then
      local title = M.title(request)
      if list.title ~= title then
        vim.fn.setqflist({}, "a", { nr = nr, title = title })
      end
    end
  end
  M.render()
end

-- finished when some of its group is not, unfinished when all of it is.
-- returns the new state
function M.toggle(request)
  local requests = group(request)
  local finished = not all_finished(requests)
  store.set_finished(requests, finished)
  refresh_titles()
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
    refresh_titles()
  end
end

-- the line is drawn again whenever the quickfix buffer is filled, as :colder
-- and :cnewer do, after the fill is done
function M.setup()
  vim.api.nvim_set_hl(0, "Qf99Finished", { default = true, fg = "#89ddff" })
  vim.api.nvim_create_autocmd("BufReadPost", {
    group = vim.api.nvim_create_augroup("kubgus_99_finished", {}),
    pattern = "quickfix",
    callback = function()
      vim.schedule(M.render)
    end,
  })
end

return M
