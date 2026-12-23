-- pickers for the provider, the model and the effort of the next 99 request.
-- 99's provider picker would offer its stock providers, which have no
-- sessions, and reset the model; its model picker preselects in a way that
-- the typed text cannot move. these three share one picker instead.
local ClaudeProvider = require("kubgus.extras.99.providers.claude")

local M = {}

local PROVIDERS = {
  claude = ClaudeProvider,
  claudeswitch = require("kubgus.extras.99.providers.claudeswitch"),
}

-- a telescope list of items with current selected and named in the title;
-- on_choice gets the item. the "closest" strategy keeps current selected only
-- while nothing is typed, then follows the best match, so "claude" does not
-- stay on claudeswitch
local function pick(title, items, current, on_choice)
  local actions = require("telescope.actions")
  local action_state = require("telescope.actions.state")
  local current_index = vim.fn.index(items, current) + 1
  require("telescope.pickers")
    .new({}, {
      prompt_title = string.format("99: %s (current: %s)", title, current),
      default_selection_index = current_index > 0 and current_index or nil,
      selection_strategy = "closest",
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
  local _99 = require("99")
  _99.get_provider().fetch_models(function(models)
    pick("Model", models, _99.get_model(), function(model)
      _99.set_model(model)
      vim.notify("99: model set to " .. model)
    end)
  end)
end

function M.pick_effort()
  local items = vim.list_extend({ "default" }, ClaudeProvider.EFFORTS)
  pick("Effort", items, ClaudeProvider.effort or "default", function(effort)
    ClaudeProvider.effort = effort ~= "default" and effort or nil
    vim.notify("99: effort set to " .. effort)
  end)
end

return M
