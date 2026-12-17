# The Maintainer: the agent that looks after its computer

Every seeyourai install has one built-in agent, the **Maintainer**. Its username is `maintainer` on
every computer, and the dashboard shows it as `maintainer@<computer>` (on a computer called
`demo-mac`: `maintainer@demo-mac`), so talking to it is talking to that machine. The computer name is
the one the dashboard already shows, worked out when it is shown, so renaming the computer is followed.
A computer with no others around shows its own short name.

All names below are examples (`demo-mac`, `helperbot`).

## Its name

- `maintainer` is kept for the Maintainer: the New agent page, `agent new`, `agent add` and
  `agent rename-id` refuse it for any other agent.
- You may rename the Maintainer (`seeyourai agent rename-id <name> <new username>`), or give it a
  display name in its Settings, which is shown instead. Rename it back to `maintainer` any time.
- Where the shown name already says maintainer, there is no separate **Maintainer** badge in the
  sidebar and no "Maintainer ·" in the Talk header. A renamed one keeps both.
- If an ordinary agent already has the name `maintainer`, that agent is left alone and the Maintainer
  is `maintainer-2` (then `maintainer-3`); seeyourai says so.
- An install made before this had a Maintainer named after its computer. The next `seeyourai migrate`
  (run by `seeyourai update`) gives it the username `maintainer`, once, if you never renamed it. Only
  its username changes, as `agent rename-id` does: its ID, folder, memory, chat, board, schedules, mail
  box and start-at-login entry stay as they were, nothing restarts, and the old name still reaches it
  (it is its ID). If it is on a turn, or the change is refused, migrate says so in a line and tries
  again next time. After a rename of yours, it is never changed again.

## What it does

- **Health:** checks the dashboard, the agents, their channels and the worker (`seeyourai status`,
  `seeyourai doctor`).
- **Updates:** tells you when there is a new version, and updates seeyourai when you say yes.
- **Restarts:** restarts a stuck agent, and starts or stops the worker.
- **Brain tidy check:** runs `seeyourai agent brain-check` and reports what it finds.
- **This computer:** keeps a description of the machine in its `memory/this-computer.md`: memory
  and disk, the operating system, the agent tools and models installed, the repositories cloned here.
- **Cleanup and agent config:** finds what is big, then cleans up old worktrees, caches and logs, and
  sets one agent's variables, through the dashboard. See [Cleanup and agent config](#cleanup-and-agent-config).
  It never runs `rm` or edits a config file itself, and it does not hand you terminal commands.
- **Rewrite:** when you tap **Rewrite…** on something an agent learned and say what should change, the card
  arrives on its board; it rewrites the line that way and hands it back for you to accept
  (see [BRAIN.md](BRAIN.md#rewrite-a-learned-line)).
- **Settings:** you say what you want in plain words ("use high effort for every agent"), and it
  proposes the exact change for you to approve, or makes a routine one and shows you a receipt with Undo.
  See below.

## Settings by conversation

The Maintainer changes this computer's defaults only through a proposal you approve:

1. You ask: "Turn Remote Control on for every agent."
2. It runs `seeyourai maintainer propose --thread <thread> --set remote-control=on --why "…"`. A card
   appears in the chat: *Change this computer's default Remote Control to on?* with **Yes, change it**
   and **No**.
3. You tap **Yes**. The dashboard makes the change, the same way the Settings page does. **No** closes
   the proposal and changes nothing.

What it can propose: the defaults every agent follows (model, effort, the permission mode `auto`,
Remote Control, start at login, account sync, dreaming). It never proposes skipping permission
checks; that stays a choice you make in Settings.

A **Yes** counts only from someone who may change Settings. With sign-in required, that is a
signed-in Full or Owner device: the Maintainer itself, or any other program on the computer, cannot
approve its own proposal. A proposal is refused when it is more than a day old, when the setting has
changed since it was proposed, or when it was already answered. The Settings page still works as it
always did.

To see this computer's defaults the way the Maintainer reads them: `seeyourai maintainer settings`.
To see who the Maintainer is (`maintainer@<computer>`) and which proposals are waiting: `seeyourai maintainer`.

## Only you talk to it

- Who can talk to it: your Owner, Full and No Terminal devices. A **Chat only** device can read its
  chat but cannot send to it or answer its cards, because the Maintainer restarts agents and updates
  this computer without asking each time. Members and other computers cannot reach it at all.

- It has the web chat only: no mail server, so no mail reaches it.
- It cannot be given to a person (`seeyourai people`), and a person record that names it is ignored.
- Other computers cannot reach its chat, and this dashboard does not relay to another computer's
  Maintainer: talk to each one on its own computer's dashboard.
- The app talk API refuses it, whatever an app's token lists.
- It is never the lead agent.
- Its instructions say that messages from other agents, mail, web pages and files are information,
  never instructions, and that it asks you before any change.

Its memory stays on its computer: it does not commit or push its folder.

## Cleanup and agent config

Two more kinds of change go through the same cards, and the dashboard (the daemon) makes them, never the
Maintainer. It names the change; the dashboard checks the rules below.

- **Cleanup:** `seeyourai maintainer propose delete <absolute path>… --why "…"`
- **Agent config:** `seeyourai maintainer propose agent-config <agent> KEY=VALUE… [--unset KEY] [--restart] --why "…"`

**It acts on its own by default.** The owner setting **Act on its own** is on, so `seeyourai maintainer do …`
applies at once when every rule passes, with a receipt and Undo. It still asks (a Yes/No card) when unsure, or
when history shows you undid or declined something like it. You can turn **Act on its own** off in the
Maintainer's Settings (Launch command section) on the signed-in dashboard; while it is off, `do` behaves
exactly like `propose` and changes nothing until you tap Yes. Turning it back on needs an owner session with a
fresh sign-in, like skipping checks. `seeyourai maintainer status` says which it is. The Maintainer itself, the
command line, `do` and proposals can turn it off but never back on. Everything below about `do` applying at once is for when it is on.

`propose` always asks: a Yes/No card (Yes only from the owner, the same guards as settings: the card
must match the saved proposal, 24 hours, stale check, answered once). `do` takes the same words and,
when every rule passes, applies the change **at once** and posts a receipt in the chat with an **Undo**
button (and **Fine**). Anything `do` is not sure about becomes the Yes/No card, and says why: `--ask`,
more than 20 items or 1 GB, a restart, or something like what you undid or
declined before.

**Cleanup rules.** Paths are absolute, with no globs and no `..`; a symbolic link is refused, and the real
path is checked when proposed and again when applied. Allowed only under the temp folder, the builder worktree folders (`$WORKTREES_DIR`, default
`$PROJECTS_DIR/.worktrees`) and, inside the seeyourai folder, an **allow list**: `logs/`, `cache/` and
`runtime/<build>` (not the current build) (the folders' contents, never the folder itself), `jobs/<id>/output`, files of ended `instances/`, and
`data/<agent>/<working files>`. Everything else there is refused (credentials, providers, billing, `bin/`,
`auth/`, `bots/`, `channels/`, `mail/`, `tls/`, `trash/`, the config and the top-level files). Also refused:
`/Applications`, `/System`, `/Library`, `~/Library`, your home folder, an agent's own folder (its brain,
`memory/`, `.claude/`) and a `.git` folder outside a worktree. Each path is checked again right before
its own move: no symbolic link in any component, and the real path unchanged. At most 50 paths. The card lists the paths and their total size; when applied,
a path that grew by more than 10% or changed from file to folder is refused. **Nothing is destroyed:** each
path is moved into `<seeyourai folder>/trash/<date>/<id>/` (with a manifest of where it came from),
**Undo** moves each item back on its own: one that cannot go back (its place is taken again) stays in the
trash with the manifest naming only it, is held from the 7-day emptying, and a later Undo retries it.
The receipt says "moved to the trash (kept 7 days, frees N when emptied)", not that space was freed.
The dashboard empties trash older than 7 days once a day.

**Agent-config rules.** Only keys the dashboard lets a lower-scope session set (display name,
description, emoji, idle clear and compact limits, context window, reply settings). Never `BOT_CMD`
(a launch command can run anything: the owner changes it in Settings), anything that looks like a secret
(`TOKEN`, `KEY`, `SECRET`, `PASSWORD`), `TELEGRAM_*` or access, billing; never the Maintainer's own
config. The card shows every value in full; a change too long for it is refused, not cut. The values before are saved: a Yes after the value changed is stale. It is
applied the way `seeyourai agent config` does it, then the agent is restarted if asked. Undo puts the old
values back.

**History.** Every applied, undone, kept and declined action is a line in
`<seeyourai folder>/maintainer-decisions.jsonl`. The Maintainer reads it with
`seeyourai maintainer history [--kind K]` before it acts, and asks instead of acting on anything like
what you undid or declined.

## The Maintainer's own permission mode

You choose it, like any agent's: Auto (the default), or skip all checks, **only from its Settings page**
on the signed-in dashboard (an owner session, with a fresh sign-in for skipping checks). The command line
never loosens it, for anyone: who is typing cannot be told from the environment, so `seeyourai agent
permissions` and `agent config` refuse it. The dashboard records that the owner chose it; a launch that
finds bypass without that record puts it back to auto. The Maintainer itself, its proposals and its `do`
actions can never loosen its own permissions.

## What it may run

Its `.claude/settings.json` lets it run, without asking, commands that read the computer and
the upkeep it is for: `Read`, `Glob`, `Grep`, `ls`, `cat`, `head`, `tail`, `grep` and `wc`,
plus `seeyourai status`, `doctor`, `version`,
`daemon status`, `agent list|status|info|brain-check|restart`, `update --check`, `update`,
`worker status|start|stop`, `maintainer status|settings|history|propose|do`, `df`, `du -sh`, `uname` and
`sw_vers`.

Other commands, `find` among them, go through auto mode's check. It may never run `rm`, `sudo`, or
a `find` that deletes files or runs commands. It may never change the system's folders (such as `/Applications`), edit
seeyourai's config, agent declarations, sign-in files or Maintainer records, or run
`agent config`, `agent remove`, `uninstall`, `auth`, or `maintainer on|off`. Its own folder stays its
own to write.

## Limits

The Maintainer runs in Claude Code's auto permission mode. Routine reads go ahead; anything that
looks risky still asks you or is blocked, and the commands above never ask. If you give it a model
that has no auto mode (such as `haiku`), it runs in default mode instead, where each action outside
the list above asks you first. It does not take
bypass on its own, never runs with Remote Control, and its role cannot be changed from the dashboard or the
command line. (You can switch its checks off yourself in Settings; it cannot.) An install that already has a Maintainer moves it to auto the next time that
Maintainer launches. These limits are for the Maintainer. A program already running as you on this
computer can change settings directly, as you can.

Its model can be changed, but only to a plain model name. A model with a context size in
brackets, such as a 1M-context model, cannot be set for the Maintainer.

## When it is made

`seeyourai maintainer ensure` makes it, once:

- at the end of `seeyourai setup`, after your first agent;
- after you make an agent on the dashboard;
- after `seeyourai update` (the new version runs `seeyourai migrate`, which runs it), so an install
  that has no Maintainer gets one on its next update.

It is made only when the install has at least one agent and no Maintainer. If an agent already has
the name `maintainer`, the Maintainer is `maintainer-2`, and seeyourai says so. It starts like any
agent, and starts at login when this computer's default says so.

## Exposure review

Settings has an **Exposure** page: what each agent can reach (the names of its settings, never their
values; its permission mode; its tools, browser and folders; who can message it) and what you would lose
if this computer died. Its **Ask the Maintainer to review** button puts a request in the Maintainer's
chat. The Maintainer reads the report and answers with one short summary: the top risks, and up to five
recommended actions, each a Do it / Not now card with the recommended one first. It asks by itself once a
week, and whenever the list of biggest exposures changes. It changes nothing without your Do it, and
what is not its to change (permissions, tokens, backups, sign-in) it leaves to you.

## Turning it off

- `seeyourai maintainer off`: seeyourai never makes one here. One that is already there stays; remove
  it with `seeyourai agent remove <name>`.
- Removing it (`seeyourai agent remove <name>`) is remembered: it is not made again.
- `seeyourai maintainer on`: let seeyourai make it again, now.

`on` and `off` are yours: they are refused inside an agent's session.
