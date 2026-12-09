-- the claude CLI as a 99 provider. each request names its claude session, so
-- a follow-up can resume it, and follow-ups of one session run one at a time.
-- the command starts with _command_prefix, which claudeswitch.lua overrides.
local followups = require("kubgus.extras.99.followup")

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
  local bit = require("bit")

  local b = { vim.uv.random(16):byte(1, 16) }
  b[7] = bit.bor(bit.band(b[7], 0x0f), 0x40)
  b[9] = bit.bor(bit.band(b[9], 0x3f), 0x80)

  local hex = vim.tbl_map(function(byte)
    return string.format("%02x", byte)
  end, b)

  return table.concat(hex, "", 1, 4)
    .. "-" .. table.concat(hex, "", 5, 6)
    .. "-" .. table.concat(hex, "", 7, 8)
    .. "-" .. table.concat(hex, "", 9, 10)
    .. "-" .. table.concat(hex, "", 11, 16)
end

local ClaudeProvider = setmetatable({}, { __index = BaseProvider })

-- claude --effort for every request, nil for claude's own default. a field of
-- this table, so a provider that inherits from it shares the setting
ClaudeProvider.effort = nil

ClaudeProvider.EFFORTS = { "low", "medium", "high", "xhigh", "max" }

function ClaudeProvider._command_prefix()
  return { "claude" }
end

function ClaudeProvider:_build_command(query, context)
  local followup = followups.get(context.xid)
  local command = self._command_prefix()
  if followup then
    context.claude_session = followup.session
    vim.list_extend(command, { "--resume", followup.session })
  else
    context.claude_session = new_uuid()
    vim.list_extend(command, { "--session-id", context.claude_session })
  end
  if self.effort then
    vim.list_extend(command, { "--effort", self.effort })
  end
  return vim.list_extend(command, {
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

-- 99 keeps no time with a request and saves its history grouped by type, so
-- the history picker sorts by this one. it goes in data, which 99 saves, once
-- the operation has filled data in
local function timed(context, observer)
  return setmetatable({
    on_complete = function(status, text)
      observer.on_complete(status, text)
      context.data.completed_at = os.time()
    end,
  }, { __index = observer })
end

-- follow-ups of one session run one at a time. a waiting one is tracked by 99
-- at once, so stop_all_requests cancels it too, and it never starts
function ClaudeProvider:make_request(query, context, observer)
  observer = timed(context, observer)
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

-- the claude CLI cannot list models, so 99's model picker gets the aliases,
-- which claude resolves to the latest model of each family
function ClaudeProvider.fetch_models(callback)
  callback({ "fable", "opus", "sonnet", "haiku" })
end

function ClaudeProvider._get_provider_name()
  return "ClaudeProvider"
end

function ClaudeProvider._get_default_model()
  return "sonnet"
end

return ClaudeProvider
