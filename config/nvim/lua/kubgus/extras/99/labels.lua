-- what the history and fidget call a request: its 99 type, or the label of a
-- vibe with instructions of its own. the type itself stays "vibe", as 99 and
-- these extras decide by it how a request is saved, reopened and continued.
local M = {}

-- by 99 request id. 99 replaces a request's data when its result arrives, so
-- the label waits here until save
local labels = {}

function M.set(xid, label)
  labels[xid] = label
end

-- puts the label in request.data, which 99 saves, for after a restart
function M.save(request)
  request.data.kubgus_label = request.data.kubgus_label or labels[request.xid]
end

function M.of(request)
  return request.data.kubgus_label or labels[request.xid] or request.operation
end

return M
