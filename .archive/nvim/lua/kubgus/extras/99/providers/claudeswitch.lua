-- the claude provider with claudeswitch in front: the last picked account,
-- the operator rules appended, no plugin or connectors per request. claudeswitch
-- shares ~/.claude/projects across accounts, so a session started by either
-- provider resumes under the other.
local ClaudeProvider = require("kubgus.extras.99.providers.claude")

local ClaudeSwitchProvider = setmetatable({}, { __index = ClaudeProvider })

function ClaudeSwitchProvider._command_prefix()
  return { "claudeswitch", "last", "--mode", "operator", "--" }
end

function ClaudeSwitchProvider._get_provider_name()
  return "ClaudeSwitchProvider"
end

return ClaudeSwitchProvider
