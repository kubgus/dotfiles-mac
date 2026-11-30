-- fuzzy finder for files, grep, help tags, and more
return {
    "nvim-telescope/telescope.nvim",
    branch = "master",
    dependencies = {
        "nvim-lua/plenary.nvim"
    },
    opts = {
        defaults = {
            -- ripgrep skips hidden and gitignored files unless told otherwise.
            -- --no-ignore-vcs drops .gitignore only, so a noisy project can
            -- still hide its build output with a .ignore file. the glob keeps
            -- .git's own contents out, which rg otherwise walks here.
            vimgrep_arguments = {
                "rg",
                "--color=never",
                "--no-heading",
                "--with-filename",
                "--line-number",
                "--column",
                "--smart-case",
                "--hidden",
                "--no-ignore-vcs",
                "--glob=!**/.git/*",
            },
            file_ignore_patterns = { "%.git/" },
        },
        pickers = {
            find_files = {
                hidden = true,
                -- telescope has no flag for --no-ignore-vcs, so the command is
                -- spelled out. it has to be a function: telescope appends
                -- --hidden to the table it is handed, and would append again on
                -- every subsequent call to a shared one. dropping .gitignore
                -- lets dependencies, caches and build output back in, so they
                -- are excluded by name; rg prunes a directory instead of
                -- filtering its files after.
                find_command = function()
                    local cmd = { "rg", "--files", "--color", "never", "--no-ignore-vcs" }
                    for _, name in ipairs({
                        ".git/*",
                        ".DS_Store",
                        -- JS, Nuxt, Astro
                        "node_modules/", ".nuxt/", ".output/", ".astro/", "dist/",
                        ".turbo/", ".cache/", "coverage/",
                        -- Python
                        ".venv/", "__pycache__/", ".mypy_cache/", ".pytest_cache/",
                        ".ruff_cache/",
                    }) do
                        table.insert(cmd, "--glob=!**/" .. name)
                    end
                    return cmd
                end,
            },
        },
    },
    keys = {
        -- find files in the current directory
        {
            "<leader>pf",
            function() require("telescope.builtin").find_files() end,
            desc = "Telescope: Find files",
        },
        -- find files tracked by git
        {
            "<C-p>",
            function() require("telescope.builtin").git_files() end,
            desc = "Telescope: Git files",
        },
        -- grep for the word under the cursor
        {
            "<leader>pws",
            function()
                local word = vim.fn.expand("<cword>")
                require("telescope.builtin").grep_string({ search = word })
            end,
            desc = "Telescope: Grep word under cursor",
        },
        -- grep for the WORD under the cursor (includes punctuation)
        {
            "<leader>pWs",
            function()
                local word = vim.fn.expand("<cWORD>")
                require("telescope.builtin").grep_string({ search = word })
            end,
            desc = "Telescope: Grep WORD under cursor",
        },
        -- grep for a prompted search term
        {
            "<leader>ps",
            function()
                require("telescope.builtin").grep_string({ search = vim.fn.input("Grep > ") })
            end,
            desc = "Telescope: Grep prompt",
        },
        -- list the lines of this file that start with `export`
        {
            "<leader>pe",
            function()
                require("telescope.builtin").grep_string({
                    search = "^export ",
                    use_regex = true,
                    search_dirs = { vim.api.nvim_buf_get_name(0) },
                })
            end,
            desc = "Telescope: Exports in this file",
        },
        -- search Neovim help tags
        {
            "<leader>vh",
            function() require("telescope.builtin").help_tags() end,
            desc = "Telescope: Help tags",
        },
    },
}
