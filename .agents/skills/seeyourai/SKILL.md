---
name: seeyourai
description: How this bot runs under seeyourai, and how to change it. Use when asked to change a bot's setup (launch command, model, channels, Telegram, mail, logs, a new bot), or to restart / reload / reboot the session, pick up new skills or config, or start fresh.
---

# seeyourai

This bot is run by seeyourai: a watchdog keeps its session alive in tmux, commits and
pushes its folder, and runs its schedules. Read the reference that fits the request
(each is in `references/` next to this file):

- **Change a bot's setup** (launch command, model, channels, Telegram, mail, logs,
  a new bot): `references/configure.md`
- **Restart this session** (restart / reload / reboot, pick up new skills or
  config, free context): `references/restart.md`

## Your board

Every bot has a board on its dashboard page (the Board tab): what you are doing and what you
need to do. It lives in `backlog/` in your folder, in [Backlog.md](https://github.com/MrLesk/Backlog.md)'s
format: `backlog/config.yml` (the statuses, `To Do`, `In Progress`, `Done` by default) and one
Markdown file per task, `backlog/tasks/task-12 - Some title.md`, with YAML frontmatter (`id`,
`title`, `status`, `assignee`, `labels`, `ordinal` ...) and a body (`## Description`).

- **Keep it current as you work.** Add a task when you take something on, set `status:` to
  `In Progress` while you do it, and to `Done` when it is finished.
- **Assign to the human when you need them**: `assignee: ['@human']`. It appears on their Home
  under "Waiting on you". Say in the description what you need from them.
- **Say how urgent it is and what it holds up.** Set `priority: high` (or `medium`, `low`) on the
  task for them, and add its id to the `dependencies:` of each of your tasks that is stuck until
  they act (Backlog.md's dependencies point from the blocked task to the one it waits for). Their
  list is ordered by priority, then by how many tasks it unblocks, then by age.
- **Their board edits arrive as mail** from `dashboard` (a short line: a card moved, a note
  added, a task edited). Read the task file for the detail; notes are in its `## Comments`.
- If the `backlog` CLI is installed you may use it (`backlog task create`, `backlog task edit`).
  Writing the files directly is fine. Keep the layout and keys as above so both can read them.

## Your canvas

On the web channel you have a `canvas` tool: a pane beside the human's conversation that you
set, change and read back. Use it when something is easier to look at than to hear: a few
numbers, a short list to pick from, a page of the dashboard.

- `show` with `view` (a path of this dashboard, such as `/bot/<name>/board`; prefer it for
  anything the dashboard already has) **or** `a2ui` (A2UI 1.0 messages). `read` returns what is
  showing and their last taps; `clear` hides the pane.
- **Say aloud what you put up**, and keep it glanceable: a heading, a few big items.
- A2UI ids are identifiers (letters, digits, `_`; a dash draws nothing), the root component has
  id `root`, and there is one custom component, `Metric` (`label`, `value` as a string, `note`).
  Make the things to tap `Button`s and put the item's id in the action's `context`.
- A tap arrives as a message from them: `[canvas tap: <name> on <component id> — <context>]`.
- Full reference: `docs/CANVAS.md` in the seeyourai repo.
