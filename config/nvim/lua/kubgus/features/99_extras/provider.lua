-- the stock ClaudeCodeProvider with claudeswitch in front: the last picked
-- account, operator.md appended, no plugin or connectors per request. each
-- request names its claude session, so a follow-up can resume it.
local followups = require("kubgus.features.99_extras.followup")

local BaseProvider = require("99").Providers.BaseProvider

-- 99 reads only TEMP_FILE and drops claude's reply, so a question asked the
-- usual way would reach no one. a vibe's location lines go to the quickfix
-- list, where a follow-up answers in the same session
local HEADLESS_NOTE = [[
This run is non-interactive: no person reads your reply, and no one can answer
while you work. Where your instructions say to ask first, do not take that
action. Write the question into TEMP_FILE in the form the output rules allow:
as the NOTES of a location line, as a comment above the unchanged selection, or
as the tutorial. The person reads location lines and can answer in a later turn
of this session, so put a question on the line it concerns, and do not guess
the answer.]]

-- a version 4 UUID, the form claude --session-id takes
local function new_uuid()
  local b = { vim.uv.random(16):byte(1, 16) }
  b[7] = bit.bor(bit.band(b[7], 0x0f), 0x40)
  b[9] = bit.bor(bit.band(b[9], 0x3f), 0x80)
  return string.format("%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x", unpack(b))
end

local ClaudeSwitchProvider = setmetatable({}, { __index = BaseProvider })

function ClaudeSwitchProvider._build_command(_, query, context)
  local followup = followups.get(context.xid)
  local session_args
  if followup then
    context.claude_session = followup.session
    session_args = { "--resume", followup.session }
  else
    context.claude_session = new_uuid()
    session_args = { "--session-id", context.claude_session }
  end
  return vim.list_extend(vim.list_extend({ "claudeswitch", "last", "--mode", "operator", "--" }, session_args), {
    "--append-system-prompt", HEADLESS_NOTE,
    "--dangerously-skip-permissions",
    "--model", context.model,
    "--print", query,
  })
end

-- by claude session: the follow-ups waiting for the running turn of that
-- session to end. two claude --print runs on one session at once fork it, and
-- the next turn sees only one of them. a session is a key here while one of
-- its follow-ups runs
local session_queues = {}

local function start_next(session)
  local start = table.remove(session_queues[session], 1)
  if not start then
    session_queues[session] = nil
    return
  end
  start()
end

-- follow-ups of one session run one at a time. a waiting one is tracked by 99
-- at once, so stop_all_requests cancels it too, and it never starts
function ClaudeSwitchProvider:make_request(query, context, observer)
  local followup = followups.get(context.xid)
  if not followup then
    return BaseProvider.make_request(self, query, context, observer)
  end
  followups.show_prompt(followup, context.user_prompt)
  observer.on_start()
  local session = followup.session
  local queued_observer = setmetatable({
    on_start = function() end,
    on_complete = function(status, text)
      observer.on_complete(status, text)
      followups.forget(followup)
      start_next(session)
    end,
  }, { __index = observer })
  local function start()
    if context:is_cancelled() then
      queued_observer.on_complete("cancelled", "")
      return
    end
    BaseProvider.make_request(self, query, context, queued_observer)
  end
  if session_queues[session] then
    table.insert(session_queues[session], start)
    return
  end
  session_queues[session] = {}
  start()
end

function ClaudeSwitchProvider._get_provider_name()
  return "ClaudeSwitchProvider"
end

function ClaudeSwitchProvider._get_default_model()
  return "claude-sonnet-5-5"
end

return ClaudeSwitchProvider
