-- a question, answered in the quickfix list. an ask is a vibe with one more 99
-- rule and its own label, so continue_vibe continues it. a follow-up is a
-- plain vibe without the rule, so it can edit files.
local labels = require("kubgus.extras.99.labels")
local prompt = require("kubgus.extras.99.prompt")

local M = {}

-- adds to the vibe instructions and contradicts none: the output rules stay
local ASK_RULE = {
  "This <Prompt> is a question, so to implement it is to answer it, with no change to the project's files.",
  "The NOTES are the answer, each on the location it is about, the direct answer first.",
}

-- a rule is a file 99 inlines into the prompt as <name>...</name>
local function ask_rule()
  local path = vim.fn.tempname()
  vim.fn.writefile(ASK_RULE, path)
  return { name = "ask", path = path }
end

function M.ask()
  labels.set(require("99").vibe({ additional_rules = { ask_rule() } }), "ask")
  vim.api.nvim_win_set_config(0, { title = " 99 Ask " })
end

function M.ask_with_reference()
  prompt.open_with_reference(M.ask)
end

return M
