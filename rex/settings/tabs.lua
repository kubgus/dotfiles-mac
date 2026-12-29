-- Rex's own cmd+number counts down the whole sidebar, across sessions. These count
-- within the current session, and cmd+9 is its last tab.

rex.action{
  name = "session_tab",
  title = "Go to Tab in Session",
  args = { index = "integer" },
  run = function(ctx, args)
    local view, err = rex.call("session.view", { session_id = ctx.session_id })
    if err ~= nil then error(err, 0) end

    local window = view.windows[args.index == -1 and #view.windows or args.index]
    if window == nil then return end
    rex.client.queue("session.select", { session_id = ctx.session_id, window_id = window.window_id })
  end,
}

for index = 1, 8 do
  rex.bind("cmd+" .. index, "session_tab", { index = index })
end
rex.bind("cmd+9", "session_tab", { index = -1 })
