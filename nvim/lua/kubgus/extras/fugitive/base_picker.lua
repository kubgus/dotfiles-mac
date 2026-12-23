-- a telescope picker for the commit diffs compare against, its rows as glg in
-- zprofile prints them (git log --oneline --graph --decorate), newest on top,
-- with the current base selected.
local base = require("kubgus.extras.fugitive.base")

local M = {}

-- the format is --oneline --decorate's, short hash, refs and subject, with the full hash added for the value
-- the unit separator splits the fields, since no hash, ref name or subject holds it
local LOG_FORMAT = "%h%x1f%H%x1f%d%x1f%s"

-- the full hash rev resolves to in root, or nil when it resolves to none
local function resolve(root, rev)
  local result = vim.system({ "git", "rev-parse", "--verify", "--quiet", rev .. "^{commit}" }, { cwd = root, text = true })
    :wait()
  return result.code == 0 and vim.trim(result.stdout) or nil
end

-- glg's rows of root, each { text, highlights, hash }; a row of graph only, between commits, has no hash
-- graph characters are never hex digits, so the first run of them followed by a separator is the hash
local function log_rows(root)
  local result = vim.system(
    { "git", "log", "--graph", "--color=never", "--format=" .. LOG_FORMAT },
    { cwd = root, text = true }
  ):wait()
  if result.code ~= 0 then
    vim.notify("git log failed in " .. root .. ": " .. result.stderr, vim.log.levels.ERROR)
    return nil
  end

  local rows = {}
  for line in vim.gsplit(result.stdout, "\n", { trimempty = true }) do
    local graph, short, hash, refs, subject = line:match("^(.-)(%x+)\31(%x+)\31(.-)\31(.*)$")
    if not graph then
      table.insert(rows, { text = line, highlights = { { { 0, #line }, "TelescopeResultsComment" } } })
    else
      local refs_end = #graph + #short + #refs
      table.insert(rows, {
        text = graph .. short .. refs .. " " .. subject,
        highlights = {
          { { 0, #graph }, "TelescopeResultsComment" },
          { { #graph, #graph + #short }, "TelescopeResultsIdentifier" },
          { { #graph + #short, refs_end }, "TelescopeResultsConstant" },
        },
        hash = hash,
      })
    end
  end
  return rows
end

-- picks the commit the current work tree's diffs compare against; picking main's commit follows main again
-- telescope shows the first 250 rows unfiltered, so an older current base is selected only once typed for
function M.pick()
  local root = vim.fn.FugitiveWorkTree()
  if root == "" then
    vim.notify("Not in a git work tree: " .. vim.fn.getcwd(), vim.log.levels.ERROR)
    return
  end
  local rows = log_rows(root)
  if not rows then
    return
  end

  local current = base.get(root)
  local current_hash = resolve(root, current)
  local current_index = current_hash and vim.iter(ipairs(rows)):find(function(_, row)
    return row.hash == current_hash
  end)

  local actions = require("telescope.actions")
  local action_state = require("telescope.actions.state")
  require("telescope.pickers")
    .new({}, {
      prompt_title = string.format("Compare against (current: %s)", base.label(current)),
      sorting_strategy = "ascending",
      layout_config = { prompt_position = "top" },
      default_selection_index = current_index,
      -- the current base stays selected only while nothing is typed, then the best match is
      selection_strategy = "closest",
      finder = require("telescope.finders").new_table({
        results = rows,
        entry_maker = function(row)
          return {
            value = row.hash,
            ordinal = row.text,
            display = function()
              return row.text, row.highlights
            end,
          }
        end,
      }),
      sorter = require("telescope.config").values.generic_sorter({}),
      attach_mappings = function(prompt_buf)
        actions.select_default:replace(function()
          local selection = action_state.get_selected_entry()
          -- a row of graph only is no commit, so the picker stays open
          if not selection or not selection.value then
            return
          end
          actions.close(prompt_buf)
          local rev = selection.value == resolve(root, base.DEFAULT) and base.DEFAULT or selection.value
          base.set(root, rev)
          vim.notify("Comparing against " .. base.label(rev))
        end)
        return true
      end,
    })
    :find()
end

return M
