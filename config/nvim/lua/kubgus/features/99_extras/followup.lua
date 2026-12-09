-- continues the claude session behind a vibe's quickfix list. the list keeps
-- the session in its context; a follow-up's prompt goes into the list when it
-- is submitted, and claude's rows go under it when they arrive.
local windows = require("kubgus.features.99_extras.windows")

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

-- one "> " row for each line of the prompt, before claude's rows arrive. the
-- rows have no location, so :cnext skips them
function M.show_prompt(followup, prompt)
  local list = vim.fn.getqflist({ id = followup.qf_id, size = 0 })
  if list.id == 0 then
    return
  end
  local rows = vim.tbl_map(function(line)
    return { text = "> " .. line, valid = 0 }
  end, vim.split(prompt, "\n"))
  followup.first_row = list.size + 1
  vim.fn.setqflist({}, "a", { id = list.id, items = rows })
  unanswered[list.id] = unanswered[list.id] or {}
  table.insert(unanswered[list.id], followup)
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
  vim.cmd("copen")
  return true
end

-- opens the vibe prompt on the session behind the current quickfix list, if a
-- vibe made it
function M.continue_vibe()
  local list = vim.fn.getqflist({ id = 0, context = 0 })
  local session = type(list.context) == "table" and list.context.claude_session
  if not session then
    vim.notify("99: the current quickfix list does not come from a vibe")
    return
  end
  followups[require("99").vibe()] = { session = session, qf_id = list.id }
  vim.cmd("startinsert")
end

-- the follow-up prompt rows in their own color. a syntax match follows the
-- text, so it needs no redraw when a list is refilled or swapped. it must come
-- after syntax/qf.vim, which this autocmd runs before: at the same column the
-- last defined item wins. the group keeps it from the au! Syntax in
-- synload.vim, which drops every ungrouped one
local function color_prompt_rows()
  vim.api.nvim_set_hl(0, "Qf99Prompt", { default = true, link = "Special" })
  vim.api.nvim_create_autocmd("Syntax", {
    group = vim.api.nvim_create_augroup("kubgus_99_prompt_rows", {}),
    pattern = "qf",
    callback = function(ev)
      vim.schedule(function()
        if vim.api.nvim_buf_is_valid(ev.buf) then
          vim.api.nvim_buf_call(ev.buf, function()
            vim.cmd([[syntax match Qf99Prompt /^|| > .*$/]])
          end)
        end
      end)
    end,
  })
end

-- a finished vibe or search runs :copen in the current window, so a 99 prompt
-- float open at that moment gets the quickfix list. 99 calls it through
-- require("99"), so replacing the field reaches it. a vibe's list keeps its
-- claude session in the list context for continue_vibe, and in request.data,
-- which 99 saves, for a list reopened from 99's request history after a restart
local function wrap_open_qfix()
  local _99 = require("99")
  local open_qfix_for_request = _99.open_qfix_for_request
  _99.open_qfix_for_request = function(request)
    return windows.from_normal_window(function()
      local session = request.data.claude_session or request.claude_session
      if request.operation == "vibe" then
        request.data.claude_session = session
      end
      local followup = followups[request.xid]
      if followup and append(followup, request) then
        return
      end
      open_qfix_for_request(request)
      if request.operation == "vibe" and session then
        vim.fn.setqflist({}, "a", { context = { claude_session = session } })
      end
    end)
  end
end

function M.setup()
  color_prompt_rows()
  wrap_open_qfix()
end

return M
