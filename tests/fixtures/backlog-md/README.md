# Backlog.md fixtures

`config.yml` and `tasks/*.md` are copied unchanged from the Backlog.md project
(https://github.com/MrLesk/Backlog.md, MIT License, Copyright (c) 2025 Backlog.md) —
its own `backlog/config.yml`, `backlog/tasks/back-741 …` and `backlog/completed/back-100.2 …`.
They are real files its CLI wrote: tests/board.test.ts checks that this board reads them,
and that a change here leaves what it does not own byte for byte as it was.

The MIT License text: https://github.com/MrLesk/Backlog.md/blob/main/LICENSE

`drafts/draft-1 …` and `drafts/draft-2 …` are copied unchanged from its own `backlog/drafts/` (real
drafts its CLI wrote; their `status: To Do` is the older spelling, which `draft promote` keeps).
`drafts/draft-3 …` is hand-written in the shape `task create --draft` writes now (`status: Draft`).
tests/board-drafts.test.ts checks accept and send back against them.
