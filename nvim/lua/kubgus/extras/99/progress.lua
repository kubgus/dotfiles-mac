-- one fidget progress item per running 99 request. 99 has no events, so its
-- request list is polled.
local labels = require("kubgus.extras.99.labels")

local M = {}

-- counts characters, not bytes, so a multibyte prompt is never cut mid-character
local function shorten(text, max)
  if vim.fn.strchars(text) <= max then
    return text
  end
  return vim.fn.strcharpart(text, 0, max) .. "…"
end

function M.setup()
  local progress = require("fidget.progress")
  local handles = {}
  vim.uv.new_timer():start(0, 250, vim.schedule_wrap(function()
    for _, request in ipairs(require("99").__get_state().tracking:active()) do
      if not handles[request] then
        handles[request] = progress.handle.create({
          title = labels.of(request),
          message = shorten(vim.split(request.user_prompt, "\n")[1], 50),
          lsp_client = { name = "99" },
        })
      end
    end
    for request, handle in pairs(handles) do
      if request.state ~= "requesting" then
        handle:report({ message = request.state })
        handle:finish()
        handles[request] = nil
      end
    end
  end))
end

return M
