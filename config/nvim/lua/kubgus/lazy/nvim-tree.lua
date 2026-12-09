-- file explorer sidebar
return {
    "nvim-tree/nvim-tree.lua",
    lazy = false,
    dependencies = {
        "kyazdani42/nvim-web-devicons", -- file type icons
    },
    keys = {
        { "<leader>pv", "<cmd>NvimTreeToggle<CR>", desc = "Toggle file explorer" },
    },
    -- the line-count decorator is a class from nvim-tree's own API, so it can
    -- only join the decorator list once the plugin has loaded, not in opts.
    config = function(_, opts)
        local tree_metric = require("kubgus.features.tree_metric")
        opts.renderer.decorators = {
            "Git", "Open", "Hidden", "Modified", "Bookmark", "Diagnostics", "Copied", "Cut",
            tree_metric.Decorator,
        }
        require("nvim-tree").setup(opts)
        tree_metric.setup()
    end,
    opts = {
        hijack_cursor = true, -- keep the cursor on the filename, not the start of the line
        -- keep <leader>ac working here. the tree is a listing, not a file, so
        -- the global mapping has no path to read off the buffer - it has to
        -- come from the node under the cursor. supplying on_attach replaces
        -- nvim-tree's own mappings, hence re-applying the defaults first.
        on_attach = function(bufnr)
            local api = require("nvim-tree.api")
            api.config.mappings.default_on_attach(bufnr)

            local function copy_reference()
                local node = api.tree.get_node_under_cursor()
                require("kubgus.features.agent_copy_reference").copy_path(node and node.absolute_path)
            end

            -- no selection exists here, so the capitalised one has nothing
            -- extra to send and is deliberately the same key twice.
            for _, lhs in ipairs({ "<leader>ac", "<leader>aC" }) do
                vim.keymap.set("n", lhs, copy_reference, {
                    buffer = bufnr,
                    desc = "Copy reference to this node",
                })
            end

            -- `a` with the epoch time typed in, so the new name sorts by
            -- creation and cannot collide - prompts, migrations. nvim-tree
            -- takes no default for its prompt, so the one vim.ui.input call
            -- it makes is wrapped, and the original put back whatever happens.
            local function create_with_epoch()
                local input = vim.ui.input
                vim.ui.input = function(input_opts, on_confirm)
                    vim.ui.input = input
                    input_opts.default = input_opts.default .. os.time()
                    input(input_opts, on_confirm)
                end
                local ok, err = pcall(api.fs.create)
                vim.ui.input = input
                if not ok then
                    error(err, 0)
                end
            end

            vim.keymap.set("n", "A", create_with_epoch, {
                buffer = bufnr,
                desc = "Create Epoch-Prefixed File Or Directory",
            })

            vim.keymap.set("n", "T", function()
                require("kubgus.features.tree_metric").toggle()
            end, {
                buffer = bufnr,
                desc = "Toggle Line Counts",
            })
        end,
        sort = {
            sorter = "case_sensitive",
        },
        notify = {
            -- info notices (copy, cut, create, rename) stop for a press-enter
            -- prompt; the tree itself shows the result. warnings and errors stay.
            threshold = vim.log.levels.WARN,
        },
        view = {
            width = 48,
            float = { -- open the tree as a floating window
                enable = true,
                open_win_config = {
                    row = 0,
                    col = 999,
                    width = 48,
                    height = 38,
                },
            },
        },
        update_focused_file = {
            enable = true, -- highlight the current file in the tree
        },
        filters = {
            dotfiles = false, -- show dotfiles (toggle with H)
            git_ignored = false, -- show gitignored files (toggle with I)
            -- hide test files (toggle with U); Vim regexes on the name
            custom = { "\\.test\\.", "\\.spec\\.", "_test\\.", "^test_" },
        },
        renderer = {
            group_empty = false,
            icons = {
                git_placement = "after",
                glyphs = {
                    folder = {
                        arrow_closed = " ",
                        arrow_open = " ",
                    },
                },
            },
        },
    },
}
