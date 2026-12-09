-- 99's finished requests of this startup directory in a telescope picker,
-- newest first: the type in orange, then the prompt. enter opens the entry
-- again: a vibe or a search as its quickfix list, a tutorial in its split.
local M = {}

-- 99 reopens these; a visual request's result is already in the buffer
local REOPENABLE = { vibe = true, search = true, tutorial = true }

-- how many finished requests of each type 99 keeps across restarts. 99's own
-- defaults are 1 vibe, 1 search and 3 tutorials, and its setup does not pass
-- this on, so the internal tracking setup takes it
function M.keep(counts)
  require("99.state.tracking").setup({ serialize_counts = counts })
end

local function open(request)
  local _99 = require("99")
  if request.operation == "tutorial" then
    _99.open_tutorial(request)
  else
    _99.open_qfix_for_request(request)
  end
end

function M.pick()
  local actions = require("telescope.actions")
  local action_state = require("telescope.actions.state")
  local displayer = require("telescope.pickers.entry_display").create({
    separator = " ",
    items = { { width = 8 }, { remaining = true } },
  })
  local requests = vim.tbl_filter(function(request)
    return REOPENABLE[request.operation]
  end, require("99").__get_state().tracking:successful())
  -- completed_at comes from providers/claude; a request from before it sorts last
  table.sort(requests, function(a, b)
    return (a.data.completed_at or 0) > (b.data.completed_at or 0)
  end)

  require("telescope.pickers")
    .new({}, {
      prompt_title = "99 History",
      finder = require("telescope.finders").new_table({
        results = requests,
        entry_maker = function(request)
          local prompt = vim.split(request.user_prompt, "\n")[1]
          return {
            value = request,
            ordinal = request.operation .. " " .. request.user_prompt,
            display = function()
              return displayer({ { request.operation, "History99Type" }, prompt })
            end,
          }
        end,
      }),
      sorter = require("telescope.config").values.generic_sorter({}),
      attach_mappings = function(prompt_buf)
        actions.select_default:replace(function()
          local entry = action_state.get_selected_entry()
          actions.close(prompt_buf)
          if entry then
            open(entry.value)
          end
        end)
        return true
      end,
    })
    :find()
end

vim.api.nvim_set_hl(0, "History99Type", { default = true, link = "Constant" })

return M
