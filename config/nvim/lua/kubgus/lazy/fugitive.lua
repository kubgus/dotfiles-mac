-- git wrapper: run git commands and view status from inside Neovim

local MAIN_LIST_TITLE = "Changes against main"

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
    vim.cmd.Gvdiffsplit("main")
end

-- fills quickfix with the files that differ from main, each with its added and removed line counts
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

    local items = {}
    for record in vim.gsplit(result.stdout, "\0", { trimempty = true }) do
        local added, removed, path = record:match("^(%S+)\t(%S+)\t(.*)$")
        -- numstat prints "-" for both counts of a binary file
        local text = added == "-" and "binary" or ("+" .. added .. " -" .. removed)
        table.insert(items, { filename = root .. "/" .. path, text = text })
    end

    if #items == 0 then
        vim.notify("No changes against main")
        return
    end
    vim.fn.setqflist({}, " ", { title = MAIN_LIST_TITLE, items = items })
    vim.cmd.copen()
    vim.keymap.set("n", "<CR>", open_main_diff, { buffer = true, desc = "Open the entry diffed against main" })
end

return {
    "tpope/vim-fugitive",
    cmd = { "G", "Git", "Gvdiffsplit", "Gdiffsplit" },
    keys = {
        { "<leader>gs", vim.cmd.Git, desc = "Fugitive: Git status" },
        { "<leader>gm", function() vim.cmd.Gvdiffsplit("main") end, desc = "Fugitive: Diff file against main" },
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
