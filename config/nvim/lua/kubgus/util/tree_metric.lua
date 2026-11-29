-- A right-aligned value on each nvim-tree row, from a pluggable metric.
--
-- A metric only measures files. This module sums those values into every
-- ancestor directory, keeps them cached, and redraws the tree when a scan
-- lands - so a new metric (sizes, say) is a scan and a format, nothing more.
-- Nothing shows for a node until its value is known: no placeholder.
local api = require("nvim-tree.api")

local M = {}

---@class kubgus.TreeMetric
---Calls done with a value for each file under path (path may be one file); returns a cancel.
---@field scan fun(path: string, done: fun(values: table<string, integer>)): fun()
---@field format fun(value: integer): string

local HIGHLIGHT = "NvimTreeMetric"
local DIMMING = 0.3 -- 0 is Comment's colour, 1 is the background

-- Floored, so a value never reads larger than it is and never rounds up into
-- the next unit: 1000 -> 1k, 2450 -> 2.4k, 12900 -> 12k.
local function compact(n)
  for _, unit in ipairs({ { 1e6, "M" }, { 1e3, "k" } }) do
    local scaled = n / unit[1]
    if scaled >= 10 then
      return math.floor(scaled) .. unit[2]
    end
    if scaled >= 1 then
      return (string.format("%.1f", math.floor(scaled * 10) / 10):gsub("%.0$", "")) .. unit[2]
    end
  end
  return tostring(n)
end

-- tokei counts an embedded language - a fenced block in Markdown, the script in
-- a .vue - as a blob beside the file's own stats, so the file total needs them.
local function code_lines(stats)
  local total = stats.code
  for _, blob in pairs(stats.blobs) do
    total = total + code_lines(blob)
  end
  return total
end

-- The excludes match the `linesofcode` alias in zprofile. --hidden because the
-- tree shows dotfiles, which tokei skips by default; .git then needs excluding.
local TOKEI = { "tokei", "--files", "--hidden", "--output", "json" }
for _, dir in ipairs({ "target", "node_modules", ".git", ".next", ".vercel", ".cache", "dist" }) do
  vim.list_extend(TOKEI, { "--exclude", dir })
end

local has_warned = false

---@type kubgus.TreeMetric
M.lines = {
  scan = function(path, done)
    if vim.fn.executable("tokei") == 0 then
      if not has_warned then
        has_warned = true
        vim.notify("tokei is not installed, nvim-tree shows no line counts", vim.log.levels.WARN)
      end
      return function() end
    end
    local is_cancelled = false
    local cmd = vim.list_extend(vim.deepcopy(TOKEI), { path })
    local proc = vim.system(cmd, { text = true }, function(result)
      if is_cancelled then
        return
      end
      vim.schedule(function()
        if result.code ~= 0 then
          vim.notify(("tokei failed on %s: %s"):format(path, result.stderr), vim.log.levels.ERROR)
          return
        end
        local values = {}
        for language, report in pairs(vim.json.decode(result.stdout)) do
          if language ~= "Total" then
            for _, file in ipairs(report.reports) do
              values[file.name] = code_lines(file.stats)
            end
          end
        end
        done(values)
      end)
    end)
    return function()
      is_cancelled = true
      proc:kill("sigterm")
    end
  end,
  format = compact,
}

local state = {
  metric = M.lines,
  is_enabled = true,
  root = nil, ---@type string? the tree root the values belong to
  values = {}, ---@type table<string, integer> files and their ancestor directories
  cancel = nil, ---@type fun()?
}

local function add(file, delta)
  state.values[file] = (state.values[file] or 0) + delta
  for dir in vim.fs.parents(file) do
    state.values[dir] = (state.values[dir] or 0) + delta
    if dir == state.root then
      return
    end
  end
end

local function scan_root(root)
  if state.cancel then
    state.cancel()
  end
  state.root = root
  state.cancel = state.metric.scan(root, function(files)
    -- Reset only now: a save during the scan has already moved the old values,
    -- and this scan counts that file again.
    state.cancel = nil
    state.values = {}
    for file, value in pairs(files) do
      add(file, value)
    end
    api.tree.reload()
  end)
end

-- One saved file is cheap to measure again; only its difference moves up the tree.
local function rescan_file(file)
  if not (state.is_enabled and state.root and vim.startswith(file, state.root .. "/")) then
    return
  end
  state.metric.scan(file, function(files)
    if not vim.startswith(file, state.root .. "/") then
      return
    end
    add(file, (files[file] or 0) - (state.values[file] or 0))
    api.tree.reload()
  end)
end

-- Creates, removes and renames come in bursts (a paste, a multi-delete); wait
-- for the burst to end, then scan the whole root once.
local debounce = assert(vim.uv.new_timer())
local function rescan_root_soon()
  debounce:start(500, 0, vim.schedule_wrap(function()
    if state.is_enabled and state.root then
      scan_root(state.root)
    end
  end))
end

M.Decorator = api.Decorator:extend()

-- nvim-tree constructs the decorator again on every render, so all state lives
-- in the module, not on the instance.
function M.Decorator:new()
  self.enabled = state.is_enabled
  self.highlight_range = "none"
  self.icon_placement = "right_align"
end

-- Zero is hidden: tokei counts Markdown prose as comments, and a 0 beside every
-- README says nothing.
function M.Decorator:icons(node)
  local value = state.values[node.absolute_path]
  if not value or value == 0 then
    return nil
  end
  return { { str = state.metric.format(value), hl = { HIGHLIGHT } } }
end

function M.toggle()
  state.is_enabled = not state.is_enabled
  if state.cancel then
    state.cancel()
    state.cancel = nil
  end
  state.root = nil
  state.values = {}
  api.tree.reload()
end

function M.setup()
  local group = vim.api.nvim_create_augroup("KubgusTreeMetric", {})
  -- Comment's gray moved part of the way to the background, so it follows the
  -- theme. A theme with no background colour has nothing to blend toward.
  local function set_highlight()
    local fg = vim.api.nvim_get_hl(0, { name = "Comment", link = false }).fg
    local bg = vim.api.nvim_get_hl(0, { name = "Normal", link = false }).bg
    if not (fg and bg) then
      vim.api.nvim_set_hl(0, HIGHLIGHT, { link = "Comment" })
      return
    end
    local blended = 0
    for shift = 0, 16, 8 do
      local f, b = bit.band(bit.rshift(fg, shift), 0xff), bit.band(bit.rshift(bg, shift), 0xff)
      blended = blended + bit.lshift(math.floor(f + (b - f) * DIMMING + 0.5), shift)
    end
    vim.api.nvim_set_hl(0, HIGHLIGHT, { fg = blended })
  end
  set_highlight()
  vim.api.nvim_create_autocmd("ColorScheme", { group = group, callback = set_highlight })
  vim.api.nvim_create_autocmd("BufWritePost", {
    group = group,
    callback = function(args)
      rescan_file(vim.api.nvim_buf_get_name(args.buf))
    end,
  })

  local Event = api.events.Event
  api.events.subscribe(Event.TreeRendered, function()
    local root = api.tree.get_nodes().absolute_path
    if state.is_enabled and root ~= state.root then
      scan_root(root)
    end
  end)
  for _, event in ipairs({ Event.FileCreated, Event.FileRemoved, Event.FolderRemoved, Event.NodeRenamed }) do
    api.events.subscribe(event, rescan_root_soon)
  end
end

return M
