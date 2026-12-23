local group = vim.api.nvim_create_augroup('kubgus', {})

-- briefly highlight text that was just yanked
vim.api.nvim_create_autocmd('TextYankPost', {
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
vim.api.nvim_create_autocmd('BufWritePre', {
    group = group,
    pattern = "*",
    command = [[%s/\s\+$//e]],
})
