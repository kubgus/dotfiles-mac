-- shows git changes in the sign column and provides hunk staging/blame
return {
    "lewis6991/gitsigns.nvim",
    opts = {
        -- signs drawn in the gutter for unstaged changes
        signs = {
            add          = { text = "┃" },
            change       = { text = "┃" },
            delete       = { text = "_" },
            topdelete    = { text = "‾" },
            changedelete = { text = "~" },
            untracked    = { text = "┆" },
        },
        -- signs drawn for staged changes
        signs_staged = {
            add          = { text = "┃" },
            change       = { text = "┃" },
            delete       = { text = "_" },
            topdelete    = { text = "‾" },
            changedelete = { text = "~" },
            untracked    = { text = "┆" },
        },
        signs_staged_enable = true,
        signcolumn = true,  -- toggle with `:Gitsigns toggle_signs`
        numhl      = false, -- toggle with `:Gitsigns toggle_numhl`
        linehl     = false, -- toggle with `:Gitsigns toggle_linehl`
        word_diff  = false, -- toggle with `:Gitsigns toggle_word_diff`
        watch_gitdir = {
            follow_files = true
        },
        auto_attach = true,
        attach_to_untracked = false,
        current_line_blame = true, -- toggle with `:Gitsigns toggle_current_line_blame`
        -- inline "git blame" virtual text on the current line
        current_line_blame_opts = {
            virt_text = true,
            virt_text_pos = "eol", -- 'eol' | 'overlay' | 'right_align'
            delay = 3000,
            ignore_whitespace = false,
            virt_text_priority = 100,
            use_focus = true,
        },
        current_line_blame_formatter = "<author>, <author_time:%R> - <summary>",
        sign_priority = 6,
        update_debounce = 100,
        status_formatter = nil, -- use default
        max_file_length = 40000, -- disable if file is longer than this (in lines)
        preview_config = {
            -- options passed to nvim_open_win
            border = "single",
            style = "minimal",
            relative = "cursor",
            row = 0,
            col = 1
        },
        -- buffer-local mappings, set once gitsigns attaches to a buffer
        on_attach = function(bufnr)
            local gitsigns = require("gitsigns")

            -- stage / reset the hunk under the cursor
            vim.keymap.set("n", "<leader>ga", gitsigns.stage_hunk, { buffer = bufnr })
            vim.keymap.set("n", "<leader>gr", gitsigns.reset_hunk, { buffer = bufnr })

            -- stage / reset the visually selected range
            vim.keymap.set("v", "<leader>ga", function()
                gitsigns.stage_hunk({ vim.fn.line("."), vim.fn.line("v") })
            end, { buffer = bufnr })

            vim.keymap.set("v", "<leader>gr", function()
                gitsigns.reset_hunk({ vim.fn.line("."), vim.fn.line("v") })
            end, { buffer = bufnr })

            -- stage / reset the whole buffer
            vim.keymap.set("n", "<leader>gA", gitsigns.stage_buffer, { buffer = bufnr })
            vim.keymap.set("n", "<leader>gR", gitsigns.reset_buffer, { buffer = bufnr })
            vim.keymap.set("n", "<leader>gp", gitsigns.preview_hunk, { buffer = bufnr })
            vim.keymap.set("n", "<leader>gi", gitsigns.preview_hunk_inline, { buffer = bufnr })

            -- full blame for the current line
            vim.keymap.set("n", "<leader>gb", function()
                gitsigns.blame_line({ full = true })
            end, { buffer = bufnr })

            -- diff the current file against the index / last commit
            vim.keymap.set("n", "<leader>gd", gitsigns.diffthis, { buffer = bufnr })

            vim.keymap.set("n", "<leader>gD", function()
                gitsigns.diffthis("~")
            end, { buffer = bufnr })

            -- send hunks to the quickfix list
            vim.keymap.set("n", "<leader>gQ", function() gitsigns.setqflist("all") end, { buffer = bufnr })
            vim.keymap.set("n", "<leader>gq", gitsigns.setqflist, { buffer = bufnr })

            -- toggles
            vim.keymap.set("n", "<leader>gtb", gitsigns.toggle_current_line_blame, { buffer = bufnr })
            vim.keymap.set("n", "<leader>gtd", gitsigns.toggle_deleted, { buffer = bufnr })
            vim.keymap.set("n", "<leader>gtw", gitsigns.toggle_word_diff, { buffer = bufnr })
        end
    },
}
