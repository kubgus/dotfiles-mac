-- LSP progress and every vim.notify call, rendered in one corner
return {
    "j-hui/fidget.nvim",
    lazy = false, -- must be up before the first notification to catch it
    opts = {
        notification = { override_vim_notify = true },
    },
}
