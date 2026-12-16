-- leader key (set before plugins load so their <leader> mappings resolve)
vim.g.mapleader = " "

-- what the mappings below call. anything with a body worth reading lives in
-- kubgus.features; this file is the keys and nothing else.
local references = require("kubgus.features.agent_copy_reference")
local commit_message = require("kubgus.features.commit_message")
local copy_md_richtext = require("kubgus.features.copy_md_richtext")
local ts_overview = require("kubgus.features.ts_overview")

-- move the visual selection up/down a line and re-indent it
vim.keymap.set("v", "J", ":m '>+1<CR>gv=gv")
vim.keymap.set("v", "K", ":m '<-2<CR>gv=gv")

vim.keymap.set("n", "J", "mzJ`z")       -- join line below, keeping cursor in place
vim.keymap.set("n", "<C-d>", "<C-d>zz") -- half page down, recenter cursor
vim.keymap.set("n", "<C-u>", "<C-u>zz") -- half page up, recenter cursor
vim.keymap.set("n", "n", "nzzzv")       -- next search match, centered and unfolded
vim.keymap.set("n", "N", "Nzzzv")       -- previous search match, centered and unfolded
vim.keymap.set("n", "=ap", "ma=ap'a")   -- reindent paragraph, restoring cursor position

--vim.keymap.set("n", "<leader>vwm", function()
--    require("vim-with-me").StartVimWithMe()
--end)
--vim.keymap.set("n", "<leader>svwm", function()
--    require("vim-with-me").StopVimWithMe()
--end)

-- greatest remap ever: paste over a selection without losing the yanked text
vim.keymap.set("x", "<leader>p", [["_dP]])

-- next greatest remap ever : asbjornHaland -- yank to the system clipboard
vim.keymap.set({"n", "v"}, "<leader>y", [["+y]])
vim.keymap.set("n", "<leader>Y", [["+Y]])

-- delete into the black hole register (don't overwrite the yank register)
vim.keymap.set({"n", "v"}, "<leader>d", "\"_d")
vim.keymap.set({"n", "v"}, "<leader>D", "\"_D")

-- copy markdown as rich text, for pasting into a document or a mail client
vim.keymap.set("n", "<leader>mc", copy_md_richtext.copy_buffer, { desc = "Copy buffer as rich text" })
vim.keymap.set("v", "<leader>mc", copy_md_richtext.copy_selection, { desc = "Copy selection as rich text" })

-- copy a Claude Code @-reference to this file, for pasting into a prompt.
-- capitalised, the selected lines ride along with it; in normal mode, where
-- there is no selection to send, the two are the same.
vim.keymap.set("n", "<leader>ac", references.copy_reference, { desc = "Copy reference to this file" })
vim.keymap.set("v", "<leader>ac", references.copy_range, { desc = "Copy reference to the selected lines" })
vim.keymap.set("n", "<leader>aC", references.copy_reference, { desc = "Copy reference to this file" })
vim.keymap.set("v", "<leader>aC", references.copy_range_with_lines, { desc = "Copy reference and the selected lines" })

-- have Haiku write a commit message for the staged changes, at the cursor
vim.keymap.set("n", "<leader>gC", commit_message.insert, { desc = "Insert a commit message for the staged changes" })

-- outline this TypeScript file: its imports and file-level definitions, with
-- arrows from each to the definitions that use it
vim.keymap.set("n", "<leader>tso", ts_overview.open, { desc = "Overview of this TypeScript file" })

-- this is going to get me cancelled
--vim.keymap.set("i", "<C-c>", "<Esc>")

--vim.keymap.set("n", "Q", "<nop>")
--vim.keymap.set("n", "<C-f>", "<cmd>silent !tmux neww tmux-sessionizer<CR>")

vim.keymap.set("n", "<C-n>", "<cmd>cnext<CR>zz")
vim.keymap.set("n", "<C-p>", "<cmd>cprev<CR>zz")
vim.keymap.set("n", "<leader>k", "<cmd>lnext<CR>zz")
vim.keymap.set("n", "<leader>j", "<cmd>lprev<CR>zz")

--vim.keymap.set("n", "<leader>s", [[:%s/\<<C-r><C-w>\>/<C-r><C-w>/gI<Left><Left><Left>]])
--vim.keymap.set("n", "<leader>x", "<cmd>!chmod +x %<CR>", { silent = true })
--
--vim.keymap.set(
--    "n",
--    "<leader>ee",
--    "oif err != nil {<CR>}<Esc>Oreturn err<Esc>"
--)
--
--vim.keymap.set(
--    "n",
--    "<leader>ea",
--    "oassert.NoError(err, \"\")<Esc>F\";a"
--)
--
--vim.keymap.set(
--    "n",
--    "<leader>ef",
--    "oif err != nil {<CR>}<Esc>Olog.Fatalf(\"error: %s\\n\", err.Error())<Esc>jj"
--)
--
--vim.keymap.set(
--    "n",
--    "<leader>el",
--    "oif err != nil {<CR>}<Esc>O.logger.Error(\"error\", \"error\", err)<Esc>F.;i"
--)

-- re-source the current file
vim.keymap.set("n", "<leader><leader>", function()
    vim.cmd("so")
end)

-- professional vim keymaps -- drop in eslint-disable comments
vim.keymap.set("n", "<leader>fuckyou", "O/* eslint-disable-next-line */<Esc>j")
vim.keymap.set("n", "<leader>fuckthis", "ggO/* eslint-disable */<Esc>o<Esc><C-o>")
