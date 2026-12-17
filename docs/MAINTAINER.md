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
- **Disk space:** finds what is big and lists what could go, with sizes. It never deletes anything;
  you decide and do it.
- **Rewrite:** when you tap **Rewrite…** on something an agent learned and say what should change, the card
  arrives on its board; it rewrites the line that way and hands it back for you to accept
  (see [BRAIN.md](BRAIN.md#rewrite-a-learned-line)).
- **Ask about an agent:** see [below](#ask-it-about-an-agent).
- **Settings:** you say what you want in plain words ("use high effort for every agent"), and it
  proposes the exact change for you to approve. See below.

## Ask it about an agent

Ask the Maintainer what another agent knows: "how does helperbot get the analytics data, and how does it
know?" It reads that agent's brain, read-only, and the agent is not interrupted (no mail, no message). It
reads the instructions file (with its `## Taught` rules), the `memory/` notes, the skills, and the recent
learning (`seeyourai learn history --agent helperbot`). Nothing else in the agent's folder is readable, a
path that leaves the brain is refused, and a link is never followed. The reading command is
`seeyourai maintainer brain <agent> [--file memory/<note>.md]`.

The answer ends with three blocks:

- `Sources:` one line per file used (`- instruction: AGENTS.md (quote)`, `- memory: memory/<file>.md`,
  `- skill: <name>`, `- learned: <change id>`), or `- guess` for what no file says.
- `Gaps:` what the agent would need and has written nowhere.
- `Contradictions:` two places that disagree, both cited.

For a gap or contradiction it may offer a fix as a rule, with `seeyourai learn "<one line>" --agent helperbot --why "…"`.
That is the same proposal an agent makes for itself: a before/after on that agent's review list, and nothing
changes until you accept it. The Maintainer never edits the other agent's files. To reword a line the agent
already learned, tap **Rewrite…** on it ([BRAIN.md](BRAIN.md#rewrite-a-learned-line)). To ask the agent itself,
from what it has loaded now, ask it in its own chat. An existing Maintainer reads the new instructions only
once its instructions are refreshed; its permissions gain the reading command on the next `seeyourai migrate`.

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

## What it may run

Its `.claude/settings.json` lets it run, without asking, commands that read the computer and
the upkeep it is for: `Read`, `Glob`, `Grep`, `ls`, `cat`, `head`, `tail`, `grep` and `wc`,
plus `seeyourai status`, `doctor`, `version`,
`daemon status`, `agent list|status|info|brain-check|restart`, `update --check`, `update`,
`worker status|start|stop`, `maintainer status|settings|propose`, `df`, `du -sh`, `uname` and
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
bypass, never runs with Remote Control, and its role cannot be changed from the dashboard or the
command line. An install that already has a Maintainer moves it to auto the next time that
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

## Turning it off

- `seeyourai maintainer off`: seeyourai never makes one here. One that is already there stays; remove
  it with `seeyourai agent remove <name>`.
- Removing it (`seeyourai agent remove <name>`) is remembered: it is not made again.
- `seeyourai maintainer on`: let seeyourai make it again, now.

`on` and `off` are yours: they are refused inside an agent's session.
