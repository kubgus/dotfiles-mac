-- installs the 99 extras: the wrappers on 99 internals, the autocmds and the
-- fidget timer. runs before 99's own setup, which registers the @file
-- completion provider that prompt wraps.
local followup = require("kubgus.extras.99.followup")
local progress = require("kubgus.extras.99.progress")
local prompt = require("kubgus.extras.99.prompt")
local tutorials = require("kubgus.extras.99.tutorials")

return function()
  prompt.setup()
  followup.setup()
  tutorials.setup()
  progress.setup()
end
