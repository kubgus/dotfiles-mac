-- lua_ls support for the Neovim API and the plugins a file requires
return {
    "folke/lazydev.nvim",
    ft = "lua",
    opts = {
        library = {
            -- the luv types, once a file uses vim.uv
            { path = "${3rd}/luv/library", words = { "vim%.uv" } },
        },
    },
}
