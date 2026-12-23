-- 99's history file, as this config keeps it. 99 writes only its finished
-- requests; this adds a trash and, for every entry, its last change, so that
-- each write can merge with the file on disk: two nvim instances in one
-- directory then add to one history instead of overwriting each other.
--
-- the file: { requests = 99's entries, kubgus_trash = trashed entries,
-- kubgus_status = { [uid] = { state = "history"|"trash"|"deleted", at = time } } }.
-- the newest change of an entry wins, and a deleted uid is remembered until
-- it is older than the history keeps, so a merge cannot bring it back.
-- an entry unused for max_age_days goes to the trash, and one trashed that
-- long is deleted, each when 99 starts.
local M = {}

local max_age_days = 30

-- by uid: the last change of each entry this instance knows
local status = {}
-- by uid: the trashed entries, serialized as 99 saves them
local trash = {}

local function age_cutoff()
  return os.time() - max_age_days * 24 * 60 * 60
end

local function read_json(path)
  local fh = io.open(path, "r")
  if not fh then
    return nil
  end
  local text = fh:read("*a")
  fh:close()
  local ok, obj = pcall(vim.json.decode, text)
  return ok and obj or nil
end

-- an entry's id, from its type, prompt and result, so every instance and
-- every start computes the same one with nothing stored. a stored id would
-- need a first write to give it, and a quick exit can write before that. a
-- tutorial's result is its original text, which a :w keeps in kubgus_origin
function M.uid(user_prompt, data)
  local result = data.response or data.kubgus_origin or table.concat(data.tutorial or {}, "\n")
  return vim.fn.sha256(table.concat({ data.type or "", user_prompt, result }, "\0"))
end

-- when an entry last changed: opened, saved or made
local function updated_at(data)
  return data.updated_at or data.completed_at or 0
end

local function entry_uid(entry)
  return M.uid(entry.user_prompt, entry.data)
end

local function set_status(uid, state)
  status[uid] = { state = state, at = os.time() }
end

local function state_of(uid)
  return status[uid] and status[uid].state or "history"
end

-- the finished requests in 99's memory, by uid. a request still running has
-- no result yet and is left alone
local function memory_requests()
  local by_uid = {}
  for _, request in ipairs(require("99").__get_state().tracking.history) do
    if request.state == "success" then
      by_uid[M.uid(request.user_prompt, request.data)] = request
    end
  end
  return by_uid
end

-- makes 99's memory hold exactly the entries in history state: it drops the
-- trashed and deleted ones, loads the ones another instance added and takes
-- the newer copy of one another instance changed
local function apply_to_memory(history_entries)
  local state = require("99").__get_state()
  local tracking = state.tracking
  local kept = {}
  for _, request in ipairs(tracking.history) do
    if request.state ~= "success" or state_of(M.uid(request.user_prompt, request.data)) == "history" then
      table.insert(kept, request)
    else
      tracking.id_to_request[request.xid] = nil
    end
  end
  tracking.history = kept
  local present = memory_requests()
  for uid, entry in pairs(history_entries) do
    local request = present[uid]
    if not request then
      request = require("99.prompt").deserialize(state, entry)
      table.insert(tracking.history, request)
      tracking.id_to_request[request.xid] = request
    elseif updated_at(entry.data) > updated_at(request.data) then
      request.data = entry.data
    end
  end
end

-- merges obj, 99's serialized memory, with the file at path and writes the
-- result whole, under a temp name renamed over the old file. 99's own writer
-- never closed the file, so only its first 8 KB reached the disk until
-- garbage collection or exit, and a cut file read back as invalid JSON
local function write(obj, path)
  -- a new request's time, for the expiry and the picker's order. 99
  -- serializes the request's own data table, so the stamp reaches obj too
  for _, request in ipairs(require("99").__get_state().tracking.history) do
    if request.state == "success" then
      request.data.completed_at = request.data.completed_at or os.time()
    end
  end

  local disk = read_json(path) or {}
  for uid, change in pairs(disk.kubgus_status or {}) do
    if not status[uid] or change.at > status[uid].at then
      status[uid] = change
    end
  end

  -- one copy per id: the newer one, and on a tie this instance's, listed last
  local all = {}
  for _, list in ipairs({ disk.requests or {}, disk.kubgus_trash or {}, vim.tbl_values(trash), obj.requests or {} }) do
    for _, entry in ipairs(list) do
      local uid = entry_uid(entry)
      if not all[uid] or updated_at(entry.data) >= updated_at(all[uid].data) then
        all[uid] = entry
      end
    end
  end

  local history_entries, requests = {}, {}
  trash = {}
  for uid, entry in pairs(all) do
    local state = state_of(uid)
    if state == "history" then
      history_entries[uid] = entry
      table.insert(requests, entry)
    elseif state == "trash" then
      trash[uid] = entry
    end
  end
  local cutoff = age_cutoff()
  for uid, change in pairs(status) do
    if change.state == "deleted" and change.at < cutoff then
      status[uid] = nil
    end
  end
  apply_to_memory(history_entries)

  local text = vim.json.encode({ requests = requests, kubgus_trash = vim.tbl_values(trash), kubgus_status = status })
  local tmp = path .. ".tmp"
  local fh, open_err = io.open(tmp, "w")
  if not fh then
    vim.notify("99: cannot write the history: " .. open_err, vim.log.levels.ERROR)
    return
  end
  fh:write(text)
  fh:close()
  local renamed, rename_err = os.rename(tmp, path)
  if not renamed then
    vim.notify("99: cannot replace the history " .. path .. ": " .. rename_err, vim.log.levels.ERROR)
  end
end

-- fn, with a failure reported as an error that names the likely cause: this
-- file reaches into 99 internals, which an update can change
local function reported(what, fn)
  return function(...)
    local ok, err = xpcall(fn, debug.traceback, ...)
    if not ok then
      vim.notify(string.format(
        "99 history: %s failed. A 99 update may have changed an internal listed in kubgus/extras/99/init.lua.\n%s",
        what, err), vim.log.levels.ERROR)
    end
  end
end

local function sync()
  require("99").__get_state():sync()
end

-- when an entry was last made or opened from the history. an entry saved
-- before these times existed counts from the first start that sees it
local function last_used(data)
  return data.used_at or data.completed_at
end

-- reads the trash and the changes, which 99 does not load, then moves the
-- entries unused for max_age_days to the trash and deletes the ones that have
-- been in the trash that long
local function load_and_expire()
  local state = require("99").__get_state()
  local disk = read_json(require("99.utils").named_tmp_file(state:tmp_dir(), "state")) or {}
  status = disk.kubgus_status or {}
  trash = {}
  for _, entry in ipairs(disk.kubgus_trash or {}) do
    trash[entry_uid(entry)] = entry
  end

  local now, cutoff = os.time(), age_cutoff()
  for uid in pairs(trash) do
    if (status[uid] and status[uid].at or now) < cutoff then
      set_status(uid, "deleted")
    end
  end
  for _, request in ipairs(state.tracking.history) do
    if request.state == "success" then
      request.data.uid = nil -- an id stored by an earlier version of this file
      request.data.completed_at = request.data.completed_at or now
      if last_used(request.data) < cutoff then
        local uid = M.uid(request.user_prompt, request.data)
        trash[uid] = request:serialize()
        set_status(uid, "trash")
      end
    end
  end
  sync()
end

-- an entry opened from the history counts as used now, for the expiry
function M.touch(request)
  request.data.used_at = os.time()
  request.data.updated_at = request.data.used_at
  sync()
end

-- marks entries finished, or takes the mark off. the stamp on updated_at is
-- what lets the mark win a merge with the file, as for any other change
function M.set_finished(requests, finished)
  local now = os.time()
  for _, request in ipairs(requests) do
    request.data.finished_at = finished and now or nil
    request.data.updated_at = now
  end
  sync()
end

-- keeps every finished vibe, search and tutorial used within max_age days.
-- 99's own limits are 1 vibe, 1 search and 3 tutorials, and its setup does
-- not pass them on, so the internal tracking setup takes them. loading waits
-- until 99's setup has read the history
function M.keep(max_age)
  max_age_days = max_age
  require("99.state.tracking").setup({
    serialize_counts = { vibe = math.huge, search = math.huge, tutorial = math.huge, visual = 0 },
  })
  vim.schedule(reported("loading", load_and_expire))
end

-- 99 uses write_file_json_safe only for its history file
function M.setup()
  require("99.utils").write_file_json_safe = reported("writing", write)
end

function M.move_to_trash(request)
  local uid = M.uid(request.user_prompt, request.data)
  trash[uid] = request:serialize()
  set_status(uid, "trash")
  sync()
end

-- the trashed entries, serialized as 99 saves them
function M.trashed()
  return vim.tbl_values(trash)
end

function M.restore(entry)
  set_status(entry_uid(entry), "history")
  sync()
end

function M.delete(entry)
  set_status(entry_uid(entry), "deleted")
  sync()
end

return M
