-- reload a buffer the moment its file changes on disk, flash the lines that
-- changed and say how many. nothing here knows about any agent: every agent
-- ends by writing a file, so watching the filesystem covers all of them.
--
-- the watch is on the file's directory, not the file. agents and formatters
-- write atomically - a temp file renamed over the target - and a watch on the
-- file follows the old inode into the void after the first such write. a
-- directory watch sees the rename and keeps working.
--
-- the watcher only asks Nvim to :checktime. Nvim compares the file's stat with
-- what it last read or wrote, so a stray event and our own :w both do nothing.
-- with 'autoread' an unmodified buffer reloads without a prompt, and one with
-- unsaved edits still gets the W12 prompt, so nothing typed is lost silently.
-- 'autoread' also means FileChangedShell never fires for the silent reload, so
-- the old lines are taken just before :checktime, which reloads synchronously.
local M = {}

local FLASH_MS = 1500
local DEBOUNCE_MS = 100

local ns = vim.api.nvim_create_namespace("kubgus_live_reload")
local uv = vim.uv

-- dir -> { handle = uv_fs_event_t, bufs = { [bufnr] = basename } }
local watchers = {}
-- bufnr -> dir it is registered under
local watched_dir = {}
-- bufnr -> uv timer coalescing a burst of events into one check
local debounce = {}
-- bufnr -> lines before a :checktime, read by FileChangedShellPost inside it
local before = {}
-- bufnr -> token of the latest flash, so an older timer cannot clear a newer one
local flash_token = {}

local function check(buf)
    if not vim.api.nvim_buf_is_loaded(buf) then
        return
    end
    before[buf] = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
    vim.cmd.checktime(buf)
    before[buf] = nil
end

local function schedule_check(buf)
    local timer = debounce[buf]
    if not timer then
        timer = uv.new_timer()
        debounce[buf] = timer
    end
    timer:stop()
    timer:start(DEBOUNCE_MS, 0, vim.schedule_wrap(function()
        check(buf)
    end))
end

-- filename is relative to the watched directory, and nil when the platform
-- does not say which entry changed; then every buffer there gets checked.
local function on_event(dir, filename)
    local watcher = watchers[dir]
    if not watcher then
        return
    end
    for buf, base in pairs(watcher.bufs) do
        if filename == nil or filename == base then
            schedule_check(buf)
        end
    end
end

local function detach(buf)
    local dir = watched_dir[buf]
    if not dir then
        return
    end
    watched_dir[buf] = nil
    local watcher = watchers[dir]
    watcher.bufs[buf] = nil
    if next(watcher.bufs) == nil then
        watcher.handle:stop()
        watcher.handle:close()
        watchers[dir] = nil
    end
end

-- the resolved path, because a dotfile opened through its ~/.config link is
-- written through that link into the repo, and the event fires there.
local function attach(buf)
    if vim.bo[buf].buftype ~= "" then
        return
    end
    local name = vim.api.nvim_buf_get_name(buf)
    if name == "" then
        return
    end
    local path = vim.fn.resolve(name)
    local dir = vim.fs.dirname(path)
    local base = vim.fs.basename(path)
    if watched_dir[buf] == dir and watchers[dir].bufs[buf] == base then
        return
    end
    detach(buf)

    local watcher = watchers[dir]
    if not watcher then
        local handle = assert(uv.new_fs_event())
        local ok, err = handle:start(dir, {}, function(_, filename)
            vim.schedule(function()
                on_event(dir, filename)
            end)
        end)
        if not ok then
            handle:close()
            vim.notify(("live_reload: cannot watch %s: %s"):format(dir, err), vim.log.levels.WARN)
            return
        end
        watcher = { handle = handle, bufs = {} }
        watchers[dir] = watcher
    end
    watcher.bufs[buf] = base
    watched_dir[buf] = dir
end

-- a deletion has no line of its own left to colour, so it is marked at the end
-- of the line it now follows, or the first line when it was at the top.
local function flash(buf, hunks)
    local token = (flash_token[buf] or 0) + 1
    flash_token[buf] = token
    vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)

    local last = vim.api.nvim_buf_line_count(buf) - 1
    for _, h in ipairs(hunks) do
        local _, removed, start, added = unpack(h)
        if added > 0 then
            vim.api.nvim_buf_set_extmark(buf, ns, start - 1, 0, {
                end_row = start - 1 + added,
                hl_group = "DiffAdd",
                hl_eol = true,
            })
        else
            vim.api.nvim_buf_set_extmark(buf, ns, math.min(math.max(start - 1, 0), last), 0, {
                virt_text = { { ("-%d"):format(removed), "DiffDelete" } },
            })
        end
    end

    vim.defer_fn(function()
        if flash_token[buf] == token and vim.api.nvim_buf_is_valid(buf) then
            vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
        end
    end, FLASH_MS)
end

local function report(buf, hunks)
    local added, removed = 0, 0
    for _, h in ipairs(hunks) do
        removed = removed + h[2]
        added = added + h[4]
    end
    local name = vim.fn.fnamemodify(vim.api.nvim_buf_get_name(buf), ":~:.")
    local ok, fidget = pcall(require, "fidget")
    if ok then
        fidget.notify(("Reloaded %s"):format(name), vim.log.levels.INFO, {
            annote = ("+%d -%d"):format(added, removed),
        })
    else
        vim.notify(("Reloaded %s  +%d -%d"):format(name, added, removed))
    end
end

local function on_changed_shell_post(args)
    local old = before[args.buf]
    before[args.buf] = nil
    if not old then
        return
    end
    local new = vim.api.nvim_buf_get_lines(args.buf, 0, -1, false)
    local hunks = vim.text.diff(
        table.concat(old, "\n") .. "\n",
        table.concat(new, "\n") .. "\n",
        { result_type = "indices" }
    )
    if #hunks == 0 then
        return
    end
    flash(args.buf, hunks)
    report(args.buf, hunks)
end

local function forget(args)
    detach(args.buf)
    before[args.buf] = nil
    flash_token[args.buf] = nil
    local timer = debounce[args.buf]
    if timer then
        timer:stop()
        timer:close()
        debounce[args.buf] = nil
    end
end

function M.setup()
    vim.o.autoread = true
    local group = vim.api.nvim_create_augroup("KubgusLiveReload", {})
    -- BufWritePost covers a new file, which has no directory entry to watch for
    -- until its first write; BufFilePost covers :saveas and :file.
    vim.api.nvim_create_autocmd({ "BufReadPost", "BufWritePost", "BufFilePost" }, {
        group = group,
        callback = function(args)
            attach(args.buf)
        end,
    })
    vim.api.nvim_create_autocmd("BufUnload", { group = group, callback = forget })
    vim.api.nvim_create_autocmd("FileChangedShellPost", { group = group, callback = on_changed_shell_post })
end

return M
