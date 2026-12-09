-- what this config adds to 99 lives in kubgus.features.99_extras, which also
-- lists the 99 internals it reaches into
return {
    "ThePrimeagen/99",
    config = function()
        local _99 = require("99")
        local extras = require("kubgus.features.99_extras")
        extras.setup()

        -- for logging that is to a file if you wish to trace through requests
        -- for reporting bugs, i would not rely on this, but instead the provided
        -- logging mechanisms within 99.  this is for more debugging purposes
        local cwd = vim.uv.cwd()
        local basename = vim.fs.basename(cwd)
        _99.setup({
            provider = extras.provider,
            model = "claude-sonnet-5-5",
            -- fidget shows the requests instead, see 99_extras.progress
            in_flight_options = { enable = false },
            -- appended after the prompt: claude ... --print <prompt> --effort high
            provider_extra_args = { "--effort", "high" },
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

        -- continues the claude session behind the current quickfix list, if a
        -- vibe made it. the reply's rows go at the end of that list
        vim.keymap.set("n", "<leader>9c", extras.continue_vibe)

        -- the vibe prompt with what <leader>ac copies: the file, the nvim-tree
        -- node or the selected lines
        vim.keymap.set({ "n", "v" }, "<leader>9I", extras.vibe_with_reference)

        -- sends the diagnostics with no prompt window; in visual mode only those in
        -- the selection, with the selected lines as context
        vim.keymap.set({ "n", "v" }, "<leader>9d", extras.fix_diagnostics)

        -- writes a markdown tutorial and opens it in a split
        vim.keymap.set("n", "<leader>9t", function()
            _99.tutorial()
        end)
        vim.keymap.set("v", "<leader>9t", function()
            _99.tutorial({ additional_rules = { extras.selection_rule() } })
        end)

        -- saved tutorials, newest first, opened on the right like a new one
        vim.keymap.set("n", "<leader>9T", extras.pick_tutorial)

        -- no telescope model or provider picker: both offer only stale 4.x models
        -- and would replace ClaudeSwitchProvider with the stock one
    end,
}
