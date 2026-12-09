-- language server setup: Mason installs servers, lspconfig wires them up
return {
    "neovim/nvim-lspconfig",
    dependencies = {
        "williamboman/mason.nvim",           -- installer for LSP servers/tools
        "williamboman/mason-lspconfig.nvim", -- bridge between mason and lspconfig
        "hrsh7th/cmp-nvim-lsp",              -- advertises completion capabilities to servers
        "j-hui/fidget.nvim",                 -- LSP progress notifications, set up in fidget.lua
    },
    config = function()
        local cmp_lsp = require("cmp_nvim_lsp")

        -- tell servers which completion features the client (cmp) supports
        local capabilities = vim.tbl_deep_extend(
            "force",
            {},
            vim.lsp.protocol.make_client_capabilities(),
            cmp_lsp.default_capabilities()
        )

        -- the nvim config lives in ~/Dotfiles, so lua_ls would root at that git
        -- repo and find modules by suffix anywhere in it: require("99") matched
        -- extras/99/init.lua. rooted at the config, with strict paths, a module
        -- resolves only from the config's lua/ and the plugins lazydev adds
        local config_dir = vim.uv.fs_realpath(vim.fn.stdpath("config"))
        local lua_ls_markers = vim.lsp.config.lua_ls.root_markers
        vim.lsp.config("lua_ls", {
            root_dir = function(bufnr, on_dir)
                local file = vim.uv.fs_realpath(vim.api.nvim_buf_get_name(bufnr)) or ""
                if vim.startswith(file, config_dir .. "/") then
                    on_dir(config_dir)
                    return
                end
                on_dir(vim.fs.root(bufnr, lua_ls_markers))
            end,
            settings = {
                Lua = {
                    runtime = {
                        pathStrict = true,
                        path = { "?.lua", "?/init.lua", "lua/?.lua", "lua/?/init.lua" },
                    },
                },
            },
        })

        require("mason").setup({})
        require("mason-lspconfig").setup({
            ensure_installed = {},
            handlers = {
                -- default handler: set up every installed server with our capabilities
                function(server_name)
                    require("lspconfig")[server_name].setup({
                        capabilities = capabilities
                    })
                end,
            }
        })

        vim.diagnostic.config({
            -- update_in_insert = true,
            virtual_text = true,   -- show diagnostics inline
            severity_sort = true,  -- most severe first
            float = {
                focusable = false,
                style = "minimal",
                border = "rounded",
                source = "always",
                header = "",
                prefix = "",
            },
        })

        -- C# LSP needs this to find dotnet installed via homebrew
        vim.env.DOTNET_ROOT = "/opt/homebrew/opt/dotnet/libexec"

        -- global LSP mappings
        vim.keymap.set("n", "<leader>zig", "<cmd>LspRestart<cr>", { desc = "LSP: Restart server" })
        vim.keymap.set("n", "<leader>f", vim.lsp.buf.format, { desc = "LSP: Format buffer" })

        -- buffer-local mappings, set whenever a language server attaches
        vim.api.nvim_create_autocmd("LspAttach", {
            group = vim.api.nvim_create_augroup("UserLspAttach", {}),
            callback = function(e)
                local opts = { buffer = e.buf }
                vim.keymap.set("n", "gd", function() vim.lsp.buf.definition() end, opts)        -- go to definition
                vim.keymap.set("n", "K", function() vim.lsp.buf.hover() end, opts)              -- hover docs
                vim.keymap.set("n", "<leader>vws", function() vim.lsp.buf.workspace_symbol() end, opts) -- search workspace symbols
                vim.keymap.set("n", "<leader>vd", function() vim.diagnostic.open_float() end, opts)     -- show diagnostic
                vim.keymap.set("n", "<leader>vca", function() vim.lsp.buf.code_action() end, opts)      -- code action
                vim.keymap.set("n", "<leader>vrr", function() vim.lsp.buf.references() end, opts)       -- list references
                vim.keymap.set("n", "<leader>vrn", function() vim.lsp.buf.rename() end, opts)           -- rename symbol
                vim.keymap.set("i", "<C-h>", function() vim.lsp.buf.signature_help() end, opts)         -- signature help
                vim.keymap.set("n", "]d", function() vim.diagnostic.goto_next() end, opts)              -- next diagnostic
                vim.keymap.set("n", "[d", function() vim.diagnostic.goto_prev() end, opts)              -- previous diagnostic
            end
        })
    end
}
