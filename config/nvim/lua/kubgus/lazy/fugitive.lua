-- git wrapper: run git commands and view status from inside Neovim

local MAIN_LIST_TITLE = "Changes against main"

-- true when git resolves rev from dir; exit code 1 means no such object, anything higher is a real failure
local function has_revision(dir, rev)
    local result = vim.system({ "git", "rev-parse", "--verify", "--quiet", rev }, { cwd = dir, text = true }):wait()
    if result.code > 1 then
        error("git rev-parse " .. rev .. " failed in " .. dir .. ": " .. result.stderr)
    end
    return result.code == 0
end

-- diffs the current buffer's file against main; fugitive cannot diff a file that main does not have
local function diff_current_against_main()
    local file = vim.api.nvim_buf_get_name(0)
    if vim.bo.buftype ~= "" or file == "" then
        vim.notify("Not a file buffer: " .. file, vim.log.levels.WARN)
        return
    end

    local dir, name = vim.fs.dirname(file), vim.fs.basename(file)
    if not has_revision(dir, "main") then
        vim.notify("No main branch in " .. dir, vim.log.levels.ERROR)
        return
    end
    if not has_revision(dir, "main:./" .. name) then
        vim.notify(name .. " is not on main, so there is no diff to show")
        return
    end
    vim.cmd.Gvdiffsplit("main")
end

-- in nvim-tree, opens the file under the cursor first, so the diff is of that file and not the tree
local function diff_against_main()
    if vim.bo.filetype == "NvimTree" then
        local api = require("nvim-tree.api")
        local node = api.tree.get_node_under_cursor()
        if not node or node.type ~= "file" then
            vim.notify("The cursor is not on a file", vim.log.levels.WARN)
            return
        end
        api.node.open.edit(node)
    end
    diff_current_against_main()
end

-- closes fugitive's side of earlier diffs in this tab, then diffs the selected entry against main
local function open_main_diff()
    -- the quickfix buffer outlives this list, so any other list keeps the builtin <CR>
    if vim.fn.getqflist({ title = 1 }).title ~= MAIN_LIST_TITLE then
        vim.api.nvim_feedkeys(vim.keycode("<CR>"), "n", false)
        return
    end

    local entry = vim.fn.line(".")
    for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        if vim.api.nvim_buf_get_name(vim.api.nvim_win_get_buf(win)):match("^fugitive://") then
            vim.api.nvim_win_close(win, false)
        end
    end
    vim.cmd("diffoff!")
    vim.cmd("cc " .. entry)
    diff_current_against_main()
end

local DESCRIBE_PROMPT = [[
You describe one file's git diff for a row in a quickfix list. Reply with one
plain-text line of at most 60 characters that says what the change does. No
preamble, quotes, Markdown or file name.]]
-- each description is a whole claude process, so a long list must not start them all at once
local DESCRIBE_LIMIT = 4
local SPINNER = { "⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏" }
local LABEL_NS = vim.api.nvim_create_namespace("kubgus_main_changes")

-- the decorated lists by quickfix list id, each { list_id, frame, counts, labels }
-- counts = { [row] = { added, removed } } and labels = { [row] = "pending" | "binary" | "no description" }
local states = {}

-- clears the quickfix buffer's decorations, then decorates the list it shows if that list has a state
-- a counted row shows its counts in color before its text
-- a labelled row has empty text and shows its label faded at the end of the line, "pending" as the spinner
local function render_rows()
    local list = vim.fn.getqflist({ id = 0, qfbufnr = 0, items = 1 })
    if list.qfbufnr == 0 then
        return
    end
    vim.api.nvim_buf_clear_namespace(list.qfbufnr, LABEL_NS, 0, -1)
    local state = states[list.id]
    if not state then
        return
    end

    local lines = vim.api.nvim_buf_get_lines(list.qfbufnr, 0, -1, false)
    for index, count in pairs(state.counts) do
        -- the row's text ends the line, so the counts go where it starts, whatever the file name holds
        vim.api.nvim_buf_set_extmark(list.qfbufnr, LABEL_NS, index - 1, #lines[index] - #list.items[index].text, {
            virt_text = { { "+" .. count.added, "Added" }, { " " }, { "-" .. count.removed, "Removed" }, { " " } },
            virt_text_pos = "inline",
        })
    end
    for index, label in pairs(state.labels) do
        local text = label == "pending" and SPINNER[state.frame % #SPINNER + 1] or label
        vim.api.nvim_buf_set_extmark(list.qfbufnr, LABEL_NS, index - 1, 0, {
            virt_text = { { text, "Comment" } },
            virt_text_pos = "eol",
        })
    end
end

-- puts the description in a pending row's text, if its list still exists
local function set_row_text(state, index, text)
    local list = vim.fn.getqflist({ id = state.list_id, items = 1, idx = 0, winid = 0 })
    if list.id == 0 then
        return
    end

    state.labels[index] = nil
    list.items[index].text = text
    -- replacing the items moves the quickfix window's cursor, so it is put back afterwards
    local cursor = list.winid ~= 0 and vim.api.nvim_win_get_cursor(list.winid)
    vim.fn.setqflist({}, "r", { id = state.list_id, items = list.items, idx = list.idx })
    if cursor then
        vim.api.nvim_win_set_cursor(list.winid, cursor)
    end
end

-- turns the spinner until no row is pending or the list is gone
local function animate_labels(state)
    local timer = vim.uv.new_timer()
    timer:start(0, 100, vim.schedule_wrap(function()
        if timer:is_closing() then
            return
        end
        state.frame = state.frame + 1
        render_rows()
        local is_gone = vim.fn.getqflist({ id = state.list_id }).id == 0
        if is_gone or not vim.tbl_contains(vim.tbl_values(state.labels), "pending") then
            timer:stop()
            timer:close()
        end
    end))
end

-- asks Haiku for each pending row's description and puts it in the row as it arrives
-- queue is a list of { index = quickfix row, path = file path from root }, emptied as the calls start
-- the full diff of each file goes to Anthropic, secrets in tracked files included; accepted on 2026-12-08
local function describe_rows(root, state, queue)
    local has_reported_failure = false

    local function start_next()
        local row = table.remove(queue, 1)
        if not row then
            return
        end

        local diff = vim.system({ "git", "diff", "main", "--", row.path }, { cwd = root, text = true }):wait()
        vim.system({
            "claudeswitch", "last", "--mode", "clean", "--",
            "--model", "claude-haiku-5-5", "--effort", "high",
            "--tools", "", "--strict-mcp-config", "--no-session-persistence",
            "--system-prompt", DESCRIBE_PROMPT,
            "--print", "Describe this diff.",
        }, { cwd = root, text = true, stdin = diff.stdout }, function(result)
            vim.schedule(function()
                local description = vim.split(vim.trim(result.stdout or ""), "\n")[1]
                if result.code == 0 and description ~= "" then
                    set_row_text(state, row.index, description)
                else
                    state.labels[row.index] = "no description"
                    render_rows()
                end
                if result.code ~= 0 and not has_reported_failure then
                    has_reported_failure = true
                    vim.notify("Haiku could not describe " .. row.path .. ": " .. result.stderr, vim.log.levels.ERROR)
                end
                start_next()
            end)
        end)
    end

    for _ = 1, DESCRIBE_LIMIT do
        start_next()
    end
end

-- fills quickfix with the files that differ from main, text files first, and has Haiku describe each text file
local function list_main_changes()
    local root = vim.fn.FugitiveWorkTree()
    if root == "" then
        vim.notify("Not in a git work tree: " .. vim.fn.getcwd(), vim.log.levels.ERROR)
        return
    end

    local result = vim.system(
        { "git", "diff", "--numstat", "--no-renames", "-z", "main" },
        { cwd = root, text = true }
    ):wait()
    if result.code ~= 0 then
        vim.notify("git diff main failed in " .. root .. ": " .. result.stderr, vim.log.levels.ERROR)
        return
    end

    local text_items, binary_items, text_rows, counts = {}, {}, {}, {}
    for record in vim.gsplit(result.stdout, "\0", { trimempty = true }) do
        local added, removed, path = record:match("^(%S+)\t(%S+)\t(.*)$")
        local item = { filename = root .. "/" .. path, text = "" }
        -- numstat prints "-" for both counts of a binary file, which has no text diff to describe
        if added == "-" then
            table.insert(binary_items, item)
        else
            table.insert(text_items, item)
            table.insert(text_rows, { index = #text_items, path = path })
            counts[#text_items] = { added = added, removed = removed }
        end
    end

    local items = vim.list_extend(text_items, binary_items)
    if #items == 0 then
        vim.notify("No changes against main")
        return
    end
    vim.fn.setqflist({}, " ", { title = MAIN_LIST_TITLE, items = items })
    vim.cmd.copen()
    vim.keymap.set("n", "<CR>", open_main_diff, { buffer = true, desc = "Open the entry diffed against main" })

    local state = { list_id = vim.fn.getqflist({ id = 0 }).id, frame = 0, counts = counts, labels = {} }
    for index = 1, #items do
        state.labels[index] = index <= #text_rows and "pending" or "binary"
    end
    states[state.list_id] = state
    -- a refill keeps the old extmarks and moves them onto other rows, so every refill renders again
    -- the fill still edits the buffer after BufReadPost, so the render waits until it is done
    vim.api.nvim_create_autocmd("BufReadPost", {
        group = vim.api.nvim_create_augroup("KubgusMainChanges", {}),
        pattern = "quickfix",
        callback = function()
            for list_id in pairs(states) do
                if vim.fn.getqflist({ id = list_id }).id == 0 then
                    states[list_id] = nil
                end
            end
            vim.schedule(render_rows)
        end,
    })
    animate_labels(state)
    describe_rows(root, state, text_rows)
end

return {
    "tpope/vim-fugitive",
    cmd = { "G", "Git", "Gvdiffsplit", "Gdiffsplit" },
    keys = {
        { "<leader>gs", vim.cmd.Git, desc = "Fugitive: Git status" },
        { "<leader>gm", diff_against_main, desc = "Fugitive: Diff file against main" },
        { "<leader>gM", list_main_changes, desc = "Fugitive: Files changed against main to quickfix" },
    },
    config = function()
        local fugitive_group = vim.api.nvim_create_augroup("KubgusFugitive", {})

        local autocmd = vim.api.nvim_create_autocmd

        -- add push/pull mappings only inside the fugitive status buffer
        autocmd("BufWinEnter", {
            group = fugitive_group,
            pattern = "*",
            callback = function()
                if vim.bo.ft ~= "fugitive" then
                    return
                end

                local bufnr = vim.api.nvim_get_current_buf()
                local opts = {buffer = bufnr, remap = false}
                vim.keymap.set("n", "<leader>p", function()
                    vim.cmd.Git("push")
                end, opts)

                vim.keymap.set("n", "<leader>P", function()
                    vim.cmd.Git("pull")
                end, opts)

                -- NOTE: it allows me to easily set the branch i am pushing and any tracking
                -- needed if i did not set the branch up correctly
                vim.keymap.set("n", "<leader>gg", ":Git push -u origin ", opts);
            end,
        })
    end
}
