-- git wrapper: run git commands and view status from inside Neovim
-- what this config adds to fugitive lives in kubgus.extras.fugitive

local extras = require("kubgus.extras.fugitive")

return {
    "tpope/vim-fugitive",
    cmd = { "G", "Git", "Gvdiffsplit", "Gdiffsplit" },
    keys = {
        { "<leader>gs", vim.cmd.Git, desc = "Fugitive: Git status" },
        { "<leader>gm", extras.diff_against_main, desc = "Fugitive: Diff file against the compare base" },
        { "<leader>gM", extras.list_main_changes, desc = "Fugitive: Files changed against the compare base to quickfix" },
        { "<leader>gc", extras.pick_base, desc = "Fugitive: Pick the commit to compare against" },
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
