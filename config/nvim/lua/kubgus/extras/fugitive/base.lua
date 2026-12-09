-- the revision diffs compare against, kept per work tree for this nvim
-- session: main until a commit is picked.
local M = {}

M.DEFAULT = "main"

-- the picked commit of each work tree root, as a full hash; a root without one compares against main
local picked = {}

-- the revision root compares against: a picked commit's full hash, or "main"
function M.get(root)
  return picked[root] or M.DEFAULT
end

-- "main" or nil goes back to following main, wherever it moves
function M.set(root, rev)
  picked[root] = rev ~= M.DEFAULT and rev or nil
end

-- rev as titles and messages show it: "main", or a hash cut to 7 characters
function M.label(rev)
  return rev == M.DEFAULT and rev or rev:sub(1, 7)
end

return M
