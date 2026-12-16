-- a question, answered in the quickfix list. an ask is a vibe with one more 99
-- rule, so the history lists it as a vibe and continue_vibe continues it. a
-- follow-up is a plain vibe without the rule, so it can edit files.
local instructions = require("kubgus.extras.99.instructions")
local prompt = require("kubgus.extras.99.prompt")

local M = {}

-- a rule is a file 99 inlines into the prompt as <name>...</name>
local function ask_rule()
  local path = vim.fn.tempname()
  vim.fn.writefile(vim.split(instructions.ask, "\n"), path)
  return { name = "ask", path = path }
end

function M.ask()
  require("99").vibe({ additional_rules = { ask_rule() } })
  vim.api.nvim_win_set_config(0, { title = " 99 Ask " })
end

function M.ask_with_reference()
  prompt.open_with_reference(M.ask)
end

return M
