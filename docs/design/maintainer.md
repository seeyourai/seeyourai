# The Maintainer (design)

Every install has one built-in agent, the **Maintainer**. It looks after its own computer:
health checks, updates, restarting agents and the worker, the brain tidy check, a description
of the machine, and lists of disk space that could be freed. The owner changes install settings
by asking it in plain words; it proposes the exact change and the owner taps Yes.

User guide: [docs/MAINTAINER.md](../MAINTAINER.md).

## Shape

- **An agent with a role.** `BOT_ROLE=maintainer` in its `.env` (in `~/.seeyourai/bots/`, outside
  the agent's folder). Only `ensureMaintainer` (`src/commands/maintainer.ts`) sets it, through
  `NewBotDeps.role`: a dependency, never a field of a creation request, so neither the dashboard's
  New agent page nor `agent new` can make one. Its template (`maintainer`,
  `src/lib/bot/maintainer-role.ts`) is hidden from `agent new --template`.
- **Named `maintainer`.** Its username is `maintainer` on every computer, reserved
  (`reservedUsernameError`, `src/lib/bot/maintainer-name.ts`): `nameError` (New agent, `agent new`),
  `assertNewBot` (`agent add`) and `usernameError` (`agent rename-id`) refuse it for any agent that is not
  the Maintainer. On a clash with an agent, a retired name or a terminal session: `maintainer-2`,
  `-3`…, and it says so. Never the lead agent.
- **Shown as `maintainer@<computer>`.** Worked out when shown, never stored (`maintainerLabel`; the
  page's `botLabel` in `src/ui/bot-names.ts` is the one place), with the computer name the Computers
  list gives for this computer, so a computer rename is followed. A display name wins. Where the shown
  name says maintainer, the sidebar badge and the header's "Maintainer ·" are left out
  (`nameSaysMaintainer`).
- **Old installs.** `migrate` runs `migrateMaintainerUsername` (before `ensure`): when the record in
  `maintainer.json` matches the agent's ID and name, and it has no username or display name of the
  owner's, it does what `rename-id` does (the username line only: ID, folder and everything under them
  stay, nothing restarts) and writes `usernamed` in the record, so it happens once and a later rename
  is never undone. Busy (its pane shows a turn) or refused: one line, tried at the next migrate; it
  never fails the update.
- **Made once.** `seeyourai maintainer ensure` runs at the end of `seeyourai setup`, after an agent
  is made on the dashboard (in the background), and after `seeyourai update` on the new code right
  after `migrate`. It does nothing when one exists, when `MAINTAINER=off` is in `~/.seeyourai/config`,
  when the one it made was removed (its ID is kept in `~/.seeyourai/maintainer.json`), or when the
  install has no agent yet. A lock file (`maintainer.lock`) keeps two runs from both making one.
- **Web chat only.** No mail server in its `.mcp.json`, so no mail reaches it and no mail notice
  is typed into its session. GIT_SYNC is off: its memory stays on this computer.

## Owner only, in code

| Path | Rule |
| --- | --- |
| People | `people add/agents` refuse it; a person record (auth.json) that names it is ignored by the gate. |
| Chat API | Members and other computers (`via host`) are refused for its threads. |
| `name@host` | This dashboard refuses to relay to a computer's Maintainer. |
| App talk API | Refused whatever the token's list says. |
| Lead | It is never made the lead. |

## Propose, then tap

1. The Maintainer runs `seeyourai maintainer propose --thread T --set effort=high --why "…"`.
2. That calls `POST /api/maintainer/propose`: the change is checked with the Settings page's own
   parser (`parseDefaultsPatch`), bypass is refused, the proposal is saved in
   `~/.seeyourai/maintainer-proposals.json` and a Yes/No decision card is posted in thread T.
3. A tap on Yes goes through the chat answer route. It needs the Settings page's rights; with sign-in
   on, a signed-in Full or Owner session (so the Maintainer itself, or any local program, cannot
   approve). Expired (24 h), stale (the setting changed since) or settled proposals are refused, and
   the card's text must still match the saved record word for word.
4. Inside one lock, the change is checked again (bypass refused) and written with the Settings
   page's own `writeDefaults`. A No closes the proposal.

Covered: the install defaults (model, effort, permission mode `auto`, Remote Control, start at
login, account sync, dreaming).

## Pinned permissions

Its `.claude/settings.json` allows only the read and upkeep commands (`seeyourai status`, `doctor`,
`version`, `daemon status`, `agent list|status|info|brain-check|restart`, `update --check`, `update`,
`worker status|start|stop`, `maintainer status|settings|propose`, `df`, `du -sh`, `uname`, `sw_vers`)
and denies `rm`, `sudo`, system folders, seeyourai's config, declarations, sign-in and Maintainer
files (not its own folder), `agent config|remove`, `uninstall`, `auth` and `maintainer on|off`. The
lists are pinned by a test. They are a guard rail: the real lines are the owner-only gate and the
tap, both enforced by the dashboard.

## Not in v1

Setting up a fresh install, placing jobs by what a computer can do, and a Computers group in the
sidebar.
