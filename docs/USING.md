# Using seeyourai

seeyourai (these docs also call it "the harness") is a command you install once; each
agent is its own folder that it runs. Installing and a first agent are in the [README](https://github.com/seeyourai/seeyourai/blob/main/README.md). This
page is the reference for the rest.

Everything machine-local lives under `~/.seeyourai/` (`SEEYOURAI_HOME` moves it):
```
~/.seeyourai/
  bin/seeyourai          the command (the binary, or a link into the checkout you installed from)
  bin/<agent>              join shortcuts made by `add`
  bots/<name>.env        agent declarations (non-git config)
  config                 machine-wide settings, e.g. TELEGRAM_ADMIN_CHAT_ID; `BRAIN_ROOT=~/agents` moves your brain folder (env `SEEYOURAI_BRAIN_ROOT` overrides): a new agent's folder is `<brain>/agents/<its ID>`. The Computers page has a Brain folder card: where it is, whether it exists and is a git repo, what is in it, and a Change button (it moves nothing)
  checkouts/<name>/      cloned agent brains (when BOT_DIR isn't set)
  channels/ mail/ auth/  chat threads and channel state, mailboxes, dashboard login
```

## Create an agent

**New agent** in the dashboard, or:

```bash
seeyourai agent new mybot                                          # at a terminal: asks the rest
seeyourai agent new mybot --purpose 'Keeps the notes tidy.' --yes  # ~/bots/mybot
seeyourai agent new mybot --dir ~/notes --purpose-file - --yes < mission.txt
seeyourai agent new mybot --harness codex --purpose 'Reviews pull requests.' --yes   # or antigravity, grok
seeyourai agent new mybot --repo git@github.com:you/mybot-brain.git --git-sync on --yes
```
`--template NAME` picks a starting point: `assistant` (the default, a general helper),
`project` (owns one project, with a repository to work in and the "what's up?" habit) or
`researcher` (reads and reports, changes no code). A template adds a section to the new
`AGENTS.md` and a few starter notes in `memory/`; it does not change the model or what the
agent may do. `seeyourai agent new --template list` lists them; an unknown name is refused with the list.

A new agent gets a board of its own, named after it with its own card prefix, so its cards are never mixed with another agent's; there is nothing to set up. The dashboard's New agent page can put it on the shared board instead. Agents made earlier keep the board they have (their own, or the shared one if they never had one); nothing is moved.

It writes the declaration and the channels for Agent Mail and Talk, starts the agent in
the background, and waits until it can be reached. Exit 0 = it can, 1 = nothing was made,
2 = made, but not up (it says why). A folder that another agent uses, or that is inside the
harness checkout, is refused; an `AGENTS.md` or `CLAUDE.md` that is there is kept,
and a new agent gets `AGENTS.md`.

In an existing folder or a cloned repository nothing is committed unless you say so
(`--git-sync on`, or the box in the form): then everything in the folder is committed and
pushed every minute. In a new folder that happens once it is in a git repository, as for
every agent; `--git-sync off` prevents it. Both are `GIT_SYNC` in the agent's config.

Then, on its dashboard page or here:
```bash
seeyourai agent start mybot          # in the background; waits like new, exit 2 = not up
seeyourai agent stop mybot           # its services are unloaded, its watchdog ends; exit 2 = it came back
seeyourai agent remove mybot --stop  # and forget it; its folder stays
seeyourai doctor                   # what this machine lacks, with the fix; --json
```
An agent's name is its ID for good. `remove` writes it to `retired-agents.json` in the seeyourai
home, and `agent new`, `agent add`, the dashboard and provisioning refuse that name afterwards
(and any name whose folder is still in `checkouts/`), so a new agent never inherits the old
agent's mail, cards, history or settings. Pick another name. To take the old one on purpose,
at the command line only: `seeyourai agent new mybot --reuse-retired-id`. If the file is
damaged, making agents stops with a message until it is fixed.

`stop` leaves a service's file in place, so it is back after a reboot, `start` or `restart`; and
`restart --all` starts stopped agents too. `remove`, with or without `--stop`, unloads what
launches the agent. A service is found by what it runs (`seeyourai launch mybot`, for this
`SEEYOURAI_HOME`); when that is not clear, nothing is done, and a session another home
started is left alone. One thing is done to an agent at a
time, from the dashboard or a terminal. Agents made for an app's users can't be stopped or
removed here, only with `seeyourai provision remove`.

`remove` renames the agent's service file to `<file>.removed` (one that `new` wrote is
deleted); to use it again after `add`, put it back and load it. `stop` watches for 12
seconds and exits 2 if the agent is running again by then.

To only declare an agent:

```bash
seeyourai agent add mybot --repo git@github.com:you/mybot-brain.git
```
This scaffolds `~/.seeyourai/bots/mybot.env` and a `mybot` shortcut on PATH
(`--no-alias` skips it). Edit the file to set the launch command, model, channel
config, etc. Then:
```bash
seeyourai agent run mybot        # clones the brain (if missing) + attaches/starts
```

To run it on a local model instead of your Claude login, add `--provider ollama`:
[OLLAMA.md](OLLAMA.md).

Cloning uses your own git credentials, and so do the automatic commits: set
`git config --global user.name` and `user.email` first. Without them git either refuses
(the commit is skipped) or invents them from your account and computer name.

A brain repo has: `AGENTS.md` (mission/voice/rules — the agent's identity, loaded
every session; an older agent's `CLAUDE.md` works the same), `memory/` (facts + personas),
`schedules/*.md`, `.agents/skills/`.
Start from [`examples/config/AGENTS.md.example`](https://github.com/seeyourai/seeyourai/blob/main/examples/config/AGENTS.md.example).

### About you: one profile for every agent

Your brain has one file about you, `about-you.md`, at its root. Every agent reads it when it
starts, so a new agent already knows who you are and does not ask the first-time questions
again; it asks only what the file is missing. Edit it any time under **About you** on the
Computers page (shown only to a full-access device), or as a plain file. Agents see a change
the next time they start. Facts about you go there; what is only about one agent stays in that
agent's own `memory/`.

When your brain has no `about-you.md` yet, a new agent's `AGENTS.md` has a "First conversation"
section: in its first chat it asks about five short questions, one at a time (who you are, your
work, your goals, what eats your week, what the agent should be for and be called). You can
skip any. It writes what it learns about you into `about-you.md`, tells you where, and then
deletes the section so it never asks again. A folder that already has its own instructions is
left as it is. To do it again, say "interview me again". The copy agents read is a managed
rule in each agent's `.claude/rules/` (Claude Code), and as a block between `seeyourai:rules` markers in `AGENTS.md` for Antigravity, Codex and Grok Build agents (a hand-written `AGENTS.md` keeps every word outside the markers, and gets only the path of the profile, never its contents, since that file is usually committed). Locked-down agents and local-model agents never get it, and a profile over 32 KB is not copied. To keep one agent from reading it, add `ABOUT_YOU=off` to that agent's `.env`.

### Non-git agents

A brain doesn't have to be a git repo. Use `--dir` (a folder that already exists)
instead of `--repo`: the agent runs from it and the harness skips git sync. If that
folder sits inside some other git repo, set `GIT_SYNC=off`, or the harness will
commit and push the agent's folder there.

A git folder with no `origin` is committed and not pushed; the log says so once.

## The declaration (`~/.seeyourai/bots/<name>.env`)

The **non-git config home** — keep tokens/IDs here, separate from the git brain.
Common fields (see [`examples/config/bot.env.example`](https://github.com/seeyourai/seeyourai/blob/main/examples/config/bot.env.example)):

| Field | Meaning |
|---|---|
| `BOT_REPO` | git URL to clone the brain from (omit for a non-git agent) |
| `BOT_DIR` | brain checkout path (default `~/.seeyourai/checkouts/<name>`) |
| `BOT_CMD` | launch command, on one line; `--model` and `--effort` go here (below) |
| `BOT_DISPLAY_NAME` | the name pages show for the agent (default = its ID, the name it was created with); [below](#renaming-a-agent) |
| `TMUX_SESSION` | session name (default = agent name) |
| `SEEYOURAI_DIR` | run a *specific* harness for this agent (a dev checkout) |
| `SEEYOURAI_VERSION` | pin the harness to a tag |
| `EXTRA_PATH` | extra directories for this agent's PATH |
| `NOTIFY_CMD` | a command run with each operator alert, instead of Telegram |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | see [TELEGRAM.md](TELEGRAM.md) |
| `PLAN_LIMIT_CONTEXT` | `session` (default) / `on` / `off`: tell the agent how much of the Claude plan is left |
| `GIT_SYNC` | `auto` (default) or `off` |
| `BOT_DELIVERY` | `auto` (default) / `channels` / `typed`: how messages reach the session ([below](#when-your-organization-turns-channels-off)) |
| `SEEYOURAI_AUTO_UPDATE` | `off` (default) / `notify` / `latest` |

### Reasoning effort per agent

`--effort low|medium|high|xhigh|max` in `BOT_CMD` sets how much thinking each
turn is allowed to spend. It is the other half of what an agent costs: the model
sets the price per token, effort sets how many thinking tokens are burned
reaching the same answer.

Left unset, an agent inherits whatever the interactive session default is — which
is invisible and unrecorded, so an agent whose every turn says "nothing to report"
can quietly run at the same effort as one debugging a live failure.

Set it per agent, not fleet-wide:

| effort | for |
|---|---|
| `low` | heartbeats, ticks, reconcile checks, mailbox drains |
| `medium` | ordinary work |
| `high`+ | judging work, debugging live failures |

```
BOT_CMD='claude --permission-mode auto --model sonnet --effort low'
```

Turning it down on an agent that judges or debugs degrades output slowly and
without any error to notice — that is the failure mode to avoid, not the spend.
Each agent's Settings tab shows the effort in force, and
`session-default` where none is set. A change takes effect at the agent's next
restart, since `BOT_CMD` is read when the watchdog relaunches the agent.

### Clear when idle

An agent made from now on clears its session after 30 minutes with nothing happening (`IDLE_CLEAR_MINUTES=30` in its `.env`). Agents made earlier keep their setting; with no such line they stay off.

Why: the prompt cache lasts about an hour. An agent left idle longer sends its whole history again, at full price, on its next message. Clearing while it is idle avoids that. Its files and memory stay; only the chat in its head goes.

When the session is big, it is compacted instead, which keeps a summary. The line is `IDLE_COMPACT_TOKENS` (default 100000): at or over it the agent gets `/compact`, under it `/clear`. If the size cannot be read it is cleared. Nothing is typed while the agent is working or waiting on a prompt, and a session that is already empty is left alone.

Change it on the agent's Settings page (Clear when idle), or in its `.env`: `IDLE_CLEAR_MINUTES=0` is off. `seeyourai idle-fit <agent>` suggests a number from that agent's own history (`--apply` writes it); Settings shows the same suggestion. The check runs every minute, so a change applies without a restart.

**Big windows.** Some conversations are worth a long window: set **Context window** on Settings (or `CONTEXT_WINDOW_TOKENS=500000` in the `.env`, 100000 to 1000000; unset = Claude Code's own default). It becomes `--autocompact <tokens>` when the agent launches, so it applies at the next restart, and only Claude Code agents use it. The catch is the cache: it lasts about an hour, and coming back to a cold one re-writes the whole conversation at 1.25 times the normal input price. At 500k tokens that one message costs as much as about 12 normal, warm ones. So with a window of 400k or more, clear or compact at 45 minutes idle, which lands before the cache goes cold. Settings suggests this with a "Use 45 min" button and never changes it for you.

![Clear when idle on a phone](media/idle-clear-phone.webp)

### Sleep when idle

Off by default. With `SLEEP_AFTER_MINUTES=30` in its `.env` (or Settings → Sleep when idle), an agent nobody uses for 30 minutes is stopped to free its memory; its page and the fleet list say **Sleeping**. A web chat message, mail, a schedule, opening its terminal, **Wake** on its page or `seeyourai agent wake <agent>` starts it again, and whatever came in while it slept is delivered then. You can also put an agent to sleep by hand, with `SLEEP_AFTER_MINUTES` off or on: **Put to sleep** in its row or page menu (owner only), or `seeyourai agent sleep <agent>`. An agent can also sleep itself when you ask it to ("go to sleep for a bit"): it replies, then runs `seeyourai agent sleep` and sleeps when its turn ends. Your lead agent can put another agent to sleep the same way (`seeyourai agent sleep <agent>`); other agents cannot. It is the same sleep, so a message wakes it; a **Stopped** agent stays off. Not available for an agent on Claude Code's Telegram plugin: it needs the session running. An agent with Remote Control can be put to sleep by hand (the menu says the Claude app can't reach it while asleep), but the idle timer skips it. An agent on the built-in Telegram channel can sleep: a Telegram message wakes it ([Telegram](TELEGRAM.md#sleeping-an-agent-with-telegram)). How it works: [design/sleeping-agents.md](design/sleeping-agents.md).

### Stop, sleep or disable

Three ways to take an agent off the air, and what brings it back:

| | What it does | What starts it again |
|---|---|---|
| **Stop** (`seeyourai agent stop`) | Ends its session and unloads its service. | `agent start`, the dashboard's Start, your next login (its service file stays), `seeyourai agent restart`. |
| **Sleep** (`seeyourai agent sleep`, or idle) | Ends its session but keeps it waiting. | A web chat message, mail, a schedule, opening its terminal, Telegram on the built-in channel, `agent wake`, Start. |
| **Disable** (`seeyourai agent disable`) | Stops it, then keeps it off. Its declaration, folder, history, board and channel settings all stay. | Only `seeyourai agent enable` (and `--start`, or Start afterwards). Nothing else: not the tick or a schedule, not its service or the watchdog, not a message or mail, not `agent start`, `restart` or a fleet restart or an update's restart. |

Use Disable to pause an agent, or to move it: disable it here, enable it there. It is one line in the agent's `.env`
(`AGENT_DISABLED=1`), so it belongs to this computer. Mail sent to it is kept, its folder is still synced, and no clone of it
can be started. On the dashboard, **Disable** is in the agent's row menu and Settings; a disabled agent is in the Stopped
section, with an **Enable** button on its page. Enabling does not start it: press Start, or use `agent enable <agent> --start`.

### Which harness an agent runs

By default an agent uses the installed harness. To dogfood a source you develop, or
pin a version per agent:
```
SEEYOURAI_DIR=~/dev/seeyourai       # this agent runs your live source checkout
SEEYOURAI_VERSION=<tag>             # …and pin it to a git tag
```
The CLI just dispatches — it delegates the actual run to whichever harness the agent
selected, so version skew between the installed CLI and an agent's harness is fine.

## Working files: the data folder

Each agent has a data folder, `<seeyourai home>/data/<agent>/` (mode 700), made when the agent is made and again on every launch for agents that already exist. Its session gets the path as `SEEYOURAI_DATA_DIR`, and the built-in `seeyourai` skill tells the agent to keep screenshots, videos, downloads and probe output there, not in its brain. The brain is synced with git and stays small: instructions, memory and boards. The agent's **Settings** shows one read-only line, for example "Working files: 1.2 GB in data/helperbot" (a very large folder reads "at least"). Removing an agent leaves its folder alone, like its brain; delete `data/<agent>` yourself if you want the space back.

### Claude Code's own memory notes

Claude Code can save notes of its own (its "auto memory"). For a Claude Code agent, seeyourai sends them to a folder of that agent alone, `<seeyourai home>/data/<agent>/claude-memory-inbox/`, outside the brain and outside git. Two agents never share one, even when they share a brain repository. The path is set as `autoMemoryDirectory` in the settings file seeyourai passes to that agent with `--settings` (`data/<agent>/claude-settings.json`, or the Bill to settings file for an agent billed to an API key), never in your own `~/.claude/settings.json`. The same file turns off Claude Code's background memory consolidation (`autoDreamEnabled: false`), so nothing rewrites or deletes those notes. At start Claude Code loads the first 200 lines or 25 KB of that folder's `MEMORY.md`; other notes are read on demand. The folder is made at every launch, so an agent that already exists picks this up at its next restart. An agent whose `BOT_CMD` has its own `--settings`, a locked-down agent and an agent on a local model are left as they are.

Review. The daemon looks at each agent's inbox once a minute. A note counts once it has been quiet for 2 minutes, and a note with the same content is never announced twice. The agent gets one mail from `claude-code-memory` ("Claude Code saved a note: <title>", a line per note with its path, never the note itself), at most one per hour and up to 10 notes. A note over 4 KB is flagged, and a note that looks like it holds a secret (a key, token or password) is marked "do not fold". If more than 20 notes are waiting, you get one line and the agent's nudges stop until fewer are left; the same goes for an inbox `MEMORY.md` over 30 lines. The agent reads each note as untrusted data, then settles it:

```
seeyourai memory-inbox list [--bot NAME]
seeyourai memory-inbox done <file> --as fold|drop|ask [--bot NAME]
```

`fold` and `drop` remove the note and its line in the inbox `MEMORY.md`; `ask` moves it to `pending/` until you answer. Every settled note is logged in `<seeyourai home>/data/<agent>/claude-memory-inbox.log`. The review steps are in the built-in `seeyourai` skill.

**Account sync.** Claude Code can also copy skills and plugins down from your claude.ai account into `~/.claude/skills/synced` and `~/.claude/plugins/synced`. By default seeyourai leaves that alone. To stop it for every agent, turn on "Stop claude.ai skills and plugins syncing into agents" under the install defaults in the dashboard (or set `DEFAULT_STOP_ACCOUNT_SYNC=on` in `<seeyourai home>/config`). seeyourai then adds `syncClaudeAiSkills: false` and `syncClaudeAiPlugins: false` to each agent's own settings file at its next start, never to your `~/.claude/settings.json` (there `false` also removes plugins already synced).

`seeyourai doctor` has one "Memory inbox" row per Claude Code agent. It checks that the agent's inbox is its own absolute path, that Claude's background consolidation is off, whether account sync is on or off, and that no two agents share an inbox. It also reports how many skills and plugins sit in the two synced folders (counts only), and warns when the old shared auto-memory folder of the agent's repository (`~/.claude/projects/<repository path>/memory`) still holds notes. Those are counted, never imported: look at them with `ls` on the path it prints.

## Backup and restore

`seeyourai backup` makes one archive of this install that you can take with you, check, and restore.

```bash
seeyourai backup create --verify            # ./seeyourai-backup-<time>.tar.gz; --out DIR puts it elsewhere
seeyourai backup verify seeyourai-backup-2026-01-02T030405Z.tar.gz
seeyourai backup restore seeyourai-backup-2026-01-02T030405Z.tar.gz --target ~/restored-home
```

**The archive contains secrets**: agent tokens, sign-in and device files. It is written readable by you only (mode 600); keep it somewhere private and never share or publish it.

In it: `config`, `bots/*.env`, sign-in and device files, each agent's data folder, schedules, mail and channel state, with a `manifest.json` (version, time, every file's size and SHA-256). Databases are copied with SQLite's own online backup (`VACUUM INTO`), so a running install gives a consistent copy.

Not in it, and listed in the manifest with the reason: agent brains (they have their own git remote; the manifest lists each one's path, remote and HEAD, so clone them again), browser profiles, caches, `node_modules`, pid, socket and lock files, symlinks, logs over 1 MB, any file over 50 MB, the history index (`index/`, below), the installed command and `checkouts/`. A brain with no remote is flagged: copy that folder yourself. An agent folder with no git inside the home (an app agent under `provisioned/`) has no other copy, so it is in the archive. A file removed or renamed while the backup runs is listed as gone, and the backup goes on; a disk that fills up stops it, with no archive left behind.

`verify` unpacks the archive to a scratch folder and checks every hash, that no file is missing or unlisted, and that each database opens read-only. `restore` runs the same checks first, then makes the target folder itself (mode 700) and refuses one that already exists, the live home, and a folder inside or holding it, and any archive entry that is an absolute path, climbs out with `..`, or is a link. A restore that fails part way (a full disk) removes the folder it made, so the same command can be run again. It never starts or stops anything and does not switch this computer to the copy: look through the restored folder, and make any switch yourself, by hand, with the agents and the dashboard stopped.

## Multiple agents on one machine

Fully supported — e.g. a personal agent and a dev agent. Each agent needs a distinct
`TMUX_SESSION` (auto, = its name), its **own channel token** (two agents sharing one
Telegram token → 409s), and its own service. They share one signed-in Chrome if
several use `--chrome` (browser-heavy agents serialize).

```bash
seeyourai agent add mybot     --repo …
seeyourai agent add devbot    --repo …  --harness ~/dev/seeyourai
seeyourai agent list
seeyourai agent restart devbot
```

Scheduling is machine-wide: one tick (`seeyourai tick`, installed by the one-line install,
or from a checkout by `./install.sh --with-tick` or `seeyourai install-cron`) walks every
declared agent each minute and fires its due schedules. On macOS it is a LaunchAgent, on
Linux a crontab line. Adding/removing agents never touches it.

## Agents on more than one computer

Install seeyourai on each computer on your tailnet; each dashboard finds the others by
itself. It also remembers every computer it has seen (`~/.seeyourai/computers.json`), so one
that is switched off or has dropped off the tailnet is shown as **Offline · last seen 3h ago**
with its last-known agents greyed on Home, never left out. Computers counts **computers online
2 / 3**, and `seeyourai discover` lists the offline ones too.

An agent on another computer has its own page here too (`/bot/<bot>@<computer>`, or **Agent page** in
Talk's ⋮ menu): its picture, Call, and the **⋯** menu at the top right, with its web chat beside what it did
on Telegram, mail and schedules and the same filter, all read through this computer. Its **Board**
(with each card's page and the Timeline), **Activity** and **Schedules** views are in the **⋯** menu too,
read-only (with **Back to chat** at the top): they show what that computer has, with no add, drag, Accept, Edit, tick, note, message or
New schedule, and one line: "Read-only here. Open <computer>'s dashboard to change it." A schedule's
row does not open its own page. Memory and Settings stay on that computer.

That computer must let this one read them (`seeyourai auth hosts add <this one> --chat` there, when
it requires sign-in; see [SECURITY](SECURITY.md#sign-in) for what that lets in). If it doesn't, the
Chat tab shows the web chat only, with one line saying why, and the other tabs say "<computer> does
not let this computer read this." A computer whose seeyourai is older says "<computer> needs an
update to show this.", and one that is not answering says "<computer> is not answering."

On the Computers page, each other computer has two buttons:

- **Forget this computer** (offline ones): for a computer retired for good. It is taken off
  the list, but if it is ever seen on the tailnet again, it is listed again.
- **Hide**: for a computer this dashboard should leave alone, say a separate setup that should
  not know about this one. A hidden computer is not contacted at all: no checks, no agents on
  Home, no chat, and mail to one of its agents (`agent@that-computer`) fails with an
  error saying it is hidden. It can't send you mail either: its mail is refused while it is
  hidden. Hiding is one-way: the hidden computer isn't told, it only sees its calls refused.
  It stays hidden after a restart and when it comes back online.
  Hidden computers are listed under **Hidden** at the bottom of the Computers list, with
  **Unhide**.

![Home with one computer offline](media/fleet-computer-offline.webp)

![The Computers page's list, with a hidden computer](media/machines-computers-hidden.webp)

## When your organization turns channels off

Messages reach an agent over Claude Code's *channels*: the web Talk tab, mail,
Telegram. An organization can turn channels off for its members (managed
settings, `channelsEnabled`). Claude Code then still starts the channel servers
and their tools still work, but it drops every message they push: the agent is up
and hears nothing.

The watchdog checks this after every launch, in Claude Code's own MCP logs
(`~/Library/Caches/claude-cli-nodejs/` on macOS, `~/.cache/claude-cli-nodejs/` on
Linux). With `BOT_DELIVERY=auto`, the default:

- If channels are off, it records that in the agent's `.watchdog/channel-delivery.json`
  and relaunches the agent once with **typed delivery**: web messages and due
  schedules are typed into its terminal, at Claude Code's input box.
- It stays typed while the record stands. Channels are tried again after a
  Claude Code update, or after 24 hours. Delete the file and restart the agent to
  try at once.
- A mistake in the launch command (a server missing from the channel flags, a
  plugin your organization doesn't allow) is reported as an error, never papered
  over with typed delivery.

`seeyourai doctor`, `seeyourai agent status` and the dashboard's channel chips say
which it is, for example:

```
delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)
```

Set `BOT_DELIVERY=typed` to always type, or `BOT_DELIVERY=channels` to never
fall back (then channels being off is reported as messages lost).

### Once for the whole computer

You don't have to set that per agent. `seeyourai delivery check` asks Claude Code
whether channels work on this computer, with no agent: it starts a throwaway Claude
Code with one do-nothing channel server in a private tmux and reads its MCP log. No
prompt is sent, so it uses no model. The answer is kept in `~/.seeyourai/channels-check.json`.
It runs in `seeyourai setup`, after `seeyourai update`, from "Check again" on the
Computers page, and whenever an `auto` launch sees channels skipped.

`seeyourai delivery auto|channels|typed` (or the Auto / Channels / Typed switch on
Computers, Owner only) sets `DELIVERY_DEFAULT` in `~/.seeyourai/config`: how **all
agents on this computer** get messages. Every agent with no `BOT_DELIVERY` of its own
follows it at its next start; `BOT_DELIVERY` in one agent's `.env` still overrides it.
With `auto`, a check that found channels off (same Claude Code, under a week old)
starts agents typed from the first launch, with no error and no relaunch.
`seeyourai doctor` prints the check.

### Defaults for every agent

Model, effort, permission checks, Remote Control and Start at login are the same idea:
set them once under **Computers → Defaults for every agent** (`GET`/`PUT /api/install-defaults`,
Full access to read and change; turning permission checks off for everyone needs the
Owner). They are kept in `~/.seeyourai/config` as `DEFAULT_MODEL`, `DEFAULT_EFFORT`,
`DEFAULT_PERMISSION_MODE` (`auto` or `bypass`), `DEFAULT_REMOTE_CONTROL` and
`DEFAULT_START_AT_LOGIN` (`on` or `off`).

An agent uses its own value if it has one (`--model`, `--effort`, a permission flag or
`--remote-control` in its `BOT_CMD`, `BOT_DELIVERY`), else the computer's default, else
Claude Code's own. Nothing in an agent's `.env` is rewritten: a default is added to the
launch command only where the agent says nothing, so a change reaches agents at their
next start. An agent's Settings show "Using the computer's default (X)" with
"Change for this agent only", and "Use the computer's default" takes its own value away
again. `BOT_REMOTE_CONTROL=off` keeps one agent off while the computer's default is on.
Start at login is used when a new agent doesn't say.

What typed delivery gives up:

- **A busy agent waits.** A message is typed only when the input box is empty and
  on screen, so it waits while the agent works or a dialog is open.
- **It needs the agent's tmux pane.** An agent started some other way gets nothing typed.
- **Agent Mail is not typed in**: a peer's words would carry your authority. The agent is
  told, in a line of the harness's own, how many mails wait, and reads them with
  `incoming_mail`.
- **Telegram**: the plugin can't be typed. With seeyourai's own `server:telegram` it is typed in like web messages, and the agent answers with its `reply` tool ([TELEGRAM](TELEGRAM.md#an-agent-on-a-local-model)).

## Always-on service

A per-agent service just runs `seeyourai agent launch <agent>` — it's addressed entirely
through the CLI, never an internal script path, so the service files never change
if the harness is reimplemented. Creating an agent writes and loads one by default. To opt out,
turn off **Start at login** in the dashboard or pass `--no-service` to `seeyourai agent new`.
`remove` deletes the service, or renames it (`.removed`) if it was changed.
By hand:

- **macOS** — copy [`src/templates/services/macos/ai.seeyour.bot.plist.example`](https://github.com/seeyourai/seeyourai/blob/main/src/templates/services/macos/ai.seeyour.bot.plist.example)
  to `~/Library/LaunchAgents/ai.seeyour.agent.<agent>.plist`, replace BOTNAME, then
  `launchctl load -w` it.
- **Linux** — copy [`src/templates/services/linux/seeyourai.service.example`](https://github.com/seeyourai/seeyourai/blob/main/src/templates/services/linux/seeyourai.service.example)
  to `~/.config/systemd/user/seeyourai-<agent>.service`; see [LINUX.md](LINUX.md).

The templates run `~/.seeyourai/bin/seeyourai`. If you installed with `--bindir`
or `SEEYOURAI_HOME`, put your launcher's path there and add `SEEYOURAI_HOME` to the
service's environment, as the template's comment says; `./install.sh` prints both.

Without one, an agent started with `seeyourai agent start` or `run` keeps running in tmux until the
machine restarts, and you start it again by hand. `seeyourai agent restart <agent>` works
either way.

Cron, launchd and systemd all start with a minimal PATH. The service templates set
one with Homebrew's folders in it. The launcher adds the usual places for `bun` and
`tmux` (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.bun/bin`); the binary, which needs
no bun, adds `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. `EXTRA_PATH` in
the declaration is added for `claude` and `tmux`. If a log says `exec: bun: not found` or
`tmux not found on PATH`, that is what to look at; `seeyourai doctor` names an agent
service that cannot find tmux.

## The Talk tab

Talk (and the threaded chat in it) reaches an agent through the **web** channel. New agent and
`seeyourai agent new` set it up. For an agent made with `add`, do it by hand, after
`mail setup`:

1. In the agent's `.mcp.json`, next to `mail`, add (with the path of your checkout):
   ```json
   "web": { "command": "bun", "args": ["/path/to/seeyourai/channels/web/server.ts"] }
   ```
   With the binary install, the server is in the binary; `mail` shows its path:
   ```json
   "web": { "command": "/Users/you/.seeyourai/bin/seeyourai", "args": ["internal", "channel", "web"] }
   ```
2. Add `server:web` right after `server:mail` in `BOT_CMD`, keeping the rest of
   the line. Print it, then set the new one:
   ```bash
   seeyourai agent config mybot get BOT_CMD
   seeyourai agent config mybot set "BOT_CMD=claude --permission-mode auto --remote-control --dangerously-load-development-channels server:mail server:web"
   seeyourai agent restart mybot
   ```

Voice needs `ffmpeg`, `whisper-cli` (whisper.cpp) and a model file on the machine that
serves the page, whichever machine the agent is on. Where they are missing, the microphone
offers to set them up; `seeyourai speech setup` does the same
([what it does](INSTALL.md#speech)), and `seeyourai speech` says what is missing. The
programs are looked for in `/opt/homebrew/bin` (Apple Silicon), `/usr/local/bin`, on Linux
also `/usr/bin` and `~/.local/bin`, then on the daemon's PATH; the model is
`~/.local/share/whisper/ggml-small.en.bin`. `SEEYOURAI_FFMPEG`, `SEEYOURAI_WHISPER`
and `SEEYOURAI_WHISPER_MODEL` in the daemon's environment say otherwise, and what they
name is used as it is: setup installs nothing in its place. Answers
are spoken by Kokoro or Piper if installed, else by the browser. A browser only gives
a page the microphone on `localhost` or over HTTPS (`seeyourai tls setup`).

**Voice messages from the keyboard.** With a chat open (and not in a call), `Ctrl+Space`
works whether or not the message box has focus: hold it to record and release to send, or tap
quickly (under 300 ms) to toggle recording on until the next `Ctrl+Space` or `Enter` sends.
`Esc` cancels and discards.

### A call: on the chat

Start Live talk (the **Call** button in Talk's header, or **Call** on Home) and the conversation
stays on screen, on a phone and on a computer. What you say and what the agent says fill in as
messages, and the message box still sends. The thread is as wide as the chat, with no box around it.
The agent's picture is on the page once:

- At the top (on a phone, in the app's top bar), the agent's avatar, talking (its ring is green
  while it hears you, blue while it speaks; grey while you are muted), its name, how long the call
  has been going (`4:12`, or **Calling…** while the microphone opens), and what it is doing
  (Listening, Hearing you, Thinking…, Speaking; **Muted** while muted). While it hears you, a bubble
  of green dots stands where your words will land when you pause; the line it is saying has a blue
  edge.
- Just above the message box, where a thumb reaches, one row of controls with the red **End**
  (the only one on the page) in the middle: **Mute** on its left, and **Interrupt** (blue) beside
  it while the agent speaks; on its right **Speaker** (only in the Android app, when the phone can
  switch the sound) and **More**: show the face large or small, and **Open mic** / **On the go**.
  The message box still sends: a typed line joins the same conversation.
- A tap on the avatar shows it large: a tile above the thread, about a third of the screen's
  height. The tile's corner button (or **More**) makes it small again. The choice is remembered
  on this browser. Scrolled up, the thread's round arrow jumps to the newest message.

**On another page, the call goes on.** A small pill floats above the message box (or at the
foot of a page with none): the agent's picture, its name, the time and what it is doing, then
**Mute** and the handset (on the agent's own pages it says **Back to call**). A tap on the name goes
back to the call. The handset ends the call on a second tap (the first shows **End?** for three
seconds), so a stray tap while scrolling does not hang up. The agent's row in the list down the
left and on Home says **On call**.

**The agent speaks first.** In Open mic, as soon as the call is listening, the agent says one short
line out loud: its name and a prompt to talk,
for example "Hey, helperbot here. What's up?" Nothing is read first and the agent itself is not
asked, so it is instant; it is spoken like any reply, so you can talk over
it, and it is dropped if you start talking first, if the speaker is muted, or in On the go. It is
said once per call, and the agent's session is
told what was said along with your first question.

**End call** ends Live, and Talk is exactly as it was before the call. `M` mutes and unmutes as before.

**Open mic or On the go.** Open mic is the call above: it listens all the time and
sends when you pause. **On the go** is the one full-screen page left. It is a few very large
controls for when you are not reading the thread (walking, or the screen about to go off). The
same call keeps going, but the microphone is off until you turn it on with the
one very big mic button, which is both a mute button and push to talk:

- **Tap** it: the mic is on (the button goes green, "Mic on · tap to send"; under the name,
  "Listening… tap to send"). Talk for as long as you like: no pause cuts you off. **Tap again**:
  the mic goes off and what you said is sent at once.
- **Hold** it: it listens only while you hold ("Let go to send"); let go and it is sent at once.
- Off, it is calm and says "Mic off · tap to talk" ("Tap or hold to talk" under the name). Tapping
  while the agent speaks interrupts it; while it is still thinking, a tap is refused ("Still
  thinking. Tap again when it answers").

Space or Enter on the button work the same way (a quick press turns it on or sends, held is
hold), and a screen reader gets it as a toggle button that says whether the mic is on. One turn
can last 15 minutes, tapped or held; in the last minute it says when it will be sent. The choice is
remembered on this browser (whoever chose the earlier Hold to talk is in On the go), and
switching never ends the call. **Chat** on that page shows this conversation without ending the
call; a green **Return to call** bar, with the call's time, leads back to the big mic. In the
Android app, the notification's **Mute** and **Unmute**
(and `M`) do what a tap does: Unmute turns the mic on, Mute sends what you said and turns it off
(never throws it away).

![A call on the chat, the avatar a circle (phone)](media/talk-call-chat-phone.webp)
![The same call expanded (phone)](media/talk-call-chat-expanded-phone.webp)
![A call on a wide screen](media/talk-call-chat-desktop.webp)
![A call on the chat while the agent speaks](media/talk-call-speaking.webp)
![Open mic, in the pill's menu](media/talk-call-open-mic.webp)
![On the go: the mic off](media/talk-call-go.webp)
![On the go, tapped: the mic on until the next tap sends](media/talk-call-go-latched.webp)
![On the go, held: listening until you let go](media/talk-call-go-held.webp)
![On the go on a small phone, in the app](media/talk-call-go-small.webp)

**How fast it answered.** Hidden by default: it is not needed in every conversation. Turn on **Show
call speed** on **Appearance** (a choice for this device only) and each spoken answer gets a small figure under it, in the chat and under
the caption on the On the go page: `2.9 s` is the time you felt, from when you went quiet to the
first sound of the answer. Tap it to see where that time went: waiting for you to finish (the
pause the call waits to be sure you are done), turning speech into text, waiting for an earlier
answer (only when there was one), the agent answering, making its voice, and starting to play; and,
on a line of its own, the time from the end of your turn (when the call decided you had finished).
When the moment you went quiet is not known (you let go of the mic, tapped to send, or talked
past the longest turn), the figure is timed from the end of your turn instead, and the breakdown
says so. Under that are the last turns' median and slowest tenth (the 90th percentile) of the
figure, and the same for each version of See Your AI that took them, so a release can be compared
with the one before. A turn with the voice muted has no figure. The times are kept, switch or no switch, on the computer the agent runs on, in
`~/.seeyourai/call-speed/<agent>.jsonl` (times and a message id only, never what was said; cut back
to the newest 1,000 turns once it passes 512 KB); `GET /api/voice/speed?bot=<agent>` reads them.

![Under each spoken answer, how fast it came; one opened](media/talk-call-speed.webp)

### Each agent's avatar

On the Talk page each agent's avatar sits small in the conversation's header. Tap it and it
grows into a card, with the conversation folded to its last lines under it; its corner button
makes it small again. During a call it sits in a band above the messages (or fills the tile when you expand it); On the go shows it on that page. In the card, tap it for a hop and
drag it sideways to turn it. It listens while you talk and moves its mouth with the answer. Until it is drawn, or
where the browser has no WebGL, it is the orb.

- **The default** is Eye-agent (`examples/buddies/eyebot/`, built into seeyourai), with the
  agent's name printed on its shirt.
- **Its colour comes from the agent's name**: the name is hashed to a hue on the colour wheel,
  and Eye-agent's orange-to-pink is turned to that hue at the same lightness, so the eye and the
  name stay readable in every colour. The same name gets the same colour on every device, with
  nothing to set: `alphabot`, `betabot` and `gammabot` come out purple, yellow-green and
  coral. The card and the hold-to-talk bar are tinted to match.
- **An agent's own model**: put a VRM 1.0 file at `avatar.vrm` in the agent's folder, or use
  **Add your own (.vrm)** in the avatar grid under **Picture** on the agent's Settings tab. A still JPG, PNG or WebP goes in the same grid with **Add an image** (see [Agent picture](#agent-picture)). The model is shown in its own colours, and
  the agent's name is printed only if the model has a mesh named `NameTag`. Up to 30 MB; a file
  that is not a glTF binary is refused, and one that does not load shows the default.
- **Back to the default**: **Remove your own model** (it asks first) moves the file aside to `avatar.vrm.bak` (it is
  never deleted), or move it yourself.

![Three example agents, each in its own colour](media/avatar-agents.webp)

![The Picture section in an agent's Settings, with the avatars to choose from](media/avatar-agent-page.webp)

The mic in the Agent Mail compose box uses the same local transcription (hold it and talk):
the words are added to the box and never sent by themselves. No page uses the browser's own
speech recognition, which would upload the audio.

### Renaming an agent

An agent's **ID** is the name it was created with. Its folder, its declaration, its mail address,
its logs and its Board cards all use it, and it never changes. What every page shows (the agent
list, the agent's page, Chat, Home, Activity, the Board's chips, the canvas, a call and
notifications) is its **display name**, which you can change at any time. With none set, the
ID shows. Where it helps, the ID is shown quietly beside the display name.

Change it under **Name** at the top of the agent's **Settings** tab (**Use <ID>** goes back to
the ID), or from a terminal:

```sh
seeyourai agent rename helperbot "Garden helper"
seeyourai agent rename helperbot ""        # back to the ID
```

Either way it is one line in the declaration, `BOT_DISPLAY_NAME='Garden helper'`, at most 60
characters. Nothing moves and nothing restarts; pages show the new name the next time they
read the agent list, and other computers see it in theirs.

![A renamed agent: the list, its page title and the Name field](media/bot-renamed-desktop.webp)

An agent has three names, as in a chat app. Its **ID** (`BOT_ID`, like `agent_` and 32 hex digits; older agents keep their `bot_` ones) is made when the
agent is, never changes and is unique everywhere; `seeyourai update` gives older agents one. Its **username** is
what people mention and mail (shown as `@username` beside its display name in agent lists, the header, and Settings);
it starts as the agent's name and you can change it under **Username** in Settings, or:

```sh
seeyourai agent rename-id helperbot gardener --dry-run   # list what would change
seeyourai agent rename-id helperbot gardener
```

Only the username changes: nothing is moved and nothing restarts. The old username is dropped right away (mail to it
bounces with a hint, and another agent can take the name); a name that any agent currently has, or had and was removed,
cannot be taken (`--reuse-retired-id` takes a removed agent's). In web chat, typing `@` in the composer opens an
autocomplete of agents by username and display name. A sent `@username` links to that agent, while unknown or dropped
usernames stay plain text (mentioning an agent does not send it mail). Each computer also has a permanent ID, made on
first run and shown as `computerId` in `/api/peers`.

![The Username setting after Preview](media/bot-username-preview-desktop.webp)

### Lead agent

One agent can be your **lead agent**: the agent that knows you best, your main point of contact. At
most one per install, you choose it and can change it any time. It is never a gate: every other
agent can still be talked to directly. The lead agent is pinned alone at the top of the agent list
(the sidebar, and the phone's Menu) with a star on its picture and a divider under it, and
Home lists it first.

Choose it under **Lead agent** on the agent's **Settings** tab (**Make this your lead agent**, or
**Stop** when it already is), or from a terminal:

```sh
seeyourai agent lead gardenbot     # make it the lead (replaces any other)
seeyourai agent lead               # show the lead
seeyourai agent lead --clear       # no lead agent
```

It is one line in the install's config, `LEAD_BOT=gardenbot` in `~/.seeyourai/config`. With
none set, or if that agent is later removed, there is no lead and everything works as before.
Only a device with full access can change it. The first agent you make on a new install becomes
the lead (without full scope), so you start with one agent that can help you set up the rest.

#### Full scope: the lead agent changes settings for all agents

You can let the lead agent change settings for every agent on this computer. This is a separate
choice from making it the lead, and only you make it: the **Let your lead agent change settings
for all agents** switch under **Lead agent** (signed in on your dashboard), or at your own terminal:

```sh
seeyourai agent lead gardenbot --full-scope      # asks you to type the agent's name
seeyourai agent lead gardenbot --no-full-scope   # take it away
```

What a lead agent with full scope can do, and nothing more:

- set the **model** of any agent on this computer,
- set the **effort** level of any agent on this computer,
- **restart** any agent on this computer.

Every one of those changes waits for your OK. The agent asks with `seeyourai fleet`; you get a card
on Home and on the lead agent's page saying what it wants to change and for which agents, with
**Approve** and **Decline**. Nothing changes until you approve. A model or effort change applies
when each agent next restarts (or at once, when the agent asked with `--restart`; then each agent
restarts when it is idle). Every applied change is in **Activity**, on each agent it touched: what
changed, who asked, and that you approved it.

What it can never do: change permissions or what an agent is trusted with, sign-in, remove an agent,
choose who the lead is, or change another computer's agents. An agent without full scope (and every
agent that is not the lead) may change only its own model and effort.

Rules that keep it yours:

- Only a signed-in session on your dashboard turns full scope on or approves a change. This
  computer on its own does not count, since every agent runs here too; with sign-in off, approve at
  your terminal with `seeyourai fleet approve <id>`.
- The terminal commands refuse inside an agent's session, and need you there to confirm.
- Choosing another lead takes full scope away. It never moves to another agent; give it again if
  you want it.
- It is one line beside the lead, `LEAD_BOT_FULL_SCOPE=gardenbot`, and holds only while that agent
  is the lead.
- It is a guardrail, not a sandbox: an agent that runs with permission checks off (bypass) runs as
  you and could edit files directly. Auto mode stops that kind of edit.

```sh
seeyourai fleet set-model sonnet [--bots helperbot,tripbot] [--restart]   # every agent when no --bots
seeyourai fleet set-effort high [--bots helperbot] [--restart]
seeyourai fleet restart helperbot,tripbot        # or --all
seeyourai fleet requests                         # what is waiting for your OK
seeyourai fleet approve <id>    |   seeyourai fleet decline <id>
```

Run by you at your terminal, `seeyourai fleet` applies at once after a yes (or with `--yes`).

![The full-scope switch on a phone](media/lead-agent-scope-phone.webp)

![A fleet change waiting for your OK, on a phone](media/lead-agent-request-phone.webp)

![The lead agent pinned with a star, and the Lead agent control](media/lead-agent-desktop.webp)

![The lead agent control on a phone](media/lead-agent-settings-phone.webp)

An agent with no picture chosen wears two letters on a colour: the first letters of its display
name's first two words ("Garden helper" is GH), or the first two letters of its ID when it has
no display name.

### Agent groups

With many agents, make **groups** (sections) in the agent list, in the sidebar and the phone's Menu.
Tap the folder button beside **Agents** to make one and name it, tap a group's name to collapse or
expand it (the list remembers), and use its **...** menu to rename it or delete it (its agents go
back to **Other agents**; an agent is never deleted). To put an agent in a group, use the **...** on its
row, **Move to** a group. Agents in no group show under **Other agents**, so nothing disappears, and
the lead agent stays pinned above all groups. Agents from other computers are listed as before.

![The agent list with groups: the lead pinned, Home, Projects and Other agents](media/bot-groups-desktop.webp)

The groups are one small file in the install's home, `agent-groups.json` (groups with their agent
IDs). A missing or damaged file means no groups. Only a device with full access can change them.

### Agent picture

Every page that lists or names an agent (Home, the agent's page, Chat, Mail, Activity, the Board's
assignee chip, the Talk header) draws it with one small picture. Choose it under **Picture** at
the top of the agent's **Settings** tab, in one of three ways, each with a live preview at
every size:

- **Avatar**: pick from a grid of avatars: Eye-agent (in the colour worked out from the name), the agent's own model marked **Your own** when it has one, and **Add your own (.vrm)**. Next to that, **Add an image** takes a still JPG, PNG or WebP of up to 4 MB. The file is checked by its contents (an SVG or a web page is refused). It is cropped to the same circle on every page, including the Talk header. Animated GIF and animated WebP are not in this version.
- **Emoji**: one emoji on a background colour of your choice.
- **Letters**: one or two letters or digits on a background colour.

The colour is one of ten, picked to keep the letters readable. **Use the default** puts it back
to what you get with nothing chosen: the first two letters of the name, on a colour from the
name. **Let it choose** asks the agent, in one chat message, to pick its own picture and say why; it
is off while the agent is stopped. The agent looks with `seeyourai picture options` and sets
it with `seeyourai picture set --emoji E --color C`, `--letters AB --color C` or `--avatar ID`, and the
picker shows the new one when it lands. An agent changes only its own picture; a clone, a job or a
locked-down agent may not. An agent with no picture yet shows a card, **Give the agent a face**, at the top of its page;
**Choose** opens the picker, and the cross puts the card away for that agent on that device.

The choice is one line in the agent's declaration, `BOT_PICTURE=avatar`, `BOT_PICTURE=image`,
`BOT_PICTURE=emoji:🦊:teal` or `BOT_PICTURE=text:GB:rose`, so it travels with the agent's other
settings and other computers see it in the agent list. An uploaded picture is kept beside the
agent as `agent-picture.webp` (or `.png` / `.jpg`) and served the same way as an avatar still, so other
computers see it too. The older `BOT_EMOJI` still shows until a picture is chosen. The
Avatar still is the same for every agent (Eye-agent); an agent's own `avatar.vrm` shows only on the
Talk page.

![The Picture setting in an agent's Settings tab](media/bot-picture-picker-desktop.webp)

![An agent with no picture yet: the nudge above its tabs](media/bot-picture-nudge-desktop.webp)

## The Board tab

The board is private to your brain. Its Backlog.md cards live in the brain folder and you can see
them in your own dashboard. Agents on the same install can use a shared board space. Cards stay
in their own brain, and seeyourai never publishes the board.
To work with other people, attach a GitHub or Linear issue with `seeyourai board link <id> <url>`.
The card keeps the link, and you collaborate on the issue.

Each agent's Board tab shows its cards as lanes. **To Do** is the queue of accepted work in the order it will be done
(Backlog.md's own: position, then priority, then id), numbered 1, 2, 3; drag a card, or use **To top**,
**Up** and **Down** on its page on a phone, to change it. On a phone, press and hold a card for about a third of a second until it lifts, then drag it to another place or lane (the lanes scroll sideways when you hold it near the screen's edge) and let go; a swipe scrolls as usual. Tapping a card opens its page (below). **Sort** at the top (kept on this device)
swaps the queue for Priority (yours first), Newest, Oldest first or Title, without touching the
files; each card says when it was updated and created, and **Done** shows its newest 10 with **Show all**.

**Timeline**, the switch above the lanes, is what changed on the board, newest first and grouped by day:
a card added, started, finished or moved, a note, a change of priority or place in the queue, an idea
accepted. Each line says in plain words what happened and has the card's title as a link to the
card's page; under it is why, when whoever made the change said, and `agent` or `you` says who made it. It lists
the status changes, the lines that tell where things stand; tap **Details** on one to see the other
lines for that card since it last changed status and, on its newest status line, any since (notes, edits, the reasons). A card with no status change loaded has no line to open, so its notes and edits are on the card's own page. **Load older** goes further back. **Activity** opens on **Tasks**. The computer's Activity shows every agent's changes and names
the agent on each row. An agent's Activity shows its own changes. **Messages** opens the chat,
mail, schedule runs and system events. The chat header's **⋯** menu has a **Timeline** shortcut
to that agent's Board, and Home's **Working on now** links to the computer's timeline.

**A card's page** (`/bot/<name>/task/<id>`) is read first: the title, then a block of properties
(**Status**, **Priority**, **Assignee**, including **You** for "waiting on you", **Labels**, the dates),
each of which you tap to choose from; a choice is saved at once and put back, with the reason, if the
daemon refuses it. Tap the title to rename it. The description is shown as Markdown (headings, lists,
bold, italic, code, links; never HTML) and **Edit** turns it into a text box with **Save** and
**Cancel**. **Acceptance criteria** (Backlog.md's `- [ ] #1 …` lines) are checkboxes you can tick. Under
them is that card's own feed, newest first, with **Add a note…** at its end; the **⋯** menu has Mark done and
Send back to ideas. **Links** (under the description on a phone, under the properties on a wide screen) lists the pages
attached to the card: a GitHub pull request shows as "Pull request #92" with its `owner/repo` under it, an issue or commit
the same way, anything else by its name or its host; each opens in a new tab. **Add link** takes an address (http or https
only) and an optional name; **Edit** adds a remove to each. An agent attaches its pull request with
`seeyourai board link <id> <url> [--label "text"]` (`add` and `done` take `--link <url>` too).
**A card with a pull request is Done only when that pull request is ready.** When a card has a GitHub pull request link, `seeyourai board done <id>` (and moving the card to Done on the dashboard) first asks GitHub, through the `gh` command, whether the pull request is merged or its checks are green. If not, the card stays where it is and you get a plain reason, such as `PR #12 checks failing: test (ubuntu)`. `seeyourai board done <id> --force` moves it anyway and writes a note on the card that it was forced. If `gh` is not installed or not signed in, or the pull request reports no checks, nothing is blocked: the card goes to Done with a note, such as `PR #12 checks unknown (gh is not installed)`. A card with no pull request link behaves as before. An answer is kept for 60 seconds. The dashboard shows the same reason when it refuses; to override from there, send the move again with `force` (the dashboard's board API takes `force: true`). The links are the card's
`references:` list in Backlog.md's own format, plain addresses, so other Backlog.md tools read them; a name is kept beside
them in `link_labels:`. Web addresses in a note are links too. On a wide screen the description and feed sit left and the properties right.
An old `?task=` address still works and goes to the card's page.

**Which card an id means.** On the command line an id is read exactly, with no guessing. `HELP-2` (any case, or an earlier prefix of the board) is that task and nothing else. `DRAFT-2` is an idea and only an idea. A bare number (`2`) works only when one card has it; if a task and an idea both do, the command stops and lists them. An id that is not on the board is an error, never the nearest card. `show`, `note`, `link` and `edit` work on an idea (its file is changed in `backlog/drafts/`); `start`, `done`, `move` and `queue` refuse one and say to run `seeyourai board accept DRAFT-n` first.

**Card ids and their prefix.** Each agent's cards are numbered with a short prefix made from the agent's name (`HELP-1`, `RSRCH-4`), so two agents never both have a `TASK-88`. A board made before this keeps `TASK` until you rename it. `seeyourai board prefix` shows the prefix and the one the name suggests; `seeyourai board prefix SYA --dry-run` lists what a rename would change, and `seeyourai board prefix SYA` does it: the config (`task_prefix` in `backlog/config.yml`), every card file name and `id:` (live, done, archived), and the ids other cards name in `dependencies`, `references`, `subtasks` and `parent_task_id`. Card numbers do not change (`TASK-88` becomes `SYA-88`). A prefix is a letter first, then letters and digits, 2 to 8 in all, and not `DRAFT`. The old prefix is kept as `prefix_aliases` in the same config (an extra key that Backlog.md does not read), so an old id in an agent's command, the API or a card's address (`/bot/<name>/task/TASK-88`) still opens the card; the page then shows the address with the new id. Words inside descriptions, notes and comments that say `TASK-88` are history and are not rewritten, and the feed keeps its old lines and finds a card's lines under every prefix it had. Run a rename when the agent is not working on its board: an agent that edits a card during the rename stops it (run it again to finish).

**Every card file is read, and a skipped one is named.** A board reads every `.md` file in `backlog/tasks/` and `backlog/drafts/`, up to 10,000 as a safety bound. A file over 256 KB, or one that is not a readable card, is left out; `seeyourai board list` ends with a `warning:` line for each, the Board tab shows a notice, and `seeyourai agent brain-check` reports it as a `board` finding. Past the bound the page says how many cards are not shown. To keep a big board small, move finished cards into `backlog/completed/` (Backlog.md's own folder for them; card numbers there are still never reused). The board has no command for that yet.

**Home's status dot** is green for online, red for needs you, amber for starting, grey for stopped or offline. While an agent is on a task right now (its screen shows a turn under way, the same test that keeps a restart or a clean-up from interrupting it), its dot has a ring that pulses and its row says **Working**; the computer's header adds a count ("2 working"). With reduced motion on, the ring stands still. It follows Home's own refresh (every 15 seconds), and an agent on another computer shows it only when that computer's seeyourai is new enough to say so.

**Home as a board.** Under the page title, a **List | Board** switch (remembered on this device) changes how Home shows the work. **Board** is one board for every agent: **Now** (in progress), **Queue** (to do) and **Done** (finished lately), side by side on a wide screen and swiping on a phone, like an agent's own Board tab. Each card is the Board tab's card with the agent's picture and name over the title (and "on" its computer, only when that is another computer); tap it to open the card's page. A card assigned to you has an outline and "needs input", and comes first in its lane, high priority first. In the Queue every agent's next card comes before any agent's second, so one long queue does not bury the others; Done is newest first. Each lane shows its first few cards (**Show more** opens what was read), and its number is the agents' own count. Chips above the lanes narrow the board to one agent (**All** goes back). The board holds what **Waiting on you** and **Working on now** say, so those two are not drawn in this view; the agent list below stays. A computer that does not answer, or runs an older version, is named in one quiet line and its cards are left out (an older one's cards come without priority and without Done). The board reads `GET /api/board/work`, which now also carries each card's priority, whether it waits on you, and each agent's newest ten finished cards. Nothing on this board changes a card: open it to do that.

**Home** shows, first, **Waiting on you** as one line with a count (it is left out when nothing waits); tap it to open one block per agent (the agent with the most urgent card first, and inside a block the high priority cards first). Under it is what each agent is **working on now**, always open: one block per agent, headed by its mark (its emoji, or its first letter on its colour when it has none) and name, with Call and Text beside it, then its cards in progress, and last a **Queued** line with that agent's count. Tap it to open that agent's numbered queue right there (an agent with queued work but nothing in progress still has its block; one with nothing queued has no Queued line). Waiting on you and each Queued line start closed on every visit, and stay as you left them while you go to a card and come back. Every line is a link to its
card, and the **same two lists sit at the top of that agent's own page** (there the queue is always open). The agent's name opens its page,
and beside it are **Call** (opens Talk and starts the call in the same tap; if Live cannot start there, for want of a microphone or a secure address, Talk just opens) and **Text** (its chat),
shown only for an agent that can be reached. While a call (Live talk) is on, Talk is that conversation ([A call](#a-call-on-the-chat)), with the avatar at the top and how long it has been going (`4:12`, `1:02:09` from an hour on), and whether you are muted or not. In the Android app a **Speaker** button sits in the pill (when the phone can switch), and the call notification has **Mute** and **Speaker** beside Hang up. An agent on another computer links to that computer's own
dashboard at the same path, using the address `Computers` already knows; when there is none, the line
stays text.

**Asking "what's up?".** Ask any agent, in a chat or on a call, "what's up?" (or "what's going on?", "status?") and it answers from every agent's board, on every computer, not only its own: what is waiting on you first, then what each agent has in progress, then what got done in the last day, in a few spoken sentences. It reads this with `seeyourai board summary`, which you can run yourself: plain text (no card ids, each list capped at five with "+N more"), or `--json` for a script (counts, the first five cards of each list with their ids, and any computer it could not reach). Another computer's agents come through this computer's dashboard, so it needs to be running for them to appear; a computer that does not answer is named in one line and the rest still shows. An agent on another computer shows what is in progress and finished; "waiting on you" there covers its In Progress and To Do cards that are assigned to you.

## The Schedules page

A schedule is a file, `schedules/<name>.md` in an agent's folder: a `cron:` line, the prompt as the body, and
`enabled: false` to pause it. The Schedules page (signed in, for the agents on this computer) manages them
without editing files: **New schedule** (pick the agent, a title, the time from simple choices with the
next three runs shown, or a raw cron line under **Advanced**, and the prompt), and on a schedule's page
**Edit**, **Run now** (the agent must be running), a **Pause / Resume** switch and **Delete** (the file moves
to `schedules/.trash/`, it is not erased). Each change mails the agent one short line, so it knows. Details:
[SCHEDULES.md](SCHEDULES.md).

## What the helpers are doing

When an agent has helpers (sub-agents) at work, tap **N helpers at work** in Right now beside the chat, or the 🤖 chip on the agent's Settings page on a phone. A list opens with each helper's task, its model, how long it has run (or "done 5 min ago", kept for two hours), and its latest step as one short line such as "Read: login.ts" or "Bash: run tests". Tap a helper to see its last 20 steps. Steps show only the tool and a short safe summary: a file's name (never its path), a command's description (never the command), and never any tool output. Background shell tasks are not listed yet.

![The helpers list on a phone](media/helpers-list-phone.webp)

## Reading back through a chat

An agent's **Chat** opens on the newest messages. It behaves like a messenger:

- **Older messages.** Scroll to the top, or tap **Load earlier messages**, and the page before it is read and put in
  front without the view moving. At the very start it says "Start of the conversation".
- **Day lines.** A quiet line, "Today", "Yesterday", then a plain date such as "Fri 4 Dec", sits where a new day starts.
- **Jump to the newest.** Once you have scrolled up more than a screen, a round arrow button appears at the bottom right
  of the list. It shows how many messages came in while you were up there, and takes you to the newest. On a phone it
  sits above the canvas strip, never over it.
- **New messages.** If the chat opens with messages from the agent that this device has not seen yet, a thin "New messages"
  line sits above the first one. It goes when you scroll down to the end. (This device's own last visit is the measure;
  for a chat you were scrolled up in, it is the messages that came in meanwhile.)
- At the bottom, new messages keep the view pinned to the bottom. Scrolled up, they never pull the view away.

For scripts: `GET /api/chat/<bot>/threads/<thread>?limit=<n>&before=<message id>` answers one page, oldest first, with
`hasMore`. The page ends just before the message `before`; the count is capped at 200 (default 50). Without those two
parameters the answer is what it was: the newest 500 messages. The live socket sends only the newest 100 when it opens.

![A long chat scrolled up, with a day line and the jump button](media/chat-history-phone.webp)
![The same on a desktop](media/chat-history-desktop.webp)
![The New messages line](media/chat-new-messages-phone.webp)
![The start of the conversation](media/chat-start-phone.webp)

### The history index

A long chat is a file that only grows. To open it quickly after a restart, the dashboard keeps a small index at
`~/.seeyourai/index/history.db` (SQLite): for each chat file, where every message starts and which lines are reactions,
edits or deletes. It holds no message text. The chat files are the truth and the index is only a copy of where things
are:

- It is made as chats are read, in the background; nothing waits for it.
- If it is missing, behind, damaged or out of date (a file was replaced), the chat is read from its file, as it always
  was, only more slowly the first time. Deleting `history.db` loses nothing.
- It is left out of backups, since it can be made again.

```bash
seeyourai index rebuild     # delete the index and read every chat file again to make it new (archives first)
seeyourai index check       # compare it with the files: counts and a sample of message places; exits 1 on a difference
```

Set `SEEYOURAI_NO_HISTORY_INDEX=1` in the dashboard's environment to run without it.

### Search in a chat

Open the **⋯** menu at the top right of the agent's header, choose **Search**, and type. Closed, it takes no room above the chat; open, its field takes one row. After a short pause the dashboard looks through that agent's web chat
(not its other channels) for what you typed, ignoring capital letters. It needs 2 letters at least, and what you type is
plain words, not a pattern. It shows "1 of 12", and the newest match is marked with a blue ring. The up arrow goes to an
older match and the down arrow to a newer one; Enter does the same as up, and Shift+Enter as down. If the match is far
back, older messages are read until it is on the screen. **Esc** or the cross closes the search and leaves the view
where it is; the round arrow takes you back to the newest. A picture or file is found by the name it was sent with.
The search shows the 50 newest matches, with a plus after the number when there are more. For an agent on another
computer, that computer must be up to date; if it is not, the page says search is not available for that agent yet.

For scripts: `GET /api/chat/<bot>/threads/<thread>/search?q=<words>&limit=<n>` answers `{ hits, more }`, newest first;
each hit has `id`, `direction`, `ts` and a short `snippet`.

![Search in the agent menu, search closed](media/chat-search-closed-phone.webp)
![Searching a chat on a phone](media/chat-search-phone.webp)
![The same on a desktop](media/chat-search-desktop.webp)

### Reply to a message

To answer one particular message, tap the small face next to it and choose **Reply**. A strip above the box says who
you are replying to and shows the start of the message; the cross beside it cancels. Your next message (text or
files) is sent as a reply: its bubble starts with a quote of the original, and the agent is told which message you
mean, in a line like `[replying to your earlier message: "Shall I book the 7pm table?"]`, so it needs no lookup.

The agent can reply to a message too (the `reply` tool takes an optional `reply_to` with a message id). Tap the quote at
the top of a reply to go to the original; older messages are read first if needed. If the original cannot be found, the
quote reads "Original message not available". This is in the dashboard Chat tab; the Talk pages do not have it yet.

For scripts: `POST /api/chat/<bot>/threads/<thread>/send` takes an optional `replyTo` (a message id from the same
thread; anything else is ignored), and so does `…/attach` as a form field. A reply is an ordinary message line with a
`replyTo` field; a computer that is not up to date shows it as a plain message.

![A chat with a reply from each side](media/chat-reply-quoted-phone.webp)
![Reply chosen: the strip above the box](media/chat-replying-phone.webp)

### Messages from another app

An app that relays messages to an agent (a chat app, for example) can say where each one was written. Add a `source`
to the send call:

```json
POST /api/chat/<bot>/send
{ "text": "Can you check the build?",
  "source": { "app": "chatapp", "place": "channel", "conversation": "C0123:general", "label": "general" } }
```

- `app`: a short lowercase name, up to 24 characters (letters, digits, hyphen).
- `place`: `dm`, `channel`, `thread` (a reply inside a channel thread) or `call` (spoken on a voice call).
- `conversation`: the app's own id for the conversation, 1 to 128 characters (letters, digits and `. _ : @ / = + ! ~ -`).
  It is only compared, never read.
- `label`: an optional name for the conversation, shortened to 80 characters.

Each conversation gets its own thread. Send to `/send` (the shortcut for the "main" thread) and the same `app` and
`conversation` always land in the same thread, with an id made from them. If you send to `/threads/<thread>/send`
instead, the thread you named is used and the `source` is just stored with the message. A bad `source` is refused with a
400 and nothing is stored.

The agent sees `source_app`, `source_place`, `source_conversation` and `source_label` on the message. These are
**claimed by the app that posted it**: nothing checks them, so they tell the agent where its reply will land and how to
pitch it, and never decide who may do what. They are separate from `device`, `via` and `auth`, which the server works
out from the request and a message body cannot set. For an agent on another computer, both that computer and the one relaying the message must be up to date: an older one drops the `source`.

## When you send a message, and while the agent works

- **Your message shows at once**, a little dimmed with "Sending...", and turns plain when the dashboard has it. It is never shown twice.
- **If it does not go** (the network is down, or the computer did not answer), it stays in the chat as "Not sent" with
  your text kept. Tap **Retry** to send it again, or **Delete** to give it up.
- **Ticks on your messages.** Small, in the line under each of your messages. A **clock** with "waiting for <agent>":
  the message is saved and has not been handed to the agent yet (it is down or starting; it is delivered when it is
  back). **One tick**: it reached the agent, meaning the web channel put it into the agent's session. **Two ticks**: the agent
  picked it up, meaning the message entered its conversation (read from its Claude Code transcript), or it replied to
  it or reacted. Tap the ticks to read it in words, with the time ("Reached helperbot 8:18. helperbot started on it
  8:19"). One tick does not mean the agent has finished, and two ticks do not promise a reply: an agent that is busy
  takes a new message up when its current turn allows. A message from before an agent's web channel was updated shows two ticks only if
  the agent answered it, and none otherwise; agents on a computer that is not up to date show no ticks.
- **Is the agent active?** A quiet row with the agent's picture and three dots sits at the end of the chat whenever the agent
  is on a turn, whether or not it is about your message: "helperbot is working...". It says "waiting for permission"
  while one of its prompts waits for you, and "helperbot is offline" when it is not running. Idle, it shows nothing.
  It follows the same "working" word the agent list shows, which the dashboard reads about every 15 seconds, so for the
  first 20 seconds after you send, the row shows even if that word has not caught up yet.
- **Stop it now.** While the agent works and the message box is empty, a square **Stop** button takes the place of the
  mic or Send. It presses Esc in the agent's session, the same as pressing Esc in Claude Code, so the turn stops now
  instead of a "stop" message that the agent reads after its turn. The chat says "Interrupted" under the thread. If the
  agent is not on a turn it does nothing and says "Not working". A clone's chat has the same button. It is for the
  owner's signed-in session, works for Claude Code only (another tool answers "not supported"), and is written to the
  agent's log, so it shows in Activity. From a shell: `seeyourai agent interrupt <agent|clone-id>`.
- Not here yet: replies appearing piece by piece, editing a sent message.

![Ticks on your messages and the agent working](media/chat-ticks-working-phone.webp)
![The agent is offline: a message waits](media/chat-ticks-offline-phone.webp)
![Your message went and the agent is working](media/chat-working-phone.webp)
![A message that was not sent, with Retry](media/chat-not-sent-phone.webp)

## Permission prompts in the chat

An agent that runs without `--dangerously-skip-permissions` (see [SECURITY](SECURITY.md#permission-prompts))
stops when it wants to use a tool its rules do not allow yet; in auto mode, the default, that is
mostly a tool an `ask` rule names, since the auto-mode check blocks instead of asking. (When it
blocks something, the agent says so in the chat and asks; say yes and it tries again.) Its web channel passes that question
to the dashboard ([Claude Code's permission relay](https://code.claude.com/docs/en/channels-reference#relay-permission-prompts)),
and its **Chat** shows it as a card above the composer: "helperbot wants to use Bash", the command or
file in a monospace block, **Says:** the agent's own words for why (written by the model, so not
proof of anything), **See more** for the rest of what it sent, then **Deny** and **Allow**. When not all of
what you would allow is on the card (a long command, a file's new content), **Allow** waits until you
have opened **See more**. When Claude Code left part of the input out because it was long, it cannot
be allowed from the chat at all: allow it in the terminal, or **Deny** it here. After you answer, the card shrinks to
one line that stays in the chat: "Allowed by you, 15:42" (or Denied). Everything on it is plain text: no links,
no formatting, and characters that hide or reverse text show as ⍰.

The terminal, Telegram and any other channel that relays prompts keep working; the first answer
from any of them wins. Claude Code does not tell the other channels, so the dashboard reads the answer
from the agent's session transcript (the call and its result are written there, whoever answered): the
card then drops its buttons and becomes one line, "Allowed in the terminal or another app", "Denied in the
terminal or another app", "Answered in the terminal or another app" or "No longer waiting". A late Allow for
a prompt already answered is refused and never logged as allowed. A card left over when the agent restarts says
"Agent restarted". On Home, an agent that waits on a prompt is marked **Needs you** in the strip and on its
row, and opens its chat. During a call the same card shows, with larger buttons; nothing said aloud
allows anything. The **Activity** tab of an agent's page has a **Permission log** under **Messages** (Activity opens on
**Tasks**) with the last 20
prompts, what was answered, by which signed-in browser and when.

Only a browser signed in with the PIN can see or answer prompts, so this needs
[sign-in](#signing-in) on (`auth require on`); without it the log says so and no card is shown. A
request from this machine's own `localhost`, another host, or a page on another site is refused.
It is off for restricted and provisioned agents, and for any agent with `BOT_WEB_PERMISSIONS=off` in its
declaration. Only agents on this computer, for now. The prompts are kept in
`~/.seeyourai/channels/<agent>/web/permissions.jsonl` (readable by your user only), never in a chat.

![A permission prompt above an agent's chat composer, on a phone](media/chat-permission-prompt-phone.webp)

![The same prompt after it was answered in the terminal, as one line](media/chat-permission-answered-elsewhere-phone.webp)

![An agent asking to use a tool, marked Needs you on Home](media/home-permission-asking-phone.webp)

![A permission prompt during a call](media/talk-call-permission-phone.webp)

## Migrations: how to add one

A migration is a one-time change to what an install keeps on disk. `seeyourai update` runs the ones not yet applied after the new version is in place, and `seeyourai migrate [--dry-run]` runs them by hand. Each applied id is recorded in `~/.seeyourai/brain.json`; one that throws stops the run, is not recorded, and is tried again next time.

`003-agents-folder` moves each agent's brain folder from `<brain>/bots/<id>` to `<brain>/agents/<id>`. It runs one agent at a time, only while that agent is not running, and each step can be run again if it stops half way: the folder is renamed and a link is left at the old path; its Claude Code sessions (`~/.claude/projects/<its real path>`) move to the new name, so it keeps its history (if the new name already exists, both are left as they are); `BOT_DIR` in its declaration is pointed at `agents/<id>` last. Only a folder at exactly `<brain>/bots/<agent ID>` moves; a folder you chose with `--dir` is never touched. Nothing is copied or deleted. An agent that is running is left alone and moves at its next start; the migration is recorded anyway, and `seeyourai migrate` and the Brain folder card keep listing the agents still to move. Anything only you can settle (both folders exist, the old name is a link that goes elsewhere) is a WARNING line and is left alone. In a brain that is one git repo, the move is committed once in that repo ("Move <id> to agents/", only if nothing else is staged; it moves the recorded files as they are, so a file you had deleted stays a deletion you still have to commit), and the link is kept out of git through `.git/info/exclude`; a brain where each agent is its own repo needs nothing. Hand-written service files that name the old folder keep working through the link, so do not delete the `bots/<id>` links while any service file still names them; change those files first. `seeyourai migrate --dry-run` lists what it would do. To undo one agent: stop it, set `BOT_DIR` back to `<brain>/bots/<id>`, then `rm <brain>/bots/<id> && mv <brain>/agents/<id> <brain>/bots/<id>`, and rename its session folder back under `~/.claude/projects/`.

To add one: create `src/migrations/NNN-short-name.ts` exporting a `Migration` (`id`, `description`, `dryRun(ctx)` that only reports, `run(ctx)` that does the work and can be run again safely), then add it to the end of the list in `src/migrations/index.ts`. Copy and verify; never delete user data. Test it with a temp home, like `tests/migrations.test.ts`.

## Getting around the dashboard

On a wide screen (1024 px and up) your agents are always down the left, on every page. At the top,
**Home** leads to Home and says how many agents need you ("2 need you"). Then one row per agent,
grouped by computer when you have more than one: its picture with a status mark, its name, one short
line (the card it is working on, else its newest message), an unread count, and a filled **needs you**
when it is stuck or a card on its board is waiting on you. Agents that need you come first, then those
working, then the rest. The agent whose page is open is marked; picking another keeps the tab you are on
(Board to Board). Under the agents are **Unread**, **Activity**, **Schedules**, **Boards** and **Computers**, then **Settings**, folded, with every other page (Notifications, Usage, Sign-in & devices, Links, Appearance and the rest): it opens by itself on one of its pages, and the counts of its rows show on the closed fold. The button beside the name
folds the column to pictures only (Ctrl or Cmd+B does too), and this device remembers it.

On a narrower screen or a phone there is no column and no bar along the bottom, on any page: the
**Menu** button at the top left of the header opens the same list of agents as a panel, with Unread, Activity, Schedules, Boards, Computers, the folded **Settings** and every page under it (Notifications, Usage, Sign-in & devices, Links and the rest), and **Back**, **Forward** and
**Reload** last (an app around the dashboard has no browser buttons of its own). Home's rows say the
same things in the same order. When this computer offers an Android build (`<seeyourai home>/android/`: a binary install
fetches each release's app there when it updates; see
[apps/android/README.md](../apps/android/README.md)), **Notifications** ends with **Get the Android app** and its version; the app, once installed, updates itself from the same place. On an Android phone's browser the same offer shows as one slim row at the bottom of **Home** (× hides it until a newer build); in the app, Home shows a row only when an update is waiting ("App update available · version" with an **Update** button that starts the install; an older app has no button and offers the install itself), and **Notifications** says "Android app <version> · up to date" otherwise. The page you are on is marked. Tap a row, tap outside it, or press Escape, and it closes. The header
stays at the top as the page scrolls, so the Menu is always there. The **See Your AI** name in the
header (and at the top of the column) also leads back to Home.

![The agent list down the left of a wide screen](media/bot-list-desktop.webp)

### Notifications on your phone

**Open in app.** A dashboard link you tap in another app (a chat app, say) opens in the phone's browser, because Android cannot let an app claim web links for a private address of your own. So in an Android phone's browser the page shows a slim bar under the header, **Open this page in the app** with an **Open in app** button, which is a plain link to `seeyourai://open?url=<this page>`. The app opens that page, but only if it is the dashboard it is connected to; any other address, or the link when no dashboard is connected yet, is ignored and the app opens as usual. The × hides the bar for 30 days. It never opens the app by itself, never shows in the app, on a computer or on an iPhone, and if the app is not installed the tap does nothing.

![The Open in app bar on Home in a phone browser](media/open-in-app-phone.webp)

In the Android app (0.5.0 and up), Home offers **Get notified when an agent writes** with **Turn on**
(× hides the offer; **Notifications** always has it). Turned on, an agent's message in web chat shows on your
phone like a text: one conversation per agent, **Reply** right from the notification, **Mark as
read**, and a tap opens that agent's chat. While you have that chat open nothing is notified for it,
and opening it clears its notification. **Notifications** then says where it stands ("On · connected to
<computer>") with **Turn off**.

![Home in the Android app, offering message notifications](media/notify-offer-phone.webp)
![Notifications with message notifications on](media/notify-on-phone.webp)

**Per agent, and what matters.** **Notifications** lists this computer's agents under **Agents that notify you**, one
choice each: **All messages** (the default), **Urgent only** or **Off**. It holds on every device, the app and web
push alike; **Urgent only** lets through just the messages the agent marks urgent. The agent sets that
itself (`priority` on its reply: `urgent` when you must see it now, `low` for what can wait); you
change the setting only from your own signed-in session. In Android's own notification settings
each agent also has its own channel under **Agents** (and an "(urgent)" one you can let through Do Not
Disturb), so sound and Do Not Disturb can be set per agent there too.

![Notifications: a switch for each agent, one on for urgent only, one off](media/notify-per-agent-phone.webp)

**On a watch.** Android passes these notifications to a paired Wear OS watch by itself: one
conversation per agent with a short line, Reply and Mark as read, and a tap on the watch opens the chat
on the phone. A message marked low is silent and does not vibrate the watch. The "Connected to
<computer>" line stays on the phone. (Written to the platform's rules; not yet tried on a real watch.)

**What leaves your network: nothing.** The app keeps one quiet connection to your own computer,
at the address and with the sign-in the dashboard already uses; no push service or anyone else
is involved. Android shows a silent "Connected to <computer>" line while it listens; turn off its
**Connection** category in Android's notification settings to hide it.

**The honest limit:** to save battery, Android (and some phone makers more so) can hold that
connection back while the phone sits idle, so a message can arrive late. **Notifications** offers
**Allow** to let the app run unrestricted, if you want them right away. Only this computer's agents
notify; for another computer's, connect the app to it. Details:
[apps/android/README.md](../apps/android/README.md).

**Only what is written to you.** Every notification, in the app and in a browser, is an agent's own
message to you in one of your chats: its answer, or something it tells you on its own, including
while it works through a schedule. A schedule firing, mail between agents, your own messages and
See Your AI's own notices in a chat ("not delivered yet") never notify.

**In a browser (web push).** On a computer or an iPhone, with the dashboard at its https address,
**Notifications** (under **Settings** in the menu) has **Notify me when an agent writes**: messages arrive even with the page closed, through
the browser's own push service (the start of the message travels encrypted for your browser
alone; the push service only sees that something was sent).
When the dashboard is installed as an app (Chrome's **Install**, or **Add to Home Screen** on an
iPhone), Home offers **Turn on notifications** once; in a plain browser tab nothing asks you, only
the switch on Notifications does when you tap it. Once the browser allows notifications for the dashboard,
that device stays subscribed by itself until you turn it off on **Notifications**. Nothing is shown while
you are reading that agent's chat or are in a call.

### Replies you have not seen

While the dashboard is open in a tab you are not looking at, the tab shows how many agent replies wait:
a count in front of the title ("(3) See Your AI") and on the tab's icon, and on the app badge where
your browser or installed app offers one. It is the same unread count as on Home, per device, and
clears as you read the replies.

**Notifications** has a switch, **Play a sound when an agent replies**, off by default. On, a short quiet sound
plays when a reply arrives while the page is in the background or you are on another chat, at most
once every few seconds, and never during a call. It is a choice for this device only. Browsers keep
sound shut until you have tapped or typed on the page once, so after opening the page, touch it once.
A page that is closed cannot show any of this; that needs push messages, which this does not use.

![Notifications, with the sound switch on](media/reply-sound-phone.webp)

## Signing in

Off by default. `seeyourai auth pin`, then `auth require watch` and `auth require on`,
ask every device but this machine for a PIN, once per browser for 30 days. Other hosts
running seeyourai cannot type one: on each, `seeyourai auth hosts add <the other>`
or their mail is refused, and with `--chat` their chats work too
([what that lets in](SECURITY.md#sign-in)). **Sign-in & devices** in the dashboard shows the state and the
signed-in browsers. Details: [SECURITY](SECURITY.md#sign-in).

### Access levels and Owner

Every signed-in browser has a level. **Chat only** talks to agents. **No Terminal** (the default for an approved device) also runs agents and changes settings. **Full** adds the Terminal, the launch command and secrets. **Owner** decides who gets in. The full list is in [SECURITY](SECURITY.md#sign-in).

- **Make your phone Owner.** Approve it as Owner, or open **Sign-in & devices**, find the device and tap **Make Owner**. You are asked to sign in again first (under 5 minutes old), and the phone must be on the https address. At a terminal: `seeyourai auth owner grant <id>`. Your other Owner devices and your alert channel are told.
- **What Owner can do.** Approve, deny and revoke devices, change levels and the profile, switch the Terminal on or off, turn on remote sign-in, bypass mode and HTTPS-only, and add workers.
- **Owner lasts 30 days.** Then the device signs in again.
- **This Mac's own browser.** Signed in as the owner in this Mac's browser at `localhost`, open **Settings, Sign-in & devices** and press **Add a passkey** (name it if you like). If it says to confirm it is you, sign in again with the PIN or password first. Or, without being signed in: at a terminal on this Mac run `seeyourai auth browser`. Touch ID (or the Mac password) is asked, then it prints a one-time link good for 2 minutes. Open it in this Mac's browser and choose **Add a passkey (Touch ID)**. After that, **Sign in here with Touch ID** works on `localhost` with no terminal.
- **The 12 hour and 5 minute rules at this Mac.** A sign-in made at `localhost` lasts 12 hours. For the first 5 minutes it does everything its level allows. After 5 minutes it only chats, and anything bigger (the Terminal, settings, Owner actions) opens a **Confirm it's you** sheet. Sign in again there (Touch ID, PIN or password) and the action carries on. A Terminal or live view that was already open is not cut off.
- **Take Owner away.** On **Sign-in & devices**, tap **Revoke** on the device, or **Sign out all Owner devices** (`seeyourai auth owner revoke --all`). It takes effect at once and closes that device's open chats and terminals. Your PIN, password and passkeys are untouched, and this Mac's terminal always works, so you cannot lock yourself out.

## Skills

Skills live in `.agents/skills/`; `.claude/skills` is a symlink to it, because Claude
Code reads skills only from `.claude/skills` today. An older agent's real `.claude/skills/`
folder keeps working.

Harness-provided skills (e.g. `restart`) are symlinked into each agent's
`.claude/skills/` at launch (and gitignored), so an agent gets them **plus** its own
skills. An agent's own real skill of the same name always wins.

### Where an agent's skills come from

An agent can load skills from more than one place, and some arrive from your claude.ai
account without you adding them. To see every skill an agent will load and where each one
comes from, run:

```bash
seeyourai skills list --bot <agent>          # add --json for a script
```

Each row is a skill's name, its source, the path of its `SKILL.md` and the one-line
description from that file. The sources, in the order a name clash is settled (the first
copy wins, and the others are marked as shadowed):

1. **built-in**: skills seeyourai links into the agent at launch;
2. **brain**: the agent's own `.claude/skills` and `.agents/skills`, and library skills switched on for it;
3. **shared**: `shared/skills` in a brain that has a shared tier;
4. **user**: `~/.claude/skills`, not counting its `synced/` folder;
5. **synced**: `~/.claude/skills/synced` and `~/.claude/plugins/synced`, the skills and plugins your claude.ai account brings;
6. **plugin**: the installed plugins' skills.

The last line says whether Claude Code's `syncClaudeAiSkills` and `syncClaudeAiPlugins`
are on, off or not set in that agent's effective settings (your `~/.claude/settings.json`,
then the agent's `.claude/settings.json` and `.claude/settings.local.json`). An agent on
Antigravity, Grok or Codex reads only `.agents/skills` (Grok also `.grok/skills`), so it
shows only those. The same list, read-only, is on the agent's **Settings** page under
**Where this agent's skills come from**. Only those folders are read, never the rest of your home folder.

### Which skills get used, and tidying the unused ones

For a Claude Code agent the dashboard counts skill use, with no model and nothing per turn.
Every 10 minutes it reads what is new in the agent's transcripts (and its sub-agents') and counts two things: a
`Skill` tool call, and a Read of a path ending in `/<skill>/SKILL.md`. The counts are
appended by day to `<seeyourai home>/data/<agent>/skill-usage.jsonl` (with a byte offset
per transcript in `skill-usage-state.json`, so nothing is counted twice; a pass reads at
most 8 MB). Claude Code deletes transcripts after about 30 days, which is why the counts
are kept. Codex, Grok and Antigravity agents are not counted yet.

Each skill on the agent's **Settings** page, and in `seeyourai skills list --bot <agent> --json`
(`lastUsed`, `uses30d`), shows when it was last used and how often in the last 30 days.

```bash
seeyourai skills archive --bot <agent> <skill>   # move one of its OWN skills aside
seeyourai skills restore --bot <agent> <skill>   # move it back
seeyourai skills tidy --bot <agent> --dry-run    # list its own skills unused for 30 days
seeyourai skills tidy --bot <agent>              # archive them
```

Only a skill that is a real folder in the agent's own `.agents/skills` can be archived.
Linked skills (built-in and library ones), and anything shared, from your user folder,
synced or from a plugin, are refused. Archive moves the folder to
`.agents/skills-archived/<name>`; nothing is ever deleted, and the skill stops loading when
the agent next starts. `tidy` skips a skill written, or restored, less than 30 days ago, and says "not
enough data yet" until the counts cover 30 days. It is a command you run; nothing runs it
on a schedule.

### Agents write and patch their own skills

Off by default. The agent does the work itself, as a nightly schedule you add:

```bash
seeyourai schedules add <agent> --title "Skill pass" --cron "30 3 * * *" --prompt "Run the skill pass in the seeyourai skill's references/skill-writing.md."
```

Each night it looks at its recent work. A kind of task done 3 or more times with no skill
covering it gets a new skill, and a skill it had to correct gets a patch. It uses three commands (you can run them too):

```bash
seeyourai skills new --bot <agent> <skill> --description "<when to use it>" --file draft.md
seeyourai skills patch --bot <agent> <skill> --file fixed.md   # keeps the old version
seeyourai skills history --bot <agent> <skill>
```

A new skill is written to the agent's own `.agents/skills/<skill>/SKILL.md` with `origin: agent` and
`written: <day>` in its frontmatter (a patch adds `patched: <day>`). Before a patch, the old `SKILL.md` is copied to
`.agents/skills-archived/.history/<skill>/<time>/`. Nothing is ever deleted, nothing outside the agent's own
`.agents/skills` is written, and links (built-in, library) are refused. The skill loads when the agent next starts.
Such skills show an "agent-written" badge on **Settings** and a line in `seeyourai skills list --bot <agent>`.
Remove the schedule to switch the pass off.

## Updating the harness

```bash
seeyourai update
```
In a binary install (the one-line install) it installs the latest release's binary,
checked against the release's checksums, and restarts the dashboard service if it runs
that binary. In a checkout it checks the new code in a temporary worktree, then fast-forwards the checkout, restarts
the dashboard (if its service runs this checkout) and rolls back if the dashboard does not
come back on the new commit; there, `--latest` (the newest `vYYYY.M.N` tag, never a beta)
or a tag goes to a release instead, detached, and never backwards without `--force`.
Details for both: [INSTALL](INSTALL.md#update). The dashboard's Computers page has the same
as an Update button, and so does **Home**: when a newer release exists, this computer's
heading gets a line, "Update available: 2026.12.14 → 2026.12.15", with an **Update** button
(tap it, then tap **Update now?**; there is no pop-up). The page says "Updating…" while the
dashboard restarts, waits for it to come back, says "Updated to …" and reloads the page by itself. A computer on an
older release than another shows the same line with a link that opens *its own* dashboard: one
computer never updates another. Agents are not restarted: each picks the new code up on its next
restart (`seeyourai agent restart <agent>`).

Which version does an agent run? Its watchdog writes `started-from.json` in the agent's `.watchdog/`
folder when it starts: the version, whether it is the installed binary or a source checkout, the
path of that binary or checkout, and the start time (nothing else). When that version differs
from the one the computer's dashboard runs now, the agent's **Settings** page says, quietly,
"Running 2026.12.20; restart to use 2026.12.22" (for an agent on another computer, its page says it
under the title, compared with that computer's own version). Nothing is said when the versions match,
or when an agent's watchdog is older than this feature and wrote no record: not knowing is never
shown as a mismatch. `GET /api/bots`, `/api/fleet` and `/api/identity` (so `/api/peers`) carry
`startedVersion` and `startedKind` (`binary` or `source`) per agent. The path, `startedPath`, is only
in `/api/bots` and `/api/fleet` for this computer's own signed-in pages: never in `/api/peers`
or `/api/identity`, never for another computer asking with `?local=1`, never for a device without full access.

Opt into automatic updates per agent with `SEEYOURAI_AUTO_UPDATE=notify|latest` in its
declaration (default `off`). On an applied update the watchdog re-execs itself so
it never runs half-rewritten code.

## Advanced: pin a version inside an agent's repo

To make one agent self-contained, add seeyourai to its repo as a git submodule at
`.harness/` and set `SEEYOURAI_DIR=<agent>/.harness`. Update it by bumping the submodule and
committing. Most agents don't need this: they use the shared install and their own `.env`.
