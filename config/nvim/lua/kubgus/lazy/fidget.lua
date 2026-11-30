-- LSP progress and every vim.notify call, rendered in one corner
return {
    "j-hui/fidget.nvim",
    lazy = false, -- must be up before the first notification to catch it
    opts = {
        notification = {
            override_vim_notify = true,
            -- false, not nil: setup merges tables, so nil would keep the default
            -- "Notifications" header and icon. the LSP groups have their own config.
            configs = { default = { name = false, icon = false } },
        },
    },
}
