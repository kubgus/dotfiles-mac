local group = vim.api.nvim_create_augroup('kubgus', {})
local autocmd = vim.api.nvim_create_autocmd

-- briefly highlight text that was just yanked
autocmd('TextYankPost', {
    group = group,
    pattern = '*',
    callback = function()
        vim.hl.on_yank({
            higroup = 'IncSearch',
            timeout = 40,
        })
    end,
})

-- strip trailing whitespace on every save
autocmd('BufWritePre', {
    group = group,
    pattern = "*",
    command = [[%s/\s\+$//e]],
})
