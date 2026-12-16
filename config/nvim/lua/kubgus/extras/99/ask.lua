-- a question with a short answer. 99 has no operation for it, so an ask is a
-- tutorial with a 99 rule that overrides the tutorial instructions: the split,
-- the history and :w are a tutorial's, and the history lists it as one.
local prompt = require("kubgus.extras.99.prompt")

local M = {}

-- the title line stays: it names the buffer
local ASK_RULE = {
  "This overrides the instruction to craft a tutorial.",
  "The prompt is a question. Answer it directly, and as briefly as a correct answer allows.",
  "The first line is a Markdown heading that names the topic in a few words. The answer starts right after it.",
  "No introduction, no steps, no summary and no further headings, unless the question asks for them.",
  "Read the code the question is about before you answer, and name files as path:line.",
}

-- a rule is a file 99 inlines into the prompt as <name>...</name>
local function ask_rule()
  local path = vim.fn.tempname()
  vim.fn.writefile(ASK_RULE, path)
  return { name = "ask", path = path }
end

function M.ask()
  require("99").tutorial({ additional_rules = { ask_rule() } })
  vim.api.nvim_win_set_config(0, { title = " 99 Ask " })
end

function M.ask_with_reference()
  prompt.open_with_reference(M.ask)
end

return M
