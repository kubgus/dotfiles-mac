-- this config reaches into 99 internals, so recheck both when 99 updates:
-- - require("99.window").create_split, wrapped for tutorials
-- - _99.open_qfix_for_request, wrapped, and looked up through require("99") by ops/vibe and ops/search
-- - _99.__get_state().tracking and its requests' fields, polled for fidget
-- - require("99.extensions.files").completion_provider, wrapped to stop @file inlining
-- - _99.vibe() focuses its prompt float before it returns, which <leader>9I prefills
-- - a request's xid and data, which survive to open_qfix_for_request, for <leader>9c follow-ups
-- - the prompt buffer's filetype "99", for its :wq abbreviation
return {
    "ThePrimeagen/99",
    config = function()
        local _99 = require("99")

        -- 99 reads only TEMP_FILE and drops claude's reply, so a question asked
        -- the usual way would reach no one. a vibe's location lines go to the
        -- quickfix list, where <leader>9c answers in the same session
        local HEADLESS_NOTE = [[
This run is non-interactive: no person reads your reply, and no one can answer
while you work. Where your instructions say to ask first, do not take that
action. Write the question into TEMP_FILE in the form the output rules allow:
as the NOTES of a location line, as a comment above the unchanged selection, or
as the tutorial. The person reads location lines and can answer in a later turn
of this session, so put a question on the line it concerns, and do not guess
the answer.]]

        -- a version 4 UUID, the form claude --session-id takes
        local function new_uuid()
            local b = { vim.uv.random(16):byte(1, 16) }
            b[7] = bit.bor(bit.band(b[7], 0x0f), 0x40)
            b[9] = bit.bor(bit.band(b[9], 0x3f), 0x80)
            return string.format("%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x", unpack(b))
        end

        -- follow-ups started with <leader>9c, by 99 request id: the claude session
        -- to resume and the quickfix list that gets the new rows
        local followups = {}

        -- the stock ClaudeCodeProvider with claudeswitch in front: the last picked
        -- account, operator.md appended, no plugin or connectors per request.
        -- each request names its claude session, so a follow-up can resume it
        local ClaudeSwitchProvider = setmetatable({}, { __index = _99.Providers.BaseProvider })
        function ClaudeSwitchProvider._build_command(_, query, context)
            local followup = followups[context.xid]
            local session_args
            if followup then
                context.claude_session = followup.session
                session_args = { "--resume", followup.session }
            else
                context.claude_session = new_uuid()
                session_args = { "--session-id", context.claude_session }
            end
            return vim.list_extend(vim.list_extend({ "claudeswitch", "last", "--mode", "operator", "--" }, session_args), {
                "--append-system-prompt", HEADLESS_NOTE,
                "--dangerously-skip-permissions",
                "--model", context.model,
                "--print", query,
            })
        end
        -- by quickfix list id: the follow-ups whose prompt rows are in the list
        -- and whose reply is not, oldest first. each knows its first row
        local unanswered = {}

        local function forget_unanswered(followup)
            local queue = unanswered[followup.qf_id] or {}
            for i, f in ipairs(queue) do
                if f == followup then
                    table.remove(queue, i)
                    return
                end
            end
        end

        -- a follow-up's prompt goes into its quickfix list when it is submitted,
        -- one "> " row for each line, before claude's rows arrive. the rows
        -- have no location, so :cnext skips them
        local function show_prompt(followup, prompt)
            local list = vim.fn.getqflist({ id = followup.qf_id, size = 0 })
            if list.id == 0 then
                return
            end
            local rows = vim.tbl_map(function(line)
                return { text = "> " .. line, valid = 0 }
            end, vim.split(prompt, "\n"))
            followup.first_row = list.size + 1
            vim.fn.setqflist({}, "a", { id = list.id, items = rows })
            unanswered[list.id] = unanswered[list.id] or {}
            table.insert(unanswered[list.id], followup)
        end

        -- by claude session: the follow-ups waiting for the running turn of that
        -- session to end. two claude --print runs on one session at once fork
        -- it, and the next turn sees only one of them. a session is a key here
        -- while one of its follow-ups runs
        local session_queues = {}

        local function start_next(session)
            local start = table.remove(session_queues[session], 1)
            if not start then
                session_queues[session] = nil
                return
            end
            start()
        end

        -- follow-ups of one session run one at a time. a waiting one is tracked
        -- by 99 at once, so <leader>9x cancels it too
        function ClaudeSwitchProvider:make_request(query, context, observer)
            local followup = followups[context.xid]
            if not followup then
                return _99.Providers.BaseProvider.make_request(self, query, context, observer)
            end
            show_prompt(followup, context.user_prompt)
            observer.on_start()
            local session = followup.session
            local queued_observer = setmetatable({
                on_start = function() end,
                on_complete = function(status, text)
                    observer.on_complete(status, text)
                    forget_unanswered(followup)
                    start_next(session)
                end,
            }, { __index = observer })
            local function start()
                if context:is_cancelled() then
                    queued_observer.on_complete("cancelled", "")
                    return
                end
                _99.Providers.BaseProvider.make_request(self, query, context, queued_observer)
            end
            if session_queues[session] then
                table.insert(session_queues[session], start)
                return
            end
            session_queues[session] = {}
            start()
        end
        function ClaudeSwitchProvider._get_provider_name()
            return "ClaudeSwitchProvider"
        end
        function ClaudeSwitchProvider._get_default_model()
            return "claude-sonnet-5-5"
        end

        -- 99 inlines each @file of the prompt, but only a git-tracked file and only
        -- whole. claude reads files itself, so @path stays as text, and a line
        -- range or an untracked file works as well. 99 asks for the provider again
        -- on each refresh, so the module function is wrapped, not the provider
        local Files = require("99.extensions.files")
        local completion_provider = Files.completion_provider
        Files.completion_provider = function()
            local provider = completion_provider()
            provider.resolve = function()
                return nil
            end
            return provider
        end

        -- for logging that is to a file if you wish to trace through requests
        -- for reporting bugs, i would not rely on this, but instead the provided
        -- logging mechanisms within 99.  this is for more debugging purposes
        local cwd = vim.uv.cwd()
        local basename = vim.fs.basename(cwd)
        _99.setup({
            provider = ClaudeSwitchProvider,
            model = "claude-sonnet-5-5",
            -- fidget shows the requests instead, see the timer below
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

        -- finished tutorials, one markdown file each, across all projects
        local TUTORIAL_DIR = vim.fn.stdpath("cache") .. "/99/tutorials"

        -- names the buffer after the tutorial's first line, which 99's prompt
        -- makes the title, and writes it to TUTORIAL_DIR
        local function save_tutorial(buf)
            local title = vim.api.nvim_buf_get_lines(buf, 0, 1, false)[1] or ""
            local slug = title:gsub("^#+%s*", ""):lower():gsub("[^%w]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
            slug = slug ~= "" and slug:sub(1, 60) or "tutorial"
            local stem = string.format("%s/%s-%s", TUTORIAL_DIR, os.date("%Y-%m-%d"), slug)
            local path, n = stem .. ".md", 1
            while vim.uv.fs_stat(path) do
                n = n + 1
                path = string.format("%s-%d.md", stem, n)
            end
            vim.fn.mkdir(TUTORIAL_DIR, "p")
            vim.api.nvim_buf_set_name(buf, path)
            vim.api.nvim_buf_call(buf, function()
                vim.cmd("silent write")
            end)
            vim.bo[buf].buflisted = true
        end

        -- runs fn in a normal window. a :vsplit or :copen from a 99 prompt float
        -- puts the new buffer in the float.
        -- nvim_win_call puts focus back where it was, so typing goes on
        local function from_normal_window(fn)
            local function is_normal(win)
                return vim.api.nvim_win_get_config(win).relative == ""
            end
            if is_normal(vim.api.nvim_get_current_win()) then
                return fn()
            end
            local target = vim.fn.win_getid(vim.fn.winnr("#"))
            if target == 0 or not is_normal(target) then
                target = vim.tbl_filter(is_normal, vim.api.nvim_tabpage_list_wins(0))[1]
            end
            return vim.api.nvim_win_call(target, fn)
        end

        -- 99 opens a finished tutorial with :vsplit in the current window, and
        -- only tutorials use create_split. the wrapper changes three things:
        -- - the split opens on the right, whatever 'splitright' says
        -- - the split comes from a normal window, see from_normal_window
        -- - a new tutorial is named and saved, see save_tutorial
        -- this replaces a 99 internal: recheck it when the plugin updates
        local Window = require("99.window")
        local create_split = Window.create_split
        Window.create_split = function(...)
            local args = { ... }
            local function open_right()
                local splitright = vim.o.splitright
                vim.o.splitright = true
                local ok, result = pcall(create_split, unpack(args))
                vim.o.splitright = splitright
                if not ok then
                    error(result, 0)
                end
                return result
            end
            local split = from_normal_window(open_right)
            -- a reopened tutorial already has its name and file
            if vim.api.nvim_buf_get_name(split.buffer) == "" then
                save_tutorial(split.buffer)
            end
            return split
        end

        -- a follow-up's rows go under its prompt rows, in the list it continues,
        -- and that list becomes the current one. a later prompt already shown
        -- stays below them. false when the list has left the quickfix stack,
        -- which keeps ten
        local function append_followup(followup, request)
            local list = vim.fn.getqflist({ id = followup.qf_id, nr = 0, idx = 0, items = 0 })
            if list.id == 0 then
                return false
            end
            forget_unanswered(followup)
            local rows = request:qfix_data()
            local later = unanswered[list.id] or {}
            if #later == 0 then
                vim.fn.setqflist({}, "a", { id = list.id, items = rows })
            else
                local items = list.items
                for i, row in ipairs(rows) do
                    table.insert(items, later[1].first_row + i - 1, row)
                end
                for _, f in ipairs(later) do
                    f.first_row = f.first_row + #rows
                end
                vim.fn.setqflist({}, "r", { id = list.id, items = items, idx = list.idx })
            end
            vim.cmd(list.nr .. "chistory")
            vim.cmd("copen")
            return true
        end

        -- the follow-up prompt rows in their own color. a syntax match follows
        -- the text, so it needs no redraw when a list is refilled or swapped.
        -- it must come after syntax/qf.vim, which this autocmd runs before:
        -- at the same column the last defined item wins. the group keeps it from
        -- the au! Syntax in synload.vim, which drops every ungrouped one
        vim.api.nvim_set_hl(0, "Qf99Prompt", { default = true, link = "Special" })
        vim.api.nvim_create_autocmd("Syntax", {
            group = vim.api.nvim_create_augroup("kubgus_99_prompt_rows", {}),
            pattern = "qf",
            callback = function(ev)
                vim.schedule(function()
                    if vim.api.nvim_buf_is_valid(ev.buf) then
                        vim.api.nvim_buf_call(ev.buf, function()
                            vim.cmd([[syntax match Qf99Prompt /^|| > .*$/]])
                        end)
                    end
                end)
            end,
        })

        -- a finished vibe or search runs :copen in the current window, so a 99
        -- prompt float open at that moment gets the quickfix list. 99 calls it
        -- through require("99"), so replacing the field reaches it.
        -- a vibe's list keeps its claude session in the list context for
        -- <leader>9c, and in request.data, which 99 saves, for a list reopened
        -- from 99's request history after a restart
        local open_qfix_for_request = _99.open_qfix_for_request
        _99.open_qfix_for_request = function(request)
            return from_normal_window(function()
                local session = request.data.claude_session or request.claude_session
                if request.operation == "vibe" then
                    request.data.claude_session = session
                end
                local followup = followups[request.xid]
                if followup and append_followup(followup, request) then
                    return
                end
                open_qfix_for_request(request)
                if request.operation == "vibe" and session then
                    vim.fn.setqflist({}, "a", { context = { claude_session = session } })
                end
            end)
        end


        -- one fidget progress item per running request. 99 has no events, so
        -- its request list is polled
        do
            local progress = require("fidget.progress")
            local handles = {}
            -- counts characters, not bytes, so a multibyte prompt is never cut mid-character
            local function shorten(text, max)
                if vim.fn.strchars(text) <= max then
                    return text
                end
                return vim.fn.strcharpart(text, 0, max) .. "…"
            end
            vim.uv.new_timer():start(0, 250, vim.schedule_wrap(function()
                for _, request in ipairs(_99.__get_state().tracking:active()) do
                    if not handles[request] then
                        handles[request] = progress.handle.create({
                            title = request.operation,
                            message = shorten(vim.split(request.user_prompt, "\n")[1], 50),
                            lsp_client = { name = "99" },
                        })
                    end
                end
                for request, handle in pairs(handles) do
                    if request.state ~= "requesting" then
                        handle:report({ message = request.state })
                        handle:finish()
                        handles[request] = nil
                    end
                end
            end))
        end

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

        -- the first and last line of the visual selection, 1-based
        local function selected_lines()
            local first, last = vim.fn.line("v"), vim.fn.line(".")
            if first > last then
                return last, first
            end
            return first, last
        end

        -- vibe and tutorial take no selection, so in visual mode the selected
        -- lines go in as a rule: 99 inlines a rule's file as <selection>...</selection>
        local function selection_rule()
            local buf = vim.api.nvim_get_current_buf()
            local first, last = selected_lines()
            local location = string.format("%s:%d-%d", vim.api.nvim_buf_get_name(buf), first, last)
            local path = vim.fn.tempname()
            local lines = vim.list_extend({ location }, vim.api.nvim_buf_get_lines(buf, first - 1, last, false))
            vim.fn.writefile(lines, path)
            vim.api.nvim_feedkeys(vim.keycode("<Esc>"), "nx", false)
            return { name = "selection", path = path }
        end

        -- edits files directly, then lists what it changed in the quickfix list
        vim.keymap.set("n", "<leader>9i", function()
            _99.vibe()
        end)

        -- :wq in a 99 prompt submits, and the float closes, so its :q would
        -- close the window that took focus, or quit nvim from the last one.
        -- the abbreviation expands only as the whole command, not inside :s/x/
        vim.api.nvim_create_autocmd("FileType", {
            pattern = "99",
            callback = function()
                for _, cmd in ipairs({ "wq", "x" }) do
                    vim.cmd(string.format(
                        [[cnoreabbrev <buffer> <expr> %s getcmdtype() == ":" && getcmdline() == "%s" ? "w" : "%s"]],
                        cmd, cmd, cmd))
                end
            end,
        })

        -- continues the claude session behind the current quickfix list, if a
        -- vibe made it. the reply's rows go at the end of that list
        vim.keymap.set("n", "<leader>9c", function()
            local list = vim.fn.getqflist({ id = 0, context = 0 })
            local session = type(list.context) == "table" and list.context.claude_session
            if not session then
                vim.notify("99: the current quickfix list does not come from a vibe")
                return
            end
            followups[_99.vibe()] = { session = session, qf_id = list.id }
            vim.cmd("startinsert")
        end)

        -- <leader>9I prefills what <leader>ac copies: the @-reference to the file,
        -- the nvim-tree node or the selected lines
        local references = require("kubgus.features.agent_copy_reference")

        -- claude reads a bare reference from disk, so unsaved changes do not reach it
        local function warn_if_unsaved(path)
            local buf = vim.fn.bufnr(path)
            if buf ~= -1 and vim.bo[buf].modified then
                vim.notify("99: " .. path .. " has unsaved changes, claude reads the file on disk",
                    vim.log.levels.WARN)
            end
        end

        -- opens the vibe prompt with text typed in and the cursor on a new line
        -- after it. nil text means references already said why there is none
        local function vibe_prefilled(text)
            if not text then
                return
            end
            local lines = vim.list_extend(vim.split(text, "\n"), { "", "" })
            _99.vibe()
            vim.api.nvim_buf_set_lines(0, 0, -1, false, lines)
            vim.api.nvim_win_set_cursor(0, { #lines, 0 })
            vim.cmd("startinsert")
        end

        -- the current file, or the node under the cursor in nvim-tree
        vim.keymap.set("n", "<leader>9I", function()
            local path = references.current_file()
            if vim.bo.filetype == "NvimTree" then
                local node = require("nvim-tree.api").tree.get_node_under_cursor()
                path = node and node.absolute_path
            end
            if path then
                warn_if_unsaved(path)
            end
            vibe_prefilled(references.reference(path))
        end)
        vim.keymap.set("v", "<leader>9I", function()
            local path = references.current_file()
            if path then
                warn_if_unsaved(path)
            end
            vibe_prefilled(references.reference(path, references.take_selection()))
        end)

        -- the current buffer's diagnostics that touch lines first..last (1-based,
        -- nil for the whole buffer) as a rule, one "path:line:col: SEVERITY [source] message" each
        local function diagnostics_rule(first, last)
            local buf = vim.api.nvim_get_current_buf()
            local name = vim.api.nvim_buf_get_name(buf)
            local lines = {}
            for _, d in ipairs(vim.diagnostic.get(buf)) do
                local end_lnum = d.end_lnum or d.lnum
                if not first or (d.lnum < last and end_lnum >= first - 1) then
                    table.insert(lines, string.format("%s:%d:%d: %s [%s] %s", name, d.lnum + 1, d.col + 1,
                        vim.diagnostic.severity[d.severity], d.source or "?", (d.message:gsub("\n", " "))))
                end
            end
            if #lines == 0 then
                return nil
            end
            local path = vim.fn.tempname()
            vim.fn.writefile(lines, path)
            return { name = "diagnostics", path = path }
        end

        local DIAGNOSTICS_PROMPT = "Fix the LSP diagnostics listed in <diagnostics>. Change only what the fixes need."

        -- sends the diagnostics with no prompt window; in visual mode only those in
        -- the selection, with the selected lines as context
        vim.keymap.set("n", "<leader>9d", function()
            local rule = diagnostics_rule()
            if not rule then
                vim.notify("99: no diagnostics in this buffer")
                return
            end
            _99.vibe({ additional_prompt = DIAGNOSTICS_PROMPT, additional_rules = { rule } })
        end)
        vim.keymap.set("v", "<leader>9d", function()
            local rule = diagnostics_rule(selected_lines())
            if not rule then
                vim.api.nvim_feedkeys(vim.keycode("<Esc>"), "nx", false)
                vim.notify("99: no diagnostics in the selection")
                return
            end
            _99.vibe({ additional_prompt = DIAGNOSTICS_PROMPT, additional_rules = { rule, selection_rule() } })
        end)

        -- writes a markdown tutorial and opens it in a split
        vim.keymap.set("n", "<leader>9t", function()
            _99.tutorial()
        end)
        vim.keymap.set("v", "<leader>9t", function()
            _99.tutorial({ additional_rules = { selection_rule() } })
        end)

        -- saved tutorials, newest first, opened on the right like a new one
        vim.keymap.set("n", "<leader>9T", function()
            local actions = require("telescope.actions")
            local action_state = require("telescope.actions.state")
            vim.fn.mkdir(TUTORIAL_DIR, "p")
            require("telescope.builtin").find_files({
                prompt_title = "99 Tutorials",
                cwd = TUTORIAL_DIR,
                find_command = { "ls", "-t" },
                attach_mappings = function(prompt_buf)
                    actions.select_default:replace(function()
                        local entry = action_state.get_selected_entry()
                        actions.close(prompt_buf)
                        from_normal_window(function()
                            vim.cmd("rightbelow vsplit " .. vim.fn.fnameescape(entry.path))
                        end)
                    end)
                    return true
                end,
            })
        end)

        -- no telescope model or provider picker: both offer only stale 4.x models
        -- and would replace ClaudeSwitchProvider with the stock one
    end,
}
