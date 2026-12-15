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
        -- buffer-local to the fugitive status buffer, so push/pull stay out of other buffers
        { "<leader>p", function() vim.cmd.Git("push") end, ft = "fugitive", desc = "Fugitive: Push" },
        { "<leader>P", function() vim.cmd.Git("pull") end, ft = "fugitive", desc = "Fugitive: Pull" },
        -- NOTE: it allows me to easily set the branch i am pushing and any tracking
        -- needed if i did not set the branch up correctly
        { "<leader>gg", ":Git push -u origin ", ft = "fugitive", desc = "Fugitive: Push and set upstream" },
    },
}
