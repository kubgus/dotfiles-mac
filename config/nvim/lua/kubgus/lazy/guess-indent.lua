-- detects a file's indentation (tabs vs spaces, width) and sets options to match
return {
    "nmac427/guess-indent.nvim",
    -- this is the default configuration
    opts = {
        auto_cmd = true,  -- set to false to disable automatic execution
        override_editorconfig = false, -- set to true to override settings set by .editorconfig
        filetype_exclude = {  -- a list of filetypes for which the auto command gets disabled
            "netrw",
            "tutor",
        },
        buftype_exclude = {  -- a list of buffer types for which the auto command gets disabled
            "help",
            "nofile",
            "terminal",
            "prompt",
        },
        on_tab_options = { -- a table of vim options when tabs are detected
            ["expandtab"] = false,
        },
        on_space_options = { -- a table of vim options when spaces are detected
            ["expandtab"] = true,
            ["tabstop"] = "detected", -- if the option value is 'detected', the value is set to the automatically detected indent size.
            ["softtabstop"] = "detected",
            ["shiftwidth"] = "detected",
        },
    },
}
