-- highlights trailing whitespace and can strip it on demand
return {
    "johnfrankmorgan/whitespace.nvim",
    main = "whitespace-nvim", -- module name differs from the repo name
    opts = {
        highlight = "SpellLocal", -- highlight group used to flag trailing whitespace
        -- the plugin's defaults, and qf: quickfix rows are generated, and a row
        -- with empty text ends in the space after its "||"
        ignored_filetypes = { "TelescopePrompt", "snacks_picker_input", "Trouble", "help", "dashboard", "qf" },
    },
}
