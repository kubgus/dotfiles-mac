-- a steady block in every mode: "" left the style to the terminal, and rex blinks by default
vim.opt.guicursor = "a:block-blinkon0"

vim.opt.nu = true
vim.opt.relativenumber = true

vim.opt.tabstop = 4
vim.opt.softtabstop = 4
vim.opt.shiftwidth = 4
vim.opt.expandtab = true

vim.opt.smartindent = true

vim.opt.wrap = false

vim.opt.swapfile = false
vim.opt.backup = false
vim.opt.undodir = os.getenv("HOME") .. "/.vim/undodir"
vim.opt.undofile = true

vim.opt.hlsearch = false
vim.opt.incsearch = true

vim.opt.termguicolors = true

vim.opt.scrolloff = 8
vim.opt.signcolumn = "yes"
vim.opt.isfname:append("@-@")

vim.opt.updatetime = 50

vim.opt.colorcolumn = "80"

-- netrw (the built-in file explorer) appearance
vim.g.netrw_browse_split = 0 -- open selected files in the current window
vim.g.netrw_banner = 0       -- hide the help banner at the top
vim.g.netrw_winsize = 25     -- take up 25% of the window width
