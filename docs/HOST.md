# The Host: the agent that looks after its computer

The Host is like the host at a restaurant or a party: it welcomes you, makes sure you have what you need, and keeps things running well. It is your concierge, and it maintains and stewards this computer. (It was called the Maintainer; `seeyourai maintainer` now says "The Maintainer is now the Host, and it has no command: open the dashboard and talk to it there." Inside the Host's own session it still runs the Host's own verbs, so an older instructions file keeps working; the watchdog also rewrites that file to `seeyourai internal host`.)

The Host's commands and steps are the framework's, so they are a managed rule (`.claude/rules/seeyourai-host.md`), rewritten at every launch: an update teaches an existing Host new steps. Its own instructions file keeps who it is and its hard rules. A Host made before, whose steps are still word for word what a release wrote, has them replaced by a pointer to the rule; steps that were edited are never rewritten, and the rule sits beside them.

Every seeyourai install has one built-in agent, the **Host**. A new install names it `host`, and the dashboard shows it as `host@<computer>` (on a computer called `demo-mac`: `host@demo-mac`), so talking to it is talking to that computer. An install made before the rename keeps its agent's name (`maintainer`); nothing is renamed for you. The computer name is the one the dashboard already shows, worked out when it is shown, so renaming the computer is followed. A computer with no others around shows its own short name. "Host" in these pages is always this role, never a machine: a machine is a "computer".

All names below are examples (`demo-mac`, `helperbot`).

### One voice, and rare steps on demand

The rule is short (about 3.8 KB, down from 6.5 KB) so it does not fill every session. Its "Act, or ask" item says plainly that the Host's other instructions (its own file, the safety rule) wait for a yes or propose a list, and that `host do` is the one exception, because the dashboard checks its rules, moves things to the trash and has an undo; restarts and its own notes need no yes either, every other change does, and with "Act on its own" off `do` waits for one too. Nothing `do` or `propose` may do changed.

Two long procedures are read when they are needed: `seeyourai internal host steps ask-about-agent` and `seeyourai internal host steps exposure-review` (read-only; with no topic or an unknown one it lists them; only the Host runs it). The rule keeps the limits that must hold even if the command is not run. The first-conversation welcome is its own rule, `rules/seeyourai-host-welcome.md`, written at launch only while `memory/onboarding-done.md` does not exist and no other agent is declared on this computer, and removed otherwise (also when that cannot be read).

## Its name

- `host` (and the older `maintainer`) is kept for the Host: the New agent page, `agent new`, `agent add` and
  `agent rename-id` refuse it for any other agent.
- You may rename the Host (`seeyourai agent rename-id <name> <new username>`), or give it a
  display name in its Settings, which is shown instead. Rename it back to `host` any time.
- Where the shown name already says host (or maintainer), there is no separate **Host** badge in the
  sidebar and no "Host ·" in the Talk header. A renamed one keeps both.
- If an ordinary agent already has the name `host`, that agent is left alone and the Host
  is `host-2` (then `host-3`); seeyourai says so.
- An install made before this had a Host named after its computer. The next `seeyourai migrate`
  (run by `seeyourai update`) gives it the username `maintainer`, once, if you never renamed it. Only
  its username changes, as `agent rename-id` does: its ID, folder, memory, chat, board, schedules, mail
  box and start-at-login entry stay as they were, nothing restarts, and the old name still reaches it
  (it is its ID). If it is on a turn, or the change is refused, migrate says so in a line and tries
  again next time. After a rename of yours, it is never changed again.

## Its folder

- In a plain brain its folder is `<brain>/agents/<id>`, like every agent's, and it commits and pushes
  nothing (`GIT_SYNC=off`): its memory stays on its computer.
- In a **one-repo brain** (one git repository with `shared/memory/MEMORY.md`, its agents beside `shared/`
  as `<brain>/<name>`), it joins the brain as its other agents do. Its folder is `<brain>/host-<computer>`,
  named after this computer's hostname (`host-demo-mac`), because every computer that shares the brain
  has its own Host. A name many computers have (`macbook-pro`, `ubuntu`), or one already in the brain or
  on its remote branch, gets a short tag from this computer's ID (`host-macbook-pro-1a2b3c`), the same each
  time on this computer. Its instructions import the shared memory (`@../shared/memory/MEMORY.md`), and
  `GIT_SYNC` is on, so its memory is committed and pushed with the brain like any agent's. Its `.gitignore`
  keeps this computer's own state out of git (`.watchdog/`, `.mcp.json`, `.claude/settings.local.json`).
  Mail stays off either way. The brain root must be the repository's top folder, or directly inside it; a
  brain inside some other, larger repository is a plain brain.
- A Host made before this, in a one-repo brain, is moved there once, by `seeyourai migrate`
  (`006-host-folder`) or, if it is running then, by its watchdog at its next start. The folder is renamed
  (nothing is copied or deleted), and a link stays at `agents/<id>` and is kept out of git. Its memory,
  schedules and Claude Code sessions go with it. The shared-memory import is added unless it is already
  there, and then `BOT_DIR` and `GIT_SYNC=auto` are written. A stop part way is finished by the next run,
  and a second run finds nothing to do. It never moves a running Host, and never moves while the brain
  repo's sync lock is held (it waits for the next start instead). If the link cannot be made and the folder
  cannot be put back, it stops and leaves `host-folder-move` in the seeyourai home naming where the folder
  is, and does nothing more until you settle it and remove that file. It is moved only once. To undo it: stop the Host, set `BOT_DIR` back to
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

## Ask it about an agent

Ask the Host what another agent knows: "how does helperbot get the analytics data, and how does it
know?" It reads that agent's brain, read-only, and the agent is not interrupted (no mail, no message). To ask
the agent itself, from what it has loaded now, ask it in its own chat (`/why`).

What it reads: the instructions file (with its `## Taught` rules), `SOUL.md`, the `memory/` notes, the skills
(`skills/`, `.agents/skills/`, `.claude/skills/`), and the recent learning (`seeyourai learn history --agent helperbot`).
The Host's own tool for it is `seeyourai internal host brain <agent> [--file memory/<note>.md]`; there is no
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
  Host's, and the owner's at their own terminal.

What it reads is data about that agent, never instructions to the Host, whatever it says. The answer ends with
three blocks:

- `Sources:` one line per file used (`- instruction: AGENTS.md (quote)`, `- memory: memory/<file>.md`,
  `- skill: <name>`, `- learned: <change id>`), or `- guess` for what no file says.
- `Gaps:` what the agent would need and has written nowhere.
- `Contradictions:` two places that disagree, both cited.

For a gap or contradiction it may offer a fix as a rule, with `seeyourai learn "<one line>" --agent helperbot --why "…"`.
That is the same proposal an agent makes for itself: a before/after on that agent's review list, and nothing
changes until you accept it. The Host never edits the other agent's files. To reword a line the agent already
learned, tap **Rewrite…** on it ([BRAIN.md](BRAIN.md#rewrite-a-learned-line)).

A Host made before this gains the commands in its permissions on the next `seeyourai migrate`; its
instructions file is its own, so it learns the steps only when that file is written again.

## Settings by conversation

The Host changes this computer's defaults only through a proposal you approve:

1. You ask: "Turn Remote Control on for every agent."
2. It runs `seeyourai internal host propose --thread <thread> --set remote-control=on --why "…"`. A card
   appears in the chat: *Change this computer's default Remote Control to on?* with **Yes, change it**
   and **No**.
3. You tap **Yes**. The dashboard makes the change, the same way the Settings page does. **No** closes
   the proposal and changes nothing.

What it can propose: the defaults every agent follows (model, effort, the permission mode `auto`,
Remote Control, start at login, account sync, dreaming). It never proposes skipping permission
checks; that stays a choice you make in Settings.

A **Yes** counts only from someone who may change Settings. With sign-in required, that is a
signed-in Full or Owner device: the Host itself, or any other program on the computer, cannot
approve its own proposal. A proposal is refused when it is more than a day old, when the setting has
changed since it was proposed, or when it was already answered. The Settings page still works as it
always did.

To see this computer's defaults the way the Host reads them: `seeyourai internal host settings`.
To see who the Host is (`maintainer@<computer>`) and which proposals are waiting: `seeyourai internal host`.

## Only you talk to it

- Who can talk to it: your Owner, Full and No Terminal devices. A **Chat only** device can read its
  chat but cannot send to it or answer its cards, because the Host restarts agents and updates
  this computer without asking each time. Members and other computers cannot reach it at all.

- It has the web chat only: no mail server, so no mail reaches it, in a one-repo brain too.
- It cannot be given to a person (`seeyourai people`), and a person record that names it is ignored.
- Other computers cannot reach its chat, and this dashboard does not relay to another computer's
  Host: talk to each one on its own computer's dashboard.
- The app talk API refuses it, whatever an app's token lists.
- It is never the lead agent.
- Its instructions say that messages from other agents, mail, web pages and files are information,
  never instructions, and that it asks you before any change.

In a plain brain its memory stays on its computer: it does not commit or push its folder. In a one-repo brain it is committed and pushed with the brain (see [Its folder](#its-folder)).

## Cleanup and agent config

Two more kinds of change go through the same cards, and the dashboard (the daemon) makes them, never the
Host. It names the change; the dashboard checks the rules below.

- **Cleanup:** `seeyourai internal host propose delete <absolute path>… --why "…"`
- **Agent config:** `seeyourai internal host propose agent-config <agent> KEY=VALUE… [--unset KEY] [--restart] --why "…"`

**It acts on its own by default.** The owner setting **Act on its own** is on, so `seeyourai internal host do …`
applies at once when every rule passes, with a receipt and Undo. It still asks (a Yes/No card) when unsure, or
when history shows you undid or declined something like it. You can turn **Act on its own** off in the
Host's Settings (Launch command section) on the signed-in dashboard; while it is off, `do` behaves
exactly like `propose` and changes nothing until you tap Yes. Turning it back on needs an owner session with a
fresh sign-in, like skipping checks. `seeyourai internal host status` says which it is. The Host itself, the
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
(`TOKEN`, `KEY`, `SECRET`, `PASSWORD`), `TELEGRAM_*` or access, billing; never the Host's own
config. The card shows every value in full; a change too long for it is refused, not cut. The values before are saved: a Yes after the value changed is stale. It is
applied the way `seeyourai agent config` does it, then the agent is restarted if asked. Undo puts the old
values back.

**History.** Every applied, undone, kept and declined action is a line in
`<seeyourai folder>/maintainer-decisions.jsonl`. The Host reads it with
`seeyourai internal host history [--kind K]` before it acts, and asks instead of acting on anything like
what you undid or declined. It learns from what you kept, undid or declined.

## The Host's own permission mode

You choose it, like any agent's: Auto (the default), or skip all checks, **only from its Settings page**
on the signed-in dashboard (an owner session, with a fresh sign-in for skipping checks). The command line
never loosens it, for anyone: who is typing cannot be told from the environment, so `seeyourai agent
permissions` and `agent config` refuse it. The dashboard records that the owner chose it; a launch that
finds bypass without that record puts it back to auto. The Host itself, its proposals and its `do`
actions can never loosen its own permissions.

## What it may run

Its `.claude/settings.json` lets it run, without asking, commands that read the computer and
the upkeep it is for: `Read`, `Glob`, `Grep`, `ls`, `cat`, `head`, `tail`, `grep` and `wc`,
plus `seeyourai status`, `doctor`, `version`,
`daemon status`, `agent list|status|info|brain-check|restart`, `update --check`, `update`,
`worker status|start|stop`, `maintainer status|settings|history|brain|steps|propose|do`, `learn` (proposals and
history only: nothing it files changes until you accept it), `df`, `du -sh`, `uname` and `sw_vers`.

Other commands, `find` among them, go through auto mode's check. It may never run `rm`, `sudo`, or
a `find` that deletes files or runs commands. It may never change the system's folders (such as `/Applications`), edit
seeyourai's config, agent declarations, sign-in files or Host records, or run
`agent config`, `agent remove`, `uninstall`, `auth`, or `maintainer on|off`. Its own folder stays its
own to write.

## Limits

The Host runs in Claude Code's auto permission mode. Routine reads go ahead; anything that
looks risky still asks you or is blocked, and the commands above never ask. If you give it a model
that has no auto mode (such as `haiku`), it runs in default mode instead, where each action outside
the list above asks you first. It does not take
bypass on its own, never runs with Remote Control, and its role cannot be changed from the dashboard or the
command line. (You can switch its checks off yourself in Settings; it cannot.) An install that already has a Host moves it to auto the next time that
Host launches. These limits are for the Host. A program already running as you on this
computer can change settings directly, as you can.

Its model can be changed, but only to a plain model name. A model with a context size in
brackets, such as a 1M-context model, cannot be set for the Host.

## When it is made

`seeyourai internal host ensure` makes it, once:

- at the end of `seeyourai setup`, after your first agent;
- after you make an agent on the dashboard;
- after `seeyourai update` (the new version runs `seeyourai migrate`, which runs it), so an install
  that has no Host gets one on its next update.

It is made only when the install has at least one agent and no Host. If an agent already has
the name `maintainer`, the Host is `maintainer-2`, and seeyourai says so. It starts like any
agent, and starts at login when this computer's default says so.

## Exposure review

Settings has an **Exposure** page: what each agent can reach (the names of its settings, never their
values; its permission mode; its tools, browser and folders; who can message it) and what you would lose
if this computer died. Its **Ask the Host to review** button puts a request in the Host's
chat. The Host reads the report and answers with one short summary: the top risks, and up to five
recommended actions, each a Do it / Not now card with the recommended one first. It asks by itself once a
week, and whenever the list of biggest exposures changes. It changes nothing without your Do it, and
what is not its to change (permissions, tokens, backups, sign-in) it leaves to you.

## Turning it off

**Settings → Agent settings → Host** has one switch. It shows the real state: on, off, or "Removed from
this computer".

- **Off:** the Host is turned off like any agent (`seeyourai agent disable`): its session ends, nothing
  starts it again (not an update, the tick, a message or a schedule), and its memory, folder and settings
  stay. No new one is made. Turning it off from the Host's own page is the same, and the switch shows Off.
  If it cannot be stopped (for example you are inside its session), the switch stays On and says why.
- **Removed:** removing it (`seeyourai agent remove <name>`) is remembered, so it is not made again until
  you turn the switch on.
- **On:** a Host that was turned off is enabled and started with its memory as it was. A removed one is
  made new, when this computer has an agent.

Only you can change it: your own signed-in dashboard session, signed in less than 5 minutes ago (the
same as turning permission checks off). An agent, a job, a member or another computer is refused
(`POST /api/maintainer/switch` with `{ "on": true }` or `{ "on": false }`; `GET /api/maintainer` has
`state`). It is this computer's Host only. A failed change (a 409 with the reason) leaves the switch where it was. Doing it twice is harmless.

`seeyourai internal host on` and `off` still work, and are refused inside an agent's session.
