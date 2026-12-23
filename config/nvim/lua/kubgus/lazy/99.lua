-- what this config adds to 99 lives in kubgus.extras.99, which also
-- lists the 99 internals it reaches into
return {
    "ThePrimeagen/99",
    config = function()
        local _99 = require("99")
        local extras = require("kubgus.extras.99")
        extras.setup()
        -- claude --effort for both providers until <leader>9e changes it
        extras.providers.claude.effort = "high"
        -- the finished vibes, searches and tutorials that <leader>9h lists. one
        -- not made or opened for 30 days goes to the trash when 99 starts, and
        -- one 30 days in the trash is deleted. <C-d> in the picker trashes too
        extras.keep_history(30)

        -- for logging that is to a file if you wish to trace through requests
        -- for reporting bugs, i would not rely on this, but instead the provided
        -- logging mechanisms within 99.  this is for more debugging purposes
        -- nil only when the directory nvim started in is gone
        local cwd = assert(vim.uv.cwd(), "99: the working directory no longer exists")
        local basename = vim.fs.basename(cwd)
        _99.setup({
            -- <leader>9p, <leader>9m and <leader>9e change these per nvim session
            provider = extras.providers.claudeswitch,
            -- an alias, so it follows the latest sonnet, as the model picker's list does
            model = "sonnet",
            -- fidget shows the requests instead, see kubgus.extras.99.progress
            in_flight_options = { enable = false },
            logger = {
                level = _99.DEBUG,
                path = "/tmp/" .. basename .. ".99.debug",
                print_on_error = true,
            },
            -- outside the project, one directory per startup cwd: "./tmp" left a
            -- tmp/ wherever nvim quit, since 99 saves its state on exit.
            -- upstream warns claude cannot write outside the cwd, but
            -- --dangerously-skip-permissions lets it. no "%" in the name: 99
            -- runs the path through expand(), which reads it as the file name
            tmp_dir = string.format("%s/99/%s-%s", vim.fn.stdpath("cache"), basename, vim.fn.sha256(cwd):sub(1, 8)),

            --- completions: #rules and @files in the prompt buffer
            completion = {
                -- I am going to disable these until i understand the
                -- problem better.  inside of cursor rules there is also
                -- application rules, which means i need to apply these
                -- differently
                -- cursor_rules = "<custom path to cursor rules>"

                --- a list of folders where you have your own SKILL.md
                --- expected format:
                --- /path/to/dir/<skill_name>/SKILL.md
                ---
                --- example:
                --- input path:
                --- "scratch/custom_rules/"
                ---
                --- output rules:
                --- {path = "scratch/custom_rules/vim/SKILL.md", name = "vim"},
                --- ... the other rules in that dir ...
                ---
                custom_rules = {
                    -- "scratch/custom_rules/",
                },

                --- configure @file completion (all fields optional, sensible defaults)
                files = {
                    -- enabled = true,
                    -- max_file_size = 102400,     -- bytes, skip files larger than this
                    -- max_files = 5000,            -- cap on total discovered files
                    -- exclude = { ".env", ".env.*", "node_modules", ".git", ... },
                },
                --- file discovery:
                --- - in git repos: uses `git ls-files` which automatically respects .gitignore
                --- - non-git repos: falls back to filesystem scanning with manual excludes
                --- - both methods apply the configured `exclude` list on top of gitignore

                --- what autocomplete engine to use. defaults to native (built-in) if not specified.
                source = "native", -- "native" (default), "cmp", or "blink"
            },

            --- WARNING: if you change cwd then this is likely broken
            --- ill likely fix this in a later change
            ---
            --- md_files is a list of files to look for and auto add based on the location
            --- of the originating request.  that means if you are at /foo/bar/baz.lua
            --- the system will automagically look for:
            --- /foo/bar/AGENT.md
            --- /foo/AGENT.md
            --- assuming that /foo is project root (based on cwd)
            ---
            --- claude code loads CLAUDE.md, CLAUDE.local.md and (without a CLAUDE.md)
            --- AGENTS.md itself, so listing them here would send them twice
            md_files = {
                "AGENT.md",
                "AGENT.local.md",
                "AGENTS.local.md",
            },
        })

        -- take extra note that i have visual selection only in v mode
        -- technically whatever your last visual selection is, will be used
        -- so i have this set to visual mode so i dont screw up and use an
        -- old visual selection
        --
        -- likely ill add a mode check and assert on required visual mode
        -- so just prepare for it now
        vim.keymap.set("v", "<leader>9v", function()
            _99.visual()
        end)

        --- if you have a request you dont want to make any changes, just cancel it
        vim.keymap.set("n", "<leader>9x", function()
            _99.stop_all_requests()
        end)

        vim.keymap.set("n", "<leader>9s", function()
            _99.search()
        end)

        -- edits files directly, then lists what it changed in the quickfix list
        vim.keymap.set("n", "<leader>9i", function()
            _99.vibe()
        end)

        -- the vibe prompt with what <leader>ac copies: the file, the nvim-tree
        -- node or the selected lines
        vim.keymap.set({ "n", "v" }, "<leader>9I", extras.vibe_with_reference)

        -- sends the diagnostics with no prompt window, and the reference <leader>ac
        -- copies; in visual mode only the diagnostics in the selection
        vim.keymap.set({ "n", "v" }, "<leader>9D", extras.fix_diagnostics)

        -- continues the claude session behind the current quickfix list, if a
        -- vibe made it. the reply's rows go at the end of that list
        vim.keymap.set("n", "<leader>9c", extras.continue_vibe)

        -- the same follow-up prompt with what <leader>ac copies: the file, the
        -- nvim-tree node or the selected lines
        vim.keymap.set({ "n", "v" }, "<leader>9C", extras.continue_vibe_with_reference)

        -- marks the current quickfix list, a vibe or a search, finished, or
        -- takes the mark off. the history picker shows it, and <C-f> there
        -- marks too
        vim.keymap.set("n", "<leader>9f", extras.toggle_finished)

        -- writes a markdown tutorial and opens it in a split
        vim.keymap.set("n", "<leader>9t", function()
            _99.tutorial()
        end)

        -- the tutorial prompt with what <leader>ac copies: the file, the
        -- nvim-tree node or the selected lines
        vim.keymap.set({ "n", "v" }, "<leader>9T", extras.tutorial_with_reference)

        -- answers a question in the quickfix list and edits nothing. <leader>9c
        -- continues it as a vibe, which can edit
        vim.keymap.set("n", "<leader>9a", extras.ask)

        -- the ask prompt with what <leader>ac copies: the file, the nvim-tree
        -- node or the selected lines
        vim.keymap.set({ "n", "v" }, "<leader>9A", extras.ask_with_reference)

        -- this project's finished vibes, searches and tutorials, newest first
        vim.keymap.set("n", "<leader>9h", extras.pick_history)

        -- the provider, model and effort of the next request
        vim.keymap.set("n", "<leader>9p", extras.pick_provider)
        vim.keymap.set("n", "<leader>9m", extras.pick_model)
        vim.keymap.set("n", "<leader>9e", extras.pick_effort)
    end,
}
