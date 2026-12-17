-- A travel session: nosleep keeps the Mac awake in a bag, musicremote lets the
-- phone drive Music. Each runs in its own tab as typed input to a shell, so
-- Ctrl-C leaves a prompt to start it again.
--
-- There is only ever one: both programs hold machine-wide state (sleep, a port),
-- so a second press selects the session that is already open.

local LABEL = "travel"

local function shell_tab(label, input)
  return {
    window_label = label,
    layout = rex.layout.block{
      flavor = "com.superlogical.terminal.shell",
      options = { cwd = os.getenv("HOME"), initial_input = input .. "\n" },
    },
  }
end

rex.action{
  name = "open_travel",
  title = "Open Travel Session",
  run = function()
    local list, err = rex.call("session.list")
    if err ~= nil then error(err, 0) end

    for _, session in ipairs(list.sessions or {}) do
      if session.label == LABEL then
        rex.client.queue("session.select", { session_id = session.session_id })
        return
      end
    end

    -- The last tab opens active: nosleep asks for a password at once.
    local created, create_err = rex.call("session.create", {
      label = LABEL,
      initial_windows = {
        shell_tab("musicremote", "musicremote"),
        shell_tab("nosleep", "nosleep"),
      },
    })
    if create_err ~= nil then error(create_err, 0) end
    rex.client.queue("session.select", { session_id = created.session_id })
  end,
}

rex.bind("cmd+o>t", "open_travel")
