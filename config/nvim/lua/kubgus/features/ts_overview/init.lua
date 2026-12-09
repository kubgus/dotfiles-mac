-- an overview of a TypeScript file in a popup: its imports, its file-level
-- definitions and the files that use its exports. see view.lua.
local view = require("kubgus.features.ts_overview.view")

local M = {}

M.open = view.open

return M
