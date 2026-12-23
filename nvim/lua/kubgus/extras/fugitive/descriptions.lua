-- a one-line description of a file's diff from Haiku, cached on disk under a
-- hash of everything that shapes it, so the same diff is not sent twice.
local M = {}

local MODEL = "claude-haiku-5-5"
local EFFORT = "high"
local PROMPT = [[
You describe one file's git diff for a row in a quickfix list. Reply with one
plain-text line of at most 60 characters that says what the change does. No
preamble, quotes, Markdown or file name.]]
-- each description is a whole claude process, so stepping fast through a list must not start them all at once
local LIMIT = 4
local CACHE_DIR = vim.fn.stdpath("cache") .. "/kubgus-descriptions"
local CACHE_SECONDS = 30 * 24 * 60 * 60

-- the requests waiting for a process, oldest first, and the number of processes running
local queue = {}
local running = 0

-- a changed file, base, prompt or model gives another key, so no cached description is ever out of date
function M.key(diff)
  return vim.fn.sha256(table.concat({ MODEL, EFFORT, PROMPT, diff }, "\n"))
end

-- the cached description, or nil when there is none
function M.read_cached(key)
  local file = io.open(CACHE_DIR .. "/" .. key)
  if not file then
    return nil
  end
  local description = file:read("*a")
  file:close()
  return description
end

-- written beside its final name and renamed, so another nvim never reads half a file
local function write_cached(key, description)
  vim.fn.mkdir(CACHE_DIR, "p")
  local path = CACHE_DIR .. "/" .. key
  local partial = path .. "." .. vim.uv.os_getpid()
  local file = assert(io.open(partial, "w"))
  file:write(description)
  file:close()
  assert(vim.uv.fs_rename(partial, path))
end

-- deletes the descriptions written more than CACHE_SECONDS ago
function M.prune_cache()
  for name in vim.fs.dir(CACHE_DIR) do
    local path = CACHE_DIR .. "/" .. name
    local stat = vim.uv.fs_stat(path)
    if stat and os.time() - stat.mtime.sec > CACHE_SECONDS then
      vim.uv.fs_unlink(path)
    end
  end
end

local function start_next()
  if running >= LIMIT or #queue == 0 then
    return
  end

  local request = table.remove(queue, 1)
  vim.system({
    "claudeswitch", "last", "--mode", "clean", "--",
    "--model", MODEL, "--effort", EFFORT,
    "--tools", "", "--strict-mcp-config", "--no-session-persistence",
    "--system-prompt", PROMPT,
    "--print", "Describe this diff.",
  }, { cwd = request.root, text = true, stdin = request.diff }, vim.schedule_wrap(function(result)
    running = running - 1
    start_next()
    local description = vim.split(vim.trim(result.stdout), "\n")[1]
    if result.code ~= 0 then
      request.on_done(nil, result.stderr)
    elseif description == "" then
      request.on_done(nil)
    else
      write_cached(M.key(request.diff), description)
      request.on_done(description)
    end
  end))
  running = running + 1
end

-- asks Haiku to describe diff and calls on_done(description), or on_done(nil, stderr) with stderr only if the call failed
-- the full diff goes to Anthropic, secrets in tracked files included, and the calls count against the
-- last picked account's usage limits; both accepted on 2026-12-08
function M.request(root, diff, on_done)
  table.insert(queue, { root = root, diff = diff, on_done = on_done })
  start_next()
end

return M
