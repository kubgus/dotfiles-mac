-- pickers for the provider, the model and the effort of the next 99 request.
-- the model picker is 99's own, fed by the provider's fetch_models. 99's
-- provider picker would offer its stock providers, which have no sessions,
-- and reset the model, so the provider and effort pickers are these.
local ClaudeProvider = require("kubgus.extras.99.providers.claude")

local M = {}

local PROVIDERS = {
  claude = ClaudeProvider,
  claudeswitch = require("kubgus.extras.99.providers.claudeswitch"),
}

-- a telescope list of items, current named in the title; on_choice gets the
-- item. nothing is preselected: telescope keeps a preselected entry while the
-- typed text still matches it, so "claude" would pick claudeswitch
local function pick(title, items, current, on_choice)
  local actions = require("telescope.actions")
  local action_state = require("telescope.actions.state")
  require("telescope.pickers")
    .new({}, {
      prompt_title = string.format("99: %s (current: %s)", title, current),
      finder = require("telescope.finders").new_table({ results = items }),
      sorter = require("telescope.config").values.generic_sorter({}),
      attach_mappings = function(prompt_buf)
        actions.select_default:replace(function()
          local selection = action_state.get_selected_entry()
          actions.close(prompt_buf)
          if selection then
            on_choice(selection[1])
          end
        end)
        return true
      end,
    })
    :find()
end

-- the model stays: 99's set_provider would reset it to the provider's default
function M.pick_provider()
  local _99 = require("99")
  local names = vim.tbl_keys(PROVIDERS)
  table.sort(names)
  local current = vim.iter(names):find(function(name)
    return PROVIDERS[name] == _99.get_provider()
  end) or "?"
  pick("Provider", names, current, function(name)
    local model = _99.get_model()
    _99.set_provider(PROVIDERS[name])
    _99.set_model(model)
    vim.notify("99: provider set to " .. name)
  end)
end

function M.pick_model()
  require("99.extensions.telescope").select_model()
end

function M.pick_effort()
  local items = vim.list_extend({ "default" }, ClaudeProvider.EFFORTS)
  pick("Effort", items, ClaudeProvider.effort or "default", function(effort)
    ClaudeProvider.effort = effort ~= "default" and effort or nil
    vim.notify("99: effort set to " .. effort)
  end)
end

return M
