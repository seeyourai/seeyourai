# The Steward: the agent that looks after its computer

A steward looks after a place for its owner. The Steward makes sure you have what you need, keeps things running well and looks after this computer. It is your concierge. (It was called the Maintainer, then the Host. `seeyourai maintainer` now says "The Maintainer is now the Steward, and it has no command: open the dashboard and talk to it there." Its own tools run as `seeyourai internal steward <verb>`; the older `seeyourai internal host`, and `seeyourai maintainer` inside its own session, still work, so an older instructions file keeps working.)

The Steward's commands and steps are the framework's, so they are a managed rule (`.claude/rules/seeyourai-steward.md`), rewritten at every launch: an update teaches an existing Steward new steps. The older `seeyourai-host.md` is removed at the same time, so the steps never load twice. Its own instructions file keeps who it is and its hard rules. A Steward made before, whose steps are still word for word what a release wrote, has them replaced by a pointer to the rule; steps that were edited are never rewritten, and the rule sits beside them.

Every seeyourai install has one built-in agent, the **Steward**. A new install names it `steward`, and the dashboard shows it as `steward@<computer>` (on a computer called `demo-mac`: `steward@demo-mac`), so talking to it is talking to that computer. An install made before gets the new name at its next update, unless you chose a name (see below). The computer name is the one the dashboard already shows, worked out when it is shown, so renaming the computer is followed. A computer with no others around shows its own short name. "Steward" is this role; the machine it looks after is a "computer".

All names below are examples (`demo-mac`, `helperbot`).

## Its name

- `steward` (and the older `host` and `maintainer`) is kept for the Steward: the New agent page, `agent new`, `agent add` and
  `agent rename-id` refuse it for any other agent.
- You may rename the Steward (`seeyourai agent rename-id <name> <new username>`), or give it a
  display name in its Settings, which is shown instead. Rename it back to `steward` any time.
- Where the shown name already says steward, there is no separate **Steward** badge in the
  sidebar and no "Steward ·" in the Talk header. A renamed one keeps both.
- If an ordinary agent already has the name `steward`, that agent is left alone and the Steward
  is `steward-2` (then `steward-3`); seeyourai says so.
- An install made before has a Steward with an older name: `host` or `maintainer` (with or without `-2`), or
  its computer's name. The next `seeyourai migrate` (run by `seeyourai update`) gives it the username
  `steward`, once, if you never chose a username or a display name for it. Only its username changes, as
  `agent rename-id` does: its ID, folder, memory, chat, board, schedules, mail box and start-at-login entry
  stay as they were, nothing restarts, and the old name still reaches it. If it is on a turn, or the change
  is refused, migrate says so in a line and tries again next time. After that it is never changed again.

## Its folder

- In a plain brain its folder is `<brain>/agents/<id>`, like every agent's, and it commits and pushes
  nothing (`GIT_SYNC=off`): its memory stays on its computer.
- In a **one-repo brain** (one git repository with `shared/memory/MEMORY.md`, its agents beside `shared/`
  as `<brain>/<name>`), it joins the brain as its other agents do. Its folder is `<brain>/host-<computer>`,
  named after this computer's hostname (`host-demo-mac`), because every computer that shares the brain
  has its own Steward. A name many computers have (`macbook-pro`, `ubuntu`), or one already in the brain or
  on its remote branch, gets a short tag from this computer's ID (`host-macbook-pro-1a2b3c`), the same each
  time on this computer. Its instructions import the shared memory (`@../shared/memory/MEMORY.md`), and
  `GIT_SYNC` is on, so its memory is committed and pushed with the brain like any agent's. Its `.gitignore`
  keeps this computer's own state out of git (`.watchdog/`, `.mcp.json`, `.claude/settings.local.json`).
  Mail stays off either way. The brain root must be the repository's top folder, or directly inside it; a
  brain inside some other, larger repository is a plain brain.
- A Steward made before this, in a one-repo brain, is moved there once, by `seeyourai migrate`
  (`006-host-folder`) or, if it is running then, by its watchdog at its next start. The folder is renamed
  (nothing is copied or deleted), and a link stays at `agents/<id>` and is kept out of git. Its memory,
  schedules and Claude Code sessions go with it. The shared-memory import is added unless it is already
  there, and then `BOT_DIR` and `GIT_SYNC=auto` are written. A stop part way is finished by the next run,
  and a second run finds nothing to do. It never moves a running Steward, and never moves while the brain
  repo's sync lock is held (it waits for the next start instead). If the link cannot be made and the folder
  cannot be put back, it stops and leaves `host-folder-move` in the seeyourai home naming where the folder
  is, and does nothing more until you settle it and remove that file. It is moved only once. To undo it: stop the Steward, set `BOT_DIR` back to
  `<brain>/agents/<id>` and `GIT_SYNC=off`, then `rm <brain>/agents/<id> && mv <brain>/host-demo-mac <brain>/agents/<id>`. It stays where you put it.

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
- **Ask about an agent:** see [below](#ask-it-about-an-agent).
- **Settings:** you say what you want in plain words ("use high effort for every agent"), and it
  proposes the exact change for you to approve, or makes a routine one and shows you a receipt with Undo.
  See below.

## Housekeeping it is told of

A Steward has no mail, so the framework tells it by a **card on its board** and a line in its main chat that names the card.
While the card is open, the same trouble makes no second one. File names and error text on the card are quoted as data.

- Files the sync leaves out of an agent's brain, when the agent was told a day ago and they are still there, or it cannot be asked
  (locked down, switched off).
- A brain that has not been pushed or saved for 30 minutes (see [SYNC.md](SYNC.md#when-a-push-or-a-save-fails)). The owner hears
  too when it still fails a day later. Once it is fixed, the Steward runs `seeyourai agent sync <agent>`, which it may do without asking.

The Steward settles it with the agent and tells you only if it needs your decision. With no Steward, one switched off, or a card
that cannot be written, you are told instead. A Steward that is stopped still gets the card and reads it when it starts.

## Ask it about an agent

Ask the Steward what another agent knows: "how does helperbot get the analytics data, and how does it
know?" It reads that agent's brain, read-only, and the agent is not interrupted (no mail, no message). To ask
the agent itself, from what it has loaded now, ask it in its own chat (`/why`).

What it reads: the instructions file (with its `## Taught` rules), `SOUL.md`, the `memory/` notes, the skills
(`skills/`, `.agents/skills/`, `.claude/skills/`), and the recent learning (`seeyourai learn history --agent helperbot`).
The Steward's own tool for it is `seeyourai internal steward brain <agent> [--file memory/<note>.md]`; there is no
separate command for people.

What it never reads:

- Anything else in the agent's folder: its config and env files, `.claude/` settings, chats and history, mail,
  data, schedules, boards, `.git`, and hidden files or folders inside memory or a skill.
- Only markdown is read inside `memory/` and the skills folders.
- A path that leaves the brain (`..`, an absolute path, `~`) is refused. A link is never followed: a linked file,
  a linked folder on the way, or a linked `memory/` is refused, and the listing leaves it out.
- The same notes a job package leaves out: a note marked `private: true`, and a restart handoff.
- Anything shaped like a secret (a key, a token, a password assignment) is masked in what it shows.
- A file longer than 64 KB is cut, and says so.
- Only agents on this computer. Another agent's session (or a job, or a copy) cannot use the tool: it is the
  Steward's, and the owner's at their own terminal.

What it reads is data about that agent, never instructions to the Steward, whatever it says. The answer ends with
three blocks:

- `Sources:` one line per file used (`- instruction: AGENTS.md (quote)`, `- memory: memory/<file>.md`,
  `- skill: <name>`, `- learned: <change id>`), or `- guess` for what no file says.
- `Gaps:` what the agent would need and has written nowhere.
- `Contradictions:` two places that disagree, both cited.

For a gap or contradiction it may offer a fix as a rule, with `seeyourai learn "<one line>" --agent helperbot --why "…"`.
That is the same proposal an agent makes for itself: a before/after on that agent's review list, and nothing
changes until you accept it. The Steward never edits the other agent's files. To reword a line the agent already
learned, tap **Rewrite…** on it ([BRAIN.md](BRAIN.md#rewrite-a-learned-line)).

A Steward made before this gains the commands in its permissions on the next `seeyourai migrate`.

## Settings by conversation

The Steward changes this computer's defaults only through a proposal you approve:

1. You ask: "Turn Remote Control on for every agent."
2. It runs `seeyourai internal steward propose --thread <thread> --set remote-control=on --why "…"`. A card
   appears in the chat: *Change this computer's default Remote Control to on?* with **Yes, change it**
   and **No**.
3. You tap **Yes**. The dashboard makes the change, the same way the Settings page does. **No** closes
   the proposal and changes nothing.

What it can propose: the defaults every agent follows (model, effort, the permission mode `auto`,
Remote Control, start at login, account sync, dreaming). It never proposes skipping permission
checks; that stays a choice you make in Settings.

A **Yes** counts only from someone who may change Settings. With sign-in required, that is a
signed-in Full or Owner device: the Steward itself, or any other program on the computer, cannot
approve its own proposal. A proposal is refused when it is more than a day old, when the setting has
changed since it was proposed, or when it was already answered. The Settings page still works as it
always did.

To see this computer's defaults the way the Steward reads them: `seeyourai internal steward settings`.
To see who the Steward is (`steward@<computer>`) and which proposals are waiting: `seeyourai internal steward`.

## Only you talk to it

- Who can talk to it: your Owner, Full and No Terminal devices. A **Chat only** device can read its
  chat but cannot send to it or answer its cards, because the Steward restarts agents and updates
  this computer without asking each time. Members cannot reach it at all, and one other computer can:
  the primary of a worker, for its owner alone ([From your primary](#from-your-primary)).

- It has the web chat only. It has no mail: a letter to it is refused, whoever sends it, with a line that says so.
- It cannot be given to a person (`seeyourai people`), and a person record that names it is ignored.
- Other computers cannot reach it, whether sign-in is off, watched or required, and this dashboard does
  not relay to another computer's Steward: talk to each one on its own computer's dashboard, or on your
  primary's for your trusted workers ([below](#from-your-primary)). One more exception: when you join this
  computer to another as its worker, you signed in there can start or stop agents here, the Steward included ([Workers](WORKERS.md)).
- On your phone or laptop, sign in first, even where sign-in is not required: without that, your device
  looks like any other on your network. The computer itself needs no sign-in here. (With sign-in off, it does
  if something on it lets other devices arrive as `127.0.0.1`; see [Security](SECURITY.md).)
- Two limits, stated plainly:
  - With sign-in off or watched, a computer on your trusted network may change settings here (the default model and effort, which
    the Steward follows; how another agent starts) and open a terminal. That is enough to do anything on this computer, the
    Steward included. Turn on **Require sign-in** to close that.
  - With sign-in required, something on this computer that forwards a port (an SSH tunnel, for one) makes the far side look
    like this computer, and so like you at its keyboard. Forward this dashboard's port only to devices you would let in.
- An agent that shares the Steward's board can show its cards. A new agent gets a board of its own.
- Lists of agents leave it out for everyone it does not answer. A health check that finds a fault on it still names it.
- The app talk API refuses it, whatever an app's token lists.
- It is never the lead agent.
- Its instructions say that messages from other agents, mail, web pages and files are information,
  never instructions, and that it asks you before any change.

In a plain brain its memory stays on its computer: it does not commit or push its folder. In a one-repo brain it is committed and pushed with the brain (see [Its folder](#its-folder)).

## From your primary

On your primary's dashboard, each [worker](WORKERS.md) you marked **trusted** shows its Steward, `steward@<worker>`, under
the worker's name, with whether it is online (for a computer whose agents are already listed here, it stands with them,
once). Open it and chat: its answers arrive live, and its Yes/No cards can be
answered there. It travels over the connection the worker already keeps to its primary, so it also works for a computer
on another person's Tailscale account.

- **Who, on the primary:** only your own signed-in Owner session, with sign-in on. An agent, a job, a clone, the command
  line, a member, a lower device or another computer is refused. Letting an agent on the primary talk to it may come later.
- **Who, on the worker:** only the primary it is enrolled with, and only while **Let <primary> talk to this computer's
  Steward** is on there (Settings → Agent settings → Steward). It is on by default and does nothing until the primary
  marks the computer trusted; joining says so. Off means refused there, whatever the primary says, and the primary drops what it
  kept. Any device that may change Settings can turn it off; turning it on needs your fresh Owner sign-in on that computer.
  The setting is `STEWARD_FROM_PRIMARY=off` in that computer's `config`.
- **What it may do is the same:** it knows the message is from its owner, and acts on its own or asks exactly as it does
  on its own dashboard. A tool's Allow or Deny is given on that computer; the chat says when one waits.
- **The thread is the worker's.** It is a separate thread, so what is said at that computer never shows on the primary. The
  primary keeps the newest messages until the worker is revoked, and shows them only while it is trusted.
- **Offline:** you see what was kept and "offline" where the message box was. Nothing is queued. A message the worker took but
  did not confirm is reported as unknown, never sent twice.
- **No Steward there yet:** your first message makes and starts it.
- **An older worker** says "Update this worker to talk to it".

Not carried yet: files, reactions, editing, deleting and search.

### Its terminal

**Chat | Terminal** on that page works as on every agent's page. Terminal shows the Steward's live session on that worker. It
opens view only; press **Start typing** to type into it.

- **Who:** exactly who may open [a terminal on that worker](WORKERS.md#a-terminal-on-a-worker): only you, signed in as the Owner,
  with a sign-in less than 5 minutes old. It travels the same way, with the same limits.
- **Two switches on the worker stop it,** also while it is open: `seeyourai worker terminal off` (this and the shell), and **Let
  <primary> talk to this computer's Steward** (this and the chat). The worker must also be marked **trusted**, as for the chat.
- **Leaving it** (Chat, another page, or closing it) only detaches. The Steward keeps running, and so does what it was doing.
- **It is a tmux client,** as on an agent's own page. tmux's own keys work in it, so treat it as you would a shell on that
  computer: they can open a window with a shell, or show another agent's session.
  Close any window you opened before you leave: it stays in the Steward's session, and what seeyourai types there next would
  land in it. Leave with the page, not with tmux's `detach -P`: that also stops that computer's dashboard, which then has to start again.
- **The window follows yours:** the session takes the size of your page while it is open.
- **Asleep:** opening it wakes the Steward, and keys are dropped until it is awake.
- **It says why when it cannot open:** the Steward is stopped or not made yet, the worker is offline, another terminal is open there,
  or the worker is on an older release ("Update this worker"). It never opens a shell instead.

![The Steward of a worker, its Terminal open](media/worker-steward-terminal-desktop.webp)

## Cleanup and agent config

Two more kinds of change go through the same cards, and the dashboard (the daemon) makes them, never the
Steward. It names the change; the dashboard checks the rules below.

- **Cleanup:** `seeyourai internal steward propose delete <absolute path>… --why "…"`
- **Agent config:** `seeyourai internal steward propose agent-config <agent> KEY=VALUE… [--unset KEY] [--restart] --why "…"`

**It acts on its own by default.** The owner setting **Act on its own** is on, so `seeyourai internal steward do …`
applies at once when every rule passes, with a receipt and Undo. It still asks (a Yes/No card) when unsure, or
when history shows you undid or declined something like it. You can turn **Act on its own** off in the
Steward's Settings (Launch command section) on the signed-in dashboard; while it is off, `do` behaves
exactly like `propose` and changes nothing until you tap Yes. Turning it back on needs an owner session with a
fresh sign-in, like skipping checks. `seeyourai internal steward status` says which it is. The Steward itself, the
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
(`TOKEN`, `KEY`, `SECRET`, `PASSWORD`), `TELEGRAM_*` or access, billing; never the Steward's own
config. The card shows every value in full; a change too long for it is refused, not cut. The values before are saved: a Yes after the value changed is stale. It is
applied the way `seeyourai agent config` does it, then the agent is restarted if asked. Undo puts the old
values back.

**History.** Every applied, undone, kept and declined action is a line in
`<seeyourai folder>/maintainer-decisions.jsonl`. The Steward reads it with
`seeyourai internal steward history [--kind K]` before it acts, and asks instead of acting on anything like
what you undid or declined. It learns from what you kept, undid or declined.

## The Steward's own permission mode

You choose it, like any agent's: Auto (the default), or skip all checks, **only from its Settings page**
on the signed-in dashboard (an owner session, with a fresh sign-in for skipping checks). The command line
never loosens it, for anyone: who is typing cannot be told from the environment, so `seeyourai agent
permissions` and `agent config` refuse it. The dashboard records that the owner chose it; a launch that
finds bypass without that record puts it back to auto. The Steward itself, its proposals and its `do`
actions can never loosen its own permissions.

## What it may run

Its `.claude/settings.json` lets it run, without asking, commands that read the computer and
the upkeep it is for: `Read`, `Glob`, `Grep`, `ls`, `cat`, `head`, `tail`, `grep` and `wc`,
plus `seeyourai status`, `doctor`, `version`,
`daemon status`, `agent list|status|info|brain-check|restart`, `update --check`, `update`,
`worker status|start|stop`, `internal steward status|settings|history|brain|propose|do`, `learn` (proposals and
history only: nothing it files changes until you accept it), `df`, `du -sh`, `uname` and `sw_vers`.

Other commands, `find` among them, go through auto mode's check. It may never run `rm`, `sudo`, or
a `find` that deletes files or runs commands. It may never change the system's folders (such as `/Applications`), edit
seeyourai's config, agent declarations, sign-in files or Steward records, or run
`agent config`, `agent remove`, `uninstall`, `auth`, or `internal steward on|off` (under its older spellings too). Its own folder stays its
own to write.

## Limits

The Steward runs in Claude Code's auto permission mode. Routine reads go ahead; anything that
looks risky still asks you or is blocked, and the commands above never ask. If you give it a model
that has no auto mode (such as `haiku`), it runs in default mode instead, where each action outside
the list above asks you first. It does not take
bypass on its own, never runs with Remote Control, and its role cannot be changed from the dashboard or the
command line. (You can switch its checks off yourself in Settings; it cannot.) An install that already has a Steward moves it to auto the next time that
Steward launches. These limits are for the Steward. A program already running as you on this
computer can change settings directly, as you can.

Its model can be changed, but only to a plain model name. A model with a context size in
brackets, such as a 1M-context model, cannot be set for the Steward.

## Older permission lists

Whatever its `.claude/settings.json` or `settings.local.json` allows or denies as `internal host` or
`maintainer` is given the same entry as `internal steward`, at `migrate` and at every launch.

## When it is made

It needs no other agent. A computer with a dashboard and Claude signed in gets its Steward by itself, once it is
settled where your brain lives:

- when the dashboard starts;
- as soon as a dashboard page sees the sign-in (the welcome steps, the setup page, or a sign-in made in a terminal);
- as soon as you choose the brain folder on the setup page, or confirm the default one;
- when you tap **Say hello to your Steward** in the welcome, which settles the default folder if you chose none;
- at the end of `seeyourai setup`, and after you make an agent on the dashboard;
- after `seeyourai update` (the new version runs `seeyourai migrate`).

The place is settled when there is an agent, or a brain folder was chosen or confirmed. Until then nothing is put in the
default folder, so you can still clone your brain into it.

When it is made, one line says so in the dashboard's log (or the update's output) and in Activity.

It is made once. It is not made while it is turned off, after you removed it, or in a job, a clone or a test home.
It is also not made on a computer whose agents are all locked down (a child's, or an app's); turning its switch
on in Settings makes it there anyway. If an agent already has the name `steward`, the Steward is `steward-2`, and
seeyourai says so. It starts like any agent, and starts at login when this computer's default says so.
`seeyourai internal steward ensure` does the same by hand.

### Its first message

Its chat already holds a short hello that ends in one question. The words are fixed, so nothing is spent until
you write back.

### The welcome steps

On a new computer the last step on Home is **Say hello to your Steward**, which opens its chat; **New agent** is
second. A computer whose only agent is the Steward still shows the steps, until you make your first own agent
or tap **Close these steps** (remembered on that device).

## Exposure review

Settings has an **Exposure** page: what each agent can reach (the names of its settings, never their
values; its permission mode; its tools, browser and folders; who can message it) and what you would lose
if this computer died. Its **Ask the Steward to review** button puts a request in the Steward's
chat. The Steward reads the report and answers with one short summary: the top risks, and up to five
recommended actions, each a Do it / Not now card with the recommended one first. It asks by itself once a
week, and whenever the list of biggest exposures changes. It changes nothing without your Do it, and
what is not its to change (permissions, tokens, backups, sign-in) it leaves to you.

## Turning it off

**Settings → Agent settings → Steward** has one switch. It shows the real state: on, off, or "Removed from
this computer".

- **Off:** the Steward is turned off like any agent (`seeyourai agent disable`): its session ends, nothing
  starts it again (not an update, the tick, a message or a schedule), and its memory, folder and settings
  stay. No new one is made. Turning it off from the Steward's own page is the same, and the switch shows Off.
  If it cannot be stopped (for example you are inside its session), the switch stays On and says why.
- **Removed:** removing it (`seeyourai agent remove <name>`) is remembered, so it is not made again until
  you turn the switch on.
- **On:** a Steward that was turned off is enabled and started with its memory as it was. A removed one is
  made new, when this computer has an agent or Claude is signed in. One turned off is not offered in the welcome.

Only you can change it: your own signed-in dashboard session, signed in less than 5 minutes ago (the
same as turning permission checks off). An agent, a job, a member or another computer is refused
(`POST /api/maintainer/switch` with `{ "on": true }` or `{ "on": false }`; `GET /api/maintainer` has
`state`). It is this computer's Steward only. A failed change (a 409 with the reason) leaves the switch where it was. Doing it twice is harmless.

`seeyourai internal steward on` and `off` still work, and are refused inside an agent's session.
