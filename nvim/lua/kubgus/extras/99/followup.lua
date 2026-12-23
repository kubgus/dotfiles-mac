-- continues the claude session behind a vibe's quickfix list. the list keeps
-- the session in its context; a follow-up's prompt goes into the list when it
-- is submitted, and claude's rows go under it when they arrive.
local finished = require("kubgus.extras.99.finished")
local labels = require("kubgus.extras.99.labels")
local prompt = require("kubgus.extras.99.prompt")
local windows = require("kubgus.extras.99.windows")

local M = {}

-- by 99 request id: the claude session to resume and the quickfix list that
-- gets the new rows
local followups = {}

-- by quickfix list id: the follow-ups whose prompt rows are in the list and
-- whose reply is not, oldest first. each knows its first row
local unanswered = {}

function M.get(xid)
  return followups[xid]
end

function M.forget(followup)
  local queue = unanswered[followup.qf_id] or {}
  for i, f in ipairs(queue) do
    if f == followup then
      table.remove(queue, i)
      return
    end
  end
end

-- the user_data of a prompt row, which render_prompt_rows looks for
local PROMPT_ROW = "kubgus_99_prompt"
local PROMPT_NS = vim.api.nvim_create_namespace("kubgus_99_prompt_rows")

-- the prompt rows of the shown list in their own color, with a ">" between
-- the bars, where a line number would go: "|>| text"
local function render_prompt_rows()
  local list = vim.fn.getqflist({ qfbufnr = 0, items = 1 })
  if list.qfbufnr == 0 then
    return
  end
  vim.api.nvim_buf_clear_namespace(list.qfbufnr, PROMPT_NS, 0, -1)
  local lines = vim.api.nvim_buf_get_lines(list.qfbufnr, 0, -1, false)
  for index, item in ipairs(list.items) do
    if item.user_data == PROMPT_ROW and lines[index] then
      vim.api.nvim_buf_set_extmark(list.qfbufnr, PROMPT_NS, index - 1, 1, {
        virt_text = { { ">", "Qf99Prompt" } },
        virt_text_pos = "inline",
      })
      vim.api.nvim_buf_set_extmark(list.qfbufnr, PROMPT_NS, index - 1, 0, {
        end_col = #lines[index],
        hl_group = "Qf99Prompt",
      })
    end
  end
end

-- one row for each line of a prompt. the rows have no location, so :cnext
-- skips them
local function prompt_rows(prompt)
  return vim.tbl_map(function(line)
    return { text = line, valid = 0, user_data = PROMPT_ROW }
  end, vim.split(prompt, "\n"))
end

-- the prompt's rows go in the list before claude's rows arrive, and a
-- finished list is open again. an append fires no BufReadPost, so the rows
-- are rendered here
function M.show_prompt(followup, prompt)
  -- before the size is read: reopening a finished list adds a log row
  finished.reopen(followup.qf_id)
  local list = vim.fn.getqflist({ id = followup.qf_id, size = 0 })
  if list.id == 0 then
    return
  end
  local rows = prompt_rows(prompt)
  followup.first_row = list.size + 1
  vim.fn.setqflist({}, "a", { id = list.id, items = rows })
  vim.schedule(render_prompt_rows)
  unanswered[list.id] = unanswered[list.id] or {}
  table.insert(unanswered[list.id], followup)
end

-- opens the quickfix window on a 99 list with wrap on, as a reply or a prompt
-- row is prose that runs past the window. wrap belongs to the window, so it
-- stays when :colder or :cnewer shows another list there, until the window is
-- closed and opened again, which takes set.lua's default of no wrap
local function open_list()
  vim.cmd("copen")
  vim.wo.wrap = true
end

-- a follow-up's rows go under its prompt rows, in the list it continues, and
-- that list becomes the current one. a later prompt already shown stays below
-- them. false when the list has left the quickfix stack, which keeps ten
local function append(followup, request)
  local list = vim.fn.getqflist({ id = followup.qf_id, nr = 0, idx = 0, items = 0 })
  if list.id == 0 then
    return false
  end
  M.forget(followup)
  local rows = request:qfix_data()
  local later = unanswered[list.id] or {}
  if #later == 0 then
    vim.fn.setqflist({}, "a", { id = list.id, items = rows })
  else
    local items = list.items
    for i, row in ipairs(rows) do
      table.insert(items, later[1].first_row + i - 1, row)
    end
    for _, f in ipairs(later) do
      f.first_row = f.first_row + #rows
    end
    vim.fn.setqflist({}, "r", { id = list.id, items = items, idx = list.idx })
  end
  vim.cmd(list.nr .. "chistory")
  open_list()
  return true
end

-- opens the vibe prompt on the session behind the current quickfix list, if a
-- vibe made it. "current" is the list :colder and :cnewer last landed on, read
-- when the key is pressed, so it needs no quickfix window and does not depend
-- on which window has focus; the reply goes to that list even if another
-- becomes the current one before it arrives. false when no prompt opened
function M.continue_vibe()
  local list = vim.fn.getqflist({ id = 0, context = 0 })
  local session = type(list.context) == "table" and list.context.claude_session
  if not session then
    vim.notify("99: the current quickfix list does not come from a vibe")
    return false
  end
  followups[require("99").vibe()] = { session = session, qf_id = list.id }
end

function M.continue_vibe_with_reference()
  prompt.open_with_reference(M.continue_vibe)
end

-- a refill keeps the old extmarks and moves them onto other rows, so every
-- refill renders again. the fill still edits the buffer after BufReadPost, so
-- the render waits until it is done
local function color_prompt_rows()
  vim.api.nvim_set_hl(0, "Qf99Prompt", { default = true, link = "Constant" })
  vim.api.nvim_create_autocmd("BufReadPost", {
    group = vim.api.nvim_create_augroup("kubgus_99_prompt_rows", {}),
    pattern = "quickfix",
    callback = function()
      vim.schedule(render_prompt_rows)
    end,
  })
end

-- a follow-up's reply is rows in the list it continues, not an entry of its
-- own, so it leaves 99's memory before the sync that follows it writes the
-- history, where it would show as a second vibe
local function leave_history(request)
  local tracking = require("99").__get_state().tracking
  tracking.id_to_request[request.xid] = nil
  for i, tracked in ipairs(tracking.history) do
    if tracked == request then
      table.remove(tracking.history, i)
      break
    end
  end
end

-- replaces 99's open_qfix_for_request, which a finished vibe or search calls
-- through require("99"). 99's ran :copen in the current window, so a 99
-- prompt float open at that moment got the quickfix list, and it replaced the
-- current list. a vibe's list keeps its claude session in the list context
-- for continue_vibe, and in request.data, which 99 saves, for a list reopened
-- from the history after a restart. every list names its request in the
-- context, for marking it finished
local function replace_open_qfix()
  require("99").open_qfix_for_request = function(request)
    return windows.from_normal_window(function()
      local session = request.data.claude_session or request.claude_session
      if request.operation == "vibe" then
        request.data.claude_session = session
      end
      labels.save(request)
      local followup = followups[request.xid]
      -- a reply whose list is gone gets a list of its own below, so it stays
      -- in the history like any vibe
      if followup and append(followup, request) then
        leave_history(request)
        return
      end
      local items = request:qfix_data()
      if #items == 0 then
        vim.notify("99: there are no quickfix items to show")
        return
      end
      -- the prompt that made the list goes on top, as a follow-up's prompt
      -- goes above its reply. user_prompt is saved with the request, so a list
      -- reopened from the history has it too
      if type(request.user_prompt) == "string" and request.user_prompt ~= "" then
        items = vim.list_extend(prompt_rows(request.user_prompt), items)
      end
      -- a new list on the quickfix stack, where 99 replaced the current one,
      -- so :colder goes back to the list before it
      vim.fn.setqflist({}, " ", {
        title = finished.title(request),
        items = vim.list_extend(vim.list_slice(items), finished.initial_rows(request)),
        context = finished.context(request, request.operation == "vibe" and session or nil),
      })
      open_list()
    end)
  end
end

function M.setup()
  color_prompt_rows()
  replace_open_qfix()
end

return M
