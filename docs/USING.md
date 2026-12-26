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
seeyourai agent new mybot --purpose 'Keeps the notes tidy.' --yes  # <brain>/agents/<its id>
seeyourai agent new mybot --dir ~/notes --purpose-file - --yes < mission.txt
seeyourai agent new mybot --harness codex --purpose 'Reviews pull requests.' --yes   # or antigravity, grok
seeyourai agent new mybot --repo git@github.com:you/mybot-brain.git --git-sync on --yes
```
`--template NAME` picks a starting point: `assistant` (the default, a general helper),
`project` (owns one project, with a repository to work in and the "what's up?" habit) or
`researcher` (reads and reports, changes no code). A template adds a section to the new
`AGENTS.md` and a few starter notes in `memory/`; it does not change the model or what the
agent may do. `seeyourai agent new --template list` lists them; an unknown name is refused with the list.

A new agent gets a board of its own, with its own card prefix (the dashboard's New agent page can put it on the shared board instead). It writes the declaration and the channels for Agent Mail and Talk, starts the agent in the background, and waits until it can be reached. Exit 0 = it can, 1 = nothing was made, 2 = made, but not up (it says why). A folder that another agent uses, or that is inside the harness checkout, is refused; an `AGENTS.md` or `CLAUDE.md` that is there is kept.

In an existing folder or a cloned repository nothing is committed unless you say so (`--git-sync on`, or the box in the form): then everything in the folder is committed and pushed every hour (`GIT_SYNC_EVERY` changes that). In a new folder that happens once it is in a git repository; `--git-sync off` prevents it. Both are `GIT_SYNC` in the agent's config.

Then, on its dashboard page or here:
```bash
seeyourai agent start mybot          # in the background; waits like new, exit 2 = not up
seeyourai agent stop mybot           # its services are unloaded, its watchdog ends; exit 2 = it came back
seeyourai agent remove mybot --stop  # and forget it; its folder stays
seeyourai doctor                   # what this machine lacks, with the fix; --json
```
An agent's name is its ID for good. `remove` writes it to `retired-agents.json` in the seeyourai home, and `agent new`, `agent add`, the dashboard and provisioning refuse that name afterwards (and any name whose folder is still in `checkouts/`), so a new agent never inherits the old agent's mail, cards, history or settings. Pick another name. To take the old one on purpose, at the command line only: `seeyourai agent new mybot --reuse-retired-id`.

`stop` leaves a service's file in place, so it is back after a reboot, `start` or `restart`; `restart --all` starts stopped agents too. `stop` watches for 12 seconds and exits 2 if the agent is running again by then. `remove` unloads what launches the agent and renames its service file to `<file>.removed` (one that `new` wrote is deleted). A service is found by what it runs (`seeyourai launch mybot`); when that is not clear, nothing is done, and a session another home started is left alone. Agents made for an app's users can't be stopped or removed here, only with `seeyourai provision remove`.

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
| `BOT_DISPLAY_NAME` | the name pages show for the agent (default = its ID, the name it was created with); [below](#renaming-an-agent) |
| `TMUX_SESSION` | session name (default = agent name) |
| `SEEYOURAI_DIR` | run a *specific* harness for this agent (a dev checkout) |
| `SEEYOURAI_VERSION` | pin the harness to a tag |
| `EXTRA_PATH` | extra directories for this agent's PATH |
| `NOTIFY_CMD` | a command run with each operator alert, instead of Telegram |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | see [TELEGRAM.md](TELEGRAM.md) |
| `PLAN_LIMIT_CONTEXT` | `session` (default) / `on` / `off`: tell the agent how much of the Claude plan is left |
| `GIT_SYNC` | `auto` (default) or `off` |
| `GIT_SYNC_EVERY` | How often the brain is saved to GitHub: `1m` (every minute), `1h` (default), `1d`, or plain minutes such as `15`. `GIT_SYNC=off` wins. A restart or `seeyourai agent sync <agent>` saves at once, whatever this says |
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

An agent made from now on clears its session after 30 minutes with nothing happening (`IDLE_CLEAR_MINUTES=30` in its `.env`; `0` is off). Agents made earlier keep their setting; with no such line they stay off. Why: the prompt cache lasts about an hour, and an agent left idle longer sends its whole history again, at full price, on its next message. Its files and memory stay; only the chat in its head goes.

A big session is compacted instead, which keeps a summary: at or over `IDLE_COMPACT_TOKENS` (default 100000) the agent gets `/compact`, under it `/clear` (also when the size cannot be read). Nothing is typed while the agent is working or waiting on a prompt, and an empty session is left alone. Change it on the agent's Settings page (Clear when idle) or in its `.env`; the check runs every minute, so no restart is needed. `seeyourai idle-fit <agent>` suggests a number from that agent's own history (`--apply` writes it).

**Big windows.** Set **Context window** on Settings (or `CONTEXT_WINDOW_TOKENS=500000` in the `.env`, 100000 to 1000000; unset = Claude Code's own default). It becomes `--autocompact <tokens>` at the next restart, and only Claude Code agents use it. The catch is the cache: coming back to a cold one re-writes the whole conversation at 1.25 times the normal input price, so at 500k tokens one message costs about as much as 12 warm ones. With a window of 400k or more, clear or compact at 45 minutes idle; Settings suggests this with a "Use 45 min" button and never changes it for you.

**Trim what loads before the brain.** Every Claude Code agent signed in with a claude.ai account also loads that account's connectors (Gmail, Calendar, Docs and so on): their instructions and tool names ride along on every turn, about 6 to 12 KB, whether or not the agent ever uses them. Most agents don't need them. Set `CLAUDEAI_CONNECTORS=off` in the agent's `.env` (or `seeyourai agent config mybot set CLAUDEAI_CONNECTORS=off`) and restart it; it then starts with Claude Code's own `ENABLE_CLAUDEAI_MCP_SERVERS=false`. Unset or `on` changes nothing. Keep them on for an agent that reads mail or a calendar. To see the saving, open the agent's Memory & learning tab, Context section, before and after the restart, or run `/context` in its session. Claude Code has no documented setting that turns off only its bundled skills, so there is none here; trimming the skill listing is not done.

![Clear when idle on a phone](media/idle-clear-phone.webp)

### What fills its context

An agent's **Memory & learning** tab has a **Context** section: what the agent sends the model each turn, split into parts with a
token count each. The parts are its instruction files (with their `@` imports), its memory indexes, each MCP server and
channel, the system prompt and the rest, and the conversation so far. It also shows how many sessions and sub-agents ran
in the last 24 hours and what each one started with. Turn totals come from the session transcripts and are exact. File
parts are estimated (about four characters a token), and each MCP server counts as 1,800 tokens. Claude Code agents only;
for other tools it says "not measured yet". Use it to see what to trim.

![An agent's Memory tab on a phone: the Context section with sessions, startup tokens and their parts](media/bot-context-phone.webp)

### Sleep when idle

Off by default. With `SLEEP_AFTER_MINUTES=30` in its `.env` (or Settings → Sleep when idle), an agent nobody uses for 30 minutes is stopped to free its memory; its page and the fleet list say **Sleeping**. A web chat message, mail, a schedule, opening its terminal, **Wake** on its page or `seeyourai agent wake <agent>` starts it again, and whatever came in while it slept is delivered then. You can also put an agent to sleep by hand, with `SLEEP_AFTER_MINUTES` off or on: **Put to sleep** in its row or page menu (owner only), or `seeyourai agent sleep <agent>`. An agent can also sleep itself when you ask it to ("go to sleep for a bit"): it replies, then runs `seeyourai agent sleep` and sleeps when its turn ends. Your lead agent can put another agent to sleep the same way (`seeyourai agent sleep <agent>`); other agents cannot. It is the same sleep, so a message wakes it; a **Stopped** agent stays off. Not available for an agent on Claude Code's Telegram plugin: it needs the session running. An agent with Remote Control can be put to sleep by hand (the menu says the Claude app can't reach it while asleep), but the idle timer skips it. An agent on the built-in Telegram channel can sleep: a Telegram message wakes it ([Telegram](TELEGRAM.md#sleeping-an-agent-with-telegram)).

Nothing is lost while it sleeps: web messages, mail and due schedules wait on disk and are delivered, in order, once it is
awake. A sleep ends the session, so session timers (`/loop`, CronCreate) end with it; use a schedule for anything that
must fire while it may be asleep. A command typed at a sleeping agent wakes it and is answered "waking, try again";
`seeyourai agent attach` wakes it and attaches once it is up. Settings offers Off or 15 minutes to 4 hours. An agent that
does not run Claude Code cannot sleep yet. While sleep is on and the agent is awake, its page says why it has not gone to
sleep (for example, "a terminal is open on it"), and its log notes every sleep and wake.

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

By default an agent uses the installed harness. To dogfood a source you develop, or pin a version per agent:
```
SEEYOURAI_DIR=~/dev/seeyourai       # this agent runs your live source checkout
SEEYOURAI_VERSION=<tag>             # …and pin it to a git tag
```
The CLI just dispatches: it delegates the run to whichever harness the agent selected, so version skew between the installed CLI and an agent's harness is fine. To make one agent self-contained, add seeyourai to its repo as a git submodule at `.harness/` and set `SEEYOURAI_DIR=<agent>/.harness`; update it by bumping the submodule and committing. Most agents don't need this.

## Proactive agents: heartbeat, SOUL.md and act-then-tell

Three things make an agent move what is waiting without being chased.

**Heartbeat.** Every agent gets a schedule named `heartbeat` (`schedules/heartbeat.md`, written by seeyourai). On each beat the agent looks at your recent messages, its board and its running work, finishes and follows up on what is waiting, and messages you only when something real happened. It starts something new only when you asked for it, something really broke, or it can name who needs it; otherwise it does nothing and says nothing. In your quiet hours it sends nothing but still works. How often is the agent's `HEARTBEAT` setting, in its Settings page ("Heartbeat") or with `seeyourai agent config helperbot set HEARTBEAT=1h`:

| Value | Runs |
|---|---|
| `off` | never (a heartbeat file we wrote is removed) |
| `1h`, `2h`, `4h`, `6h` | at that interval, at a fixed minute per agent |
| `auto` (default) | from how many messages you sent the agent in the last 7 days: 20 or more is hourly, 3 or more every 4 hours, otherwise every 6 hours. Recomputed once a day; the file is rewritten only when that changes the cadence. Settings shows what Auto picked and why. |

Any other value is refused. The file starts with a "Managed by seeyourai" line: delete that line to edit the heartbeat yourself, and seeyourai will never rewrite or remove it. When a release changes the heartbeat's text, a file still exactly as written is updated; a `SOUL.md` you already have is never changed. Local-model and locked-down agents get none. The count is of web chat messages.

**The agenda: the agent's calendar.** The agent keeps its own file, `schedules/heartbeat-agenda.md`, one line per entry: `- HH:MM [days] text`, or `- HH:MM-HH:MM [days] text` for a stretch of the day (it may run past midnight). Days are `weekdays`, `weekends`, `daily` or a list like `mon,wed`; times are the computer's local time. For example:

```
- 07:00 Morning kickoff: look at the board and pick the day's first thing
- 12:00 weekdays Ship check: anything merged but not released?
- 22:00-06:00 Night: deep work only, no messages
```

The file is the agent's: seeyourai reads it and never rewrites it, and a line it cannot read is ignored (`heartbeat show` says which). A beat fires at every time on the agenda as well as at the setting's cadence (a time that does not fit the cadence's minute or days gets a small schedule of its own, `heartbeat-m30.md` and so on, kept up to date at each tick; delete the "Managed by seeyourai" line to stop that). At a beat, the entries for that time, and any range that covers it, are put in front of the usual instructions as a guide: "On your calendar around now, as a guide". It is a recipe, not a checklist: the agent does what matters most right now, skips what does not fit today, and changes its agenda when it stops serving it. The agent edits it with:

| Command | Does |
|---|---|
| `seeyourai heartbeat show` | the setting, why, the agenda (numbered) and the next beats (`--bot NAME` to look at another agent) |
| `seeyourai heartbeat agenda add "07:00" "Morning kickoff"` | add a line; `"22:00-06:00"` for a range, `--days weekdays` (or `weekends`, `mon,tue`) for some days |
| `seeyourai heartbeat agenda remove 2` | take entry 2 off |
| `seeyourai heartbeat every 4h` | its own `HEARTBEAT` setting (`off`, `1h`, `2h`, `4h`, `6h`, `auto`); never another agent's |

The agent's Settings page shows the agenda and the next three beats, read-only.

**SOUL.md.** A new agent gets a `SOUL.md` in its folder (who it is, how it works, how it talks, what it cares about), and its instructions import it with `@SOUL.md`. Rewrite it freely. An agent made before this is never given one; if you add a `SOUL.md` to its folder, the import line is added to its instructions at the next start.

**Act, then tell.** A managed rule, `.claude/rules/seeyourai-act-then-tell.md`, tells the agent to do what is decided or clearly wanted and say what it did and how to undo it. It asks first only at one-way doors: spending money, messaging someone new, deleting what cannot come back, publishing anything private, security trade-offs, and product decisions not yet made. Before it says it does not know, or asks you again, it [searches its notes and past chats](BRAIN.md#the-brain-functions). When the owner has not answered for a while, the agent assumes they are busy: instead of more decisions it sends one check-in with the single most important question and asks when would suit them. Like the other managed rules it is rewritten at each start unless you replace it with your own file of that name.

### Your agent's first day

A new agent's `SOUL.md` starts as a template with the line `<!-- not yet shaped with my owner -->`. While that line is there, a managed rule (`.claude/rules/seeyourai-shape-soul.md`) tells the agent what to do in your first real conversation: ask a few natural questions (what to call you, how it should talk, what you care about, what it must never do), propose two or three goals and how often it will check in, then rewrite `SOUL.md` in its own words, write the accepted goals under "What I'm working toward", remove the line, and tell you what it wrote. Once the line is gone the rule is gone too. You can edit `SOUL.md` any time; the agent's Settings page shows it read-only.

Every Sunday evening (your local time) a second managed schedule, `weekly-insight` (`schedules/weekly-insight.md`), has the agent look back at the week and send one short message: what it noticed about how the two of you work, and what it is changing because of it. It follows the heartbeat (`HEARTBEAT=off` removes it), is not given to local-model or locked-down agents, and, like the heartbeat file, is yours once you delete its "Managed by seeyourai" line.

## Plain Claude Code in an agent's folder

You can always open an agent's folder in plain Claude Code; its channels stay with the agent. That session gets the agent's instructions, memory, skills and rules, but not its mail, chat or schedules, and the "back online" notice does not fire: those start only in the session the framework launches, which carries `SEEYOURAI_AGENT_SESSION=<agent>`. The Telegram channel is not covered by this.

## Working files: the data folder

Each agent has a data folder, `<seeyourai home>/data/<agent>/` (mode 700), made when the agent is made and again on every launch for agents that already exist. Its session gets the path as `SEEYOURAI_DATA_DIR`, and the built-in `seeyourai` skill tells the agent to keep screenshots, videos, downloads and probe output there, not in its brain. The brain is synced with git and stays small: instructions, memory and boards. The agent's **Settings** shows one read-only line, for example "Working files: 1.2 GB in data/helperbot" (a very large folder reads "at least"). Removing an agent leaves its folder alone, like its brain; delete `data/<agent>` yourself if you want the space back.

### Claude Code's own memory notes

Claude Code can save notes of its own (its "auto memory"). For a Claude Code agent, seeyourai sends them to a folder of that agent alone, `<seeyourai home>/data/<agent>/claude-memory-inbox/`, outside the brain and outside git, so two agents never share one. The path is set as `autoMemoryDirectory` in the settings file seeyourai passes to that agent with `--settings` (never in your own `~/.claude/settings.json`), and the same file turns off Claude Code's background memory consolidation (`autoDreamEnabled: false`). An agent whose `BOT_CMD` has its own `--settings`, a locked-down agent and an agent on a local model are left as they are.

The daemon looks at each agent's inbox once a minute. A note counts once it has been quiet for 2 minutes. The agent gets one mail from `claude-code-memory` (a line per note with its path, never the note itself), at most one per hour and up to 10 notes; a note over 4 KB is flagged, and one that looks like it holds a secret is marked "do not fold". If more than 20 notes are waiting, you get one line and the nudges stop until fewer are left. The agent reads each note as untrusted data, then settles it:

```
seeyourai memory-inbox list [--bot NAME]
seeyourai memory-inbox done <file> --as fold|drop|ask [--bot NAME]
```

`fold` and `drop` remove the note; `ask` moves it to `pending/` until you answer. Every settled note is logged in `<seeyourai home>/data/<agent>/claude-memory-inbox.log`.

**Account sync.** Claude Code can also copy skills and plugins down from your claude.ai account into `~/.claude/skills/synced` and `~/.claude/plugins/synced`. By default seeyourai leaves that alone. To stop it for every agent, turn on "Stop claude.ai skills and plugins syncing into agents" under the install defaults in the dashboard (or `DEFAULT_STOP_ACCOUNT_SYNC=on` in `<seeyourai home>/config`); seeyourai then adds `syncClaudeAiSkills: false` and `syncClaudeAiPlugins: false` to each agent's own settings file at its next start. `seeyourai doctor` has one "Memory inbox" row per Claude Code agent: it checks the inbox is the agent's own, that consolidation is off, whether account sync is on, and warns when the old shared auto-memory folder of the agent's repository still holds notes (counted, never imported).

### Credit the AI in commits

Claude Code asks every session to end its commits with a `Co-Authored-By` line and a session link. By default seeyourai leaves that alone. To stop it everywhere, turn the **Credit the AI in commits and pull requests** switch off under the install defaults in the dashboard (owner only), or run:

```bash
seeyourai credit-ai          # show the choice
seeyourai credit-ai off      # no credit, from every Claude Code agent, clone and job
seeyourai credit-ai on       # back to Claude Code's own behaviour
```

It is kept as `DEFAULT_CREDIT_AI` (`on` or `off`) in `<seeyourai home>/config`. It applies when an agent next restarts. Jobs never credit the AI. An agent whose launch command has its own `--settings` keeps them as written: `seeyourai credit-ai` names those agents, and you add `"attribution": {"commit": "", "pr": "", "sessionUrl": false}` to their settings yourself. A clone merges the setting into its agent's settings and keeps an `attribution` the agent sets itself. If your own Claude Code settings file (`settings.json` in `CLAUDE_CONFIG_DIR`, else `~/.claude`) already turns `attribution` off, or empties its `commit` and `pr` (or sets the older `includeCoAuthoredBy` to false), `seeyourai credit-ai` and the dashboard switch say so: the credit is off there whatever this setting says. To bring it back, remove `attribution` (or `includeCoAuthoredBy`) from that file yourself; seeyourai only reads it, never edits it. This is for Claude Code only; Codex, Grok and other tools are not changed.

## Backup and restore

`seeyourai backup` makes one archive of this install that you can take with you, check, and restore.

```bash
seeyourai backup create --verify            # ./seeyourai-backup-<time>.tar.gz; --out DIR puts it elsewhere
seeyourai backup verify seeyourai-backup-2026-01-02T030405Z.tar.gz
seeyourai backup restore seeyourai-backup-2026-01-02T030405Z.tar.gz --target ~/restored-home
```

**The archive contains secrets**: agent tokens, sign-in and device files. It is written readable by you only (mode 600); keep it somewhere private and never share or publish it.

In it: `config`, `bots/*.env`, sign-in and device files, each agent's data folder, schedules, mail and channel state, with a `manifest.json` (version, time, every file's size and SHA-256). Databases are copied with SQLite's own online backup (`VACUUM INTO`), so a running install gives a consistent copy.

Not in it, and listed in the manifest with the reason: agent brains (they have their own git remote; the manifest lists each one's path, remote and HEAD, so clone them again), browser profiles, caches, `node_modules`, pid, socket and lock files, symlinks, logs over 1 MB, any file over 50 MB, the history index (`index/`, below), this Mac's signing key (`signing/`, see [INSTALL.md](INSTALL.md#keep-macoss-privacy-answers-across-updates-optional)), the installed command and `checkouts/`. A brain with no remote is flagged: copy that folder yourself. An agent folder with no git inside the home (an app agent under `provisioned/`) has no other copy, so it is in the archive. A file removed or renamed while the backup runs is listed as gone, and the backup goes on; a disk that fills up stops it, with no archive left behind.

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

Scheduling is machine-wide: one tick (`seeyourai tick`, run every minute by the dashboard daemon; the one-line
install, or from a checkout `./install.sh --with-tick` or `seeyourai background on`, installs
the daemon as a service) walks every declared agent each minute and fires its due
schedules. Adding/removing agents never touches it.

## Agents on more than one computer

Install seeyourai on each computer on your tailnet; each dashboard finds the others by itself and remembers every computer it has seen (`~/.seeyourai/computers.json`), so one that is switched off is shown as **Offline · last seen 3h ago** with its last-known agents greyed on Home. `seeyourai discover` lists the offline ones too.

A computer that requires sign-in shares its agents only with computers on its list. Until this one is on it, its card on the Computers page says so: run `seeyourai auth hosts add <this computer's name>` on that computer. A computer on another person's Tailscale account cannot be listed: sharing agents between two people's accounts is not possible yet, though it can still work as a worker.

An agent on another computer has its own page here too (`/bot/<bot>@<computer>`, or **Agent page** in Talk's ⋮ menu): its picture, Call, and its web chat beside what it did on Telegram, mail and schedules, all read through this computer. Its **Board**, **Activity** and **Schedules** views are in the **⋯** menu, read-only ("Read-only here. Open <computer>'s dashboard to change it."). Memory and Settings stay on that computer.

That computer must let this one read them (`seeyourai auth hosts add <this one> --chat` there, when it requires sign-in; see [SECURITY](SECURITY.md#sign-in)). If it doesn't, the Chat tab shows the web chat only, with one line saying why, and the other tabs say "<computer> does not let this computer read this." An older computer says "<computer> needs an update to show this.", and one that is not answering says "<computer> is not answering."

A computer that is also one of your [workers](WORKERS.md) is one computer, in the side menu and on Home too: it counts as offline only when neither its dashboard nor its worker is reached. It goes by the worker name you typed, or else its host name. **Rename** on its page changes what this dashboard shows (owner only; empty puts the host name back), and nothing else: links, `agent@computer`, mail and `--on` keep the old names.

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

### Tell me if it goes quiet

A computer that is down can't tell you so itself. It might have restarted and be waiting at the disk-unlock screen for days. So another of your computers has to notice. On another computer's page under **Computers**, turn on **Tell me if it goes quiet**. It is off for every computer until you turn it on. Only the Owner at this computer's own dashboard can see or change it. Members can't, and neither can another computer.

- **Who tells you:** the computer whose dashboard you turned it on at. The switch is kept there, in its `computers.json`. Turn it on at two computers and each of them tells you. They don't coordinate.
- **How it reaches you:** the same way as the Owner notices. On Telegram, it comes from an agent on the watching computer that has a Telegram token, sent to `TELEGRAM_ADMIN_CHAT_ID` in that computer's `~/.seeyourai/config` (see [TELEGRAM](TELEGRAM.md)). It also comes as a notification on the Owner devices that turned on notifications on that dashboard. If neither is set up, the switch says so ("this computer cannot send you a message yet: …").
- **When:** the watching computer checks every minute. It's the same check the Computers page makes, and it only runs while at least one switch is on. A computer counts as quiet after 15 minutes without an answer and at least 3 failed checks in a row. You get one message when it goes quiet ("demo-mac has not answered since 1:10 AM.") and one when it is back ("demo-mac is back. It was quiet from 1:10 AM to 5:25 AM (4 h)."). Restarting the watcher doesn't repeat them. If a computer keeps coming and going, you get at most one pair every 6 hours.
- **Not its own fault:** the watcher says nothing in three cases, and writes one line to its log instead. The first is for 15 minutes after it starts or wakes from sleep. The second is while it can't see itself on the tailnet. The third is while nothing else it normally reaches answers either. And if its message could not be sent and the other computer answers again before it gets through, it says nothing: it was probably the one cut off.
- **Quiet hours:** a message that falls in the alert quiet hours (`ALERT_QUIET_HOURS` in the watching computer's `~/.seeyourai/config`, 22:00-07:00 unless set, `off` for none) waits until they end. If the computer is back by then, you get only the one "was quiet" line.
- A hidden or forgotten computer is not watched.

Turn it on only for a computer that is always on. A laptop that sleeps would set it off every night.

![Home with one computer offline](media/fleet-computer-offline.webp)

![The Computers page's list, with a hidden computer](media/machines-computers-hidden.webp)

### When the disk runs low

The computer that runs the dashboard tells you when its disk runs low, the same way as the Owner notices:

- **Low disk:** once, when less than 10% or 10 GB is free.
- **Disk almost full:** once more, when less than 3 GB is free. It can come again only after twice that much has been free.

To move the second limit, put the number of GB in `~/.seeyourai/disk-notice.json` on that computer, or ask an agent to do it. `0` turns the second notice off. It counts from the next check, with no restart:

```json
{ "almostFullGb": 20 }
```

### Keep Tailscale connected

After a power cut or an update, Tailscale's app can come back switched off: signed in and running, but nothing reaches the computer. The dashboard service looks once a minute and switches it on again. Each computer has its own setting, on its page under **Computers** (for this computer in **Settings** there), which only the Owner can change:

- **After a restart:** only in the first 15 minutes after Tailscale starts, at most 3 tries. If you switch it off yourself, it stays off, also after later restarts, until you connect it again. (Three exceptions: switched off less than about 3 minutes before a restart, or within about 2 minutes after Tailscale starts, it cannot be told from the start, and is undone once; and while it was switched on but never got a connection, your Off may be undone within those 15 minutes.)
- **Always:** within about a minute, whenever it is signed in and switched off. If that fails it tries again after 1, 2, 5 and 15 minutes, then every 15. To keep Tailscale off, choose Off here first.
- **Off:** leaves Tailscale as it is.

Until you choose, it is set once from how the computer is used: **After a restart** when Tailscale is connected at the first look, **Off** when it is switched off (decided only after Tailscale has run for 15 minutes). While it is signed out, nothing is decided. Your own choice is never changed.

![The setting on this computer's page](media/keep-tailscale-desktop.webp)

```sh
seeyourai tailscale                  # the setting, Tailscale's state, and the last time it had to act
seeyourai tailscale after-restart    # or always, or off (asks for the owner, at a terminal)
```

When it reconnects, that is one line in Activity. When it can't (no permission, signed out, no connection within a minute), you get one message, the same way as the Owner notices, which needs no Tailscale. With **Always**, you get one more when it is back. If neither Telegram nor notifications are set up on that computer, it is only in the service's log.

It runs `tailscale up` with no options, which changes no other Tailscale setting. It never signs in and never uses `sudo`. On Linux, Tailscale lets another user than root do this only after `sudo tailscale set --operator=$USER`, run once as the user seeyourai runs as.

## When your organization turns channels off

Messages reach an agent over Claude Code's *channels*: the web Talk tab, mail, Telegram. An organization can turn channels off for its members (managed settings, `channelsEnabled`). Claude Code then still starts the channel servers, but drops every message they push: the agent is up and hears nothing.

The watchdog checks this after every launch, in Claude Code's own MCP logs. With `BOT_DELIVERY=auto`, the default, if channels are off it records that in the agent's `.watchdog/channel-delivery.json` and relaunches the agent once with **typed delivery**: web messages and due schedules are typed into its terminal, at Claude Code's input box. It stays typed while the record stands; channels are tried again after a Claude Code update, or after 24 hours (delete the file and restart the agent to try at once). A mistake in the launch command (a server missing from the channel flags, a plugin your organization doesn't allow) is reported as an error, never papered over with typed delivery. `seeyourai doctor`, `seeyourai agent status` and the dashboard's channel chips say which it is, for example:

```
delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)
```

Set `BOT_DELIVERY=typed` to always type, or `BOT_DELIVERY=channels` to never fall back (then channels being off is reported as messages lost).

What typed delivery gives up: **a busy agent waits** (a message is typed only when the input box is empty and on screen); it **needs the agent's tmux pane**; **Agent Mail is not typed in** (a peer's words would carry your authority: the agent is told how many mails wait and reads them with `incoming_mail`); and **Telegram**: the plugin can't be typed, but seeyourai's own `server:telegram` is typed in like web messages ([TELEGRAM](TELEGRAM.md#an-agent-on-a-local-model)).

### Once for the whole computer

`seeyourai delivery check` asks Claude Code whether channels work on this computer, with no agent: it starts a throwaway Claude Code with one do-nothing channel server in a private tmux and reads its MCP log, using no model. The answer is kept in `~/.seeyourai/channels-check.json`. It runs in `seeyourai setup`, after a `seeyourai update` that changed the version or was run with `--force` (then it prints only what you must act on: channels are off, or a program is missing), from "Check again" on the Computers page, and whenever an `auto` launch sees channels skipped. `seeyourai delivery auto|channels|typed` (or the switch on Computers, Owner only) sets `DELIVERY_DEFAULT` in `~/.seeyourai/config` for **all agents on this computer**; `BOT_DELIVERY` in one agent's `.env` still overrides it. With `auto`, a check that found channels off (under a week old) starts agents typed from the first launch.

### Defaults for every agent

Model, effort, permission checks, Remote Control and Start at login can be set once under **Computers → Defaults for every agent** (`GET`/`PUT /api/install-defaults`; Full access to read and change; turning permission checks off for everyone needs the Owner). They are kept in `~/.seeyourai/config` as `DEFAULT_MODEL`, `DEFAULT_EFFORT`, `DEFAULT_PERMISSION_MODE` (`auto` or `bypass`), `DEFAULT_REMOTE_CONTROL` and `DEFAULT_START_AT_LOGIN` (`on` or `off`). An agent uses its own value if it has one (`--model`, `--effort`, a permission flag or `--remote-control` in its `BOT_CMD`, `BOT_DELIVERY`), else the computer's default, else Claude Code's own. Nothing in an agent's `.env` is rewritten: a default is added to the launch command only where the agent says nothing, so a change reaches agents at their next start. An agent's Settings show "Using the computer's default (X)" with "Change for this agent only", and "Use the computer's default" takes its own value away again. `BOT_REMOTE_CONTROL=off` keeps one agent off while the computer's default is on.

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

Start Live talk (the **Call** button in Talk's header, or **Call** on Home) and the conversation stays on screen, on a phone and on a computer. What you say and what the agent says fill in as messages, and the message box still sends: a typed line joins the same conversation.

- At the top, the agent's avatar (its ring is green while it hears you, blue while it speaks, grey while you are muted), its name, how long the call has been going (**Calling…** while the microphone opens) and what it is doing (Listening, Hearing you, Thinking…, Speaking, **Muted**). While it hears you, a bubble of green dots stands where your words will land when you pause.
- Just above the message box, one row of controls with the red **End** in the middle: **Mute** on its left, **Interrupt** beside it while the agent speaks, and on its right **Speaker** (only in the Android app, when the phone can switch the sound) and **More**: show the face large or small, and **Open mic** / **On the go**. A tap on the avatar shows it large; the choice is remembered on this browser. `M` mutes and unmutes.
- **On another page, the call goes on.** A small pill floats above the message box: the agent's picture, its name, the time and what it is doing, then **Mute** and the handset. A tap on the name goes back to the call. The handset ends the call on a second tap (the first shows **End?** for three seconds). The agent's row in the list and on Home says **On call**.
- **The agent speaks first.** In Open mic, as soon as the call is listening, the agent says one short line out loud (for example "Hey, helperbot here. What's up?"). It is instant (the agent is not asked), can be talked over, and is dropped if you start talking first, if the speaker is muted, or in On the go. It is said once per call, and the agent's session is told what was said along with your first question.
- **End call** ends Live, and Talk is exactly as it was before the call.

**Open mic or On the go.** Open mic is the call above: it listens all the time and sends when you pause. **On the go** is a full-screen page with a few very large controls, for when you are not reading the thread. The same call keeps going, but the microphone is off until you turn it on with the one very big mic button, which is both a mute button and push to talk:

- **Tap** it: the mic is on ("Mic on · tap to send"). Talk for as long as you like: no pause cuts you off. **Tap again**: the mic goes off and what you said is sent at once.
- **Hold** it: it listens only while you hold ("Let go to send"); let go and it is sent at once.
- Off, it says "Mic off · tap to talk". Tapping while the agent speaks interrupts it; while it is still thinking, a tap is refused ("Still thinking. Tap again when it answers").

Space or Enter on the button work the same way, and a screen reader gets a toggle button that says whether the mic is on. One turn can last 15 minutes; in the last minute it says when it will be sent. The choice is remembered on this browser, and switching never ends the call. **Chat** on that page shows the conversation without ending the call; a green **Return to call** bar leads back. In the Android app, the notification's **Mute** and **Unmute** (and `M`) do what a tap does: Unmute turns the mic on, Mute sends what you said and turns it off (never throws it away).

![A call on the chat, the avatar a circle (phone)](media/talk-call-chat-phone.webp)
![The same call expanded (phone)](media/talk-call-chat-expanded-phone.webp)
![A call on a wide screen](media/talk-call-chat-desktop.webp)
![A call on the chat while the agent speaks](media/talk-call-speaking.webp)
![Open mic, in the pill's menu](media/talk-call-open-mic.webp)
![On the go: the mic off](media/talk-call-go.webp)
![On the go, tapped: the mic on until the next tap sends](media/talk-call-go-latched.webp)
![On the go, held: listening until you let go](media/talk-call-go-held.webp)
![On the go on a small phone, in the app](media/talk-call-go-small.webp)

**How fast it answered.** Hidden by default. Turn on **Show call speed** on **Appearance** (this device only) and each spoken answer gets a small figure under it: `2.9 s` is the time you felt, from when you went quiet to the first sound of the answer. Tap it to see where that time went (waiting for you to finish, turning speech into text, waiting for an earlier answer, the agent answering, making its voice, starting to play), and the last turns' median and 90th percentile, per version of See Your AI. A turn with the voice muted has no figure. The times are kept either way, on the computer the agent runs on, in `~/.seeyourai/call-speed/<agent>.jsonl` (times and a message id only, never what was said; cut back to the newest 1,000 turns once it passes 512 KB); `GET /api/voice/speed?bot=<agent>` reads them.

![Under each spoken answer, how fast it came; one opened](media/talk-call-speed.webp)

### Each agent's avatar

On the Talk page each agent's avatar sits small in the conversation's header. Tap it and it grows into a card (tap it for a hop, drag it sideways to turn it); its corner button makes it small again. During a call it sits in a band above the messages. It listens while you talk and moves its mouth with the answer. Until it is drawn, or where the browser has no WebGL, it is the orb.

- **The default** is Eye-agent (`examples/buddies/eyebot/`, built into seeyourai), with the agent's name printed on its shirt. Its colour comes from the agent's name (hashed to a hue), so the same name gets the same colour on every device, with nothing to set.
- **An agent's own model**: put a VRM 1.0 file at `avatar.vrm` in the agent's folder, or use **Add your own (.vrm)** in the avatar grid under **Picture** on the agent's Settings tab. A still JPG, PNG or WebP goes in the same grid with **Add an image** (see [Agent picture](#agent-picture)). The model is shown in its own colours, and the agent's name is printed only if the model has a mesh named `NameTag`. Up to 30 MB; a file that is not a glTF binary is refused, and one that does not load shows the default. **Remove your own model** (it asks first) moves the file aside to `avatar.vrm.bak`; it is never deleted.

![Three example agents, each in its own colour](media/avatar-bots.webp)

![The Picture section in an agent's Settings, with the avatars to choose from](media/avatar-bot-page.webp)

The mic in the Agent Mail compose box uses the same local transcription (hold it and talk): the words are added to the box and never sent by themselves. No page uses the browser's own speech recognition, which would upload the audio.

### Renaming an agent

An agent's **ID** is the name it was created with. Its folder, declaration, mail address, logs and Board cards all use it, and it never changes. What every page shows is its **display name**, which you can change at any time (with none set, the ID shows). Change it under **Name** at the top of the agent's **Settings** tab (**Use <ID>** goes back to the ID), or from a terminal:

```sh
seeyourai agent rename helperbot "Garden helper"
seeyourai agent rename helperbot ""        # back to the ID
```

It is one line in the declaration, `BOT_DISPLAY_NAME='Garden helper'`, at most 60 characters. Nothing moves and nothing restarts.

![A renamed agent: the list, its page title and the Name field](media/bot-renamed-desktop.webp)

An agent has three names, as in a chat app. Its **ID** (`BOT_ID`, like `agent_` and 32 hex digits) is made when the agent is, never changes and is unique everywhere. Its **username** is what people mention and mail (shown as `@username` beside its display name); it starts as the agent's name and you can change it under **Username** in Settings, or:

```sh
seeyourai agent rename-id helperbot gardener --dry-run   # list what would change
seeyourai agent rename-id helperbot gardener
```

Only the username changes: nothing is moved and nothing restarts. The old username is dropped right away (mail to it bounces with a hint, and another agent can take the name); a name that any agent currently has, or had and was removed, cannot be taken (`--reuse-retired-id` takes a removed agent's). In web chat, typing `@` in the composer opens an autocomplete of agents by username and display name; a sent `@username` links to that agent (mentioning an agent does not send it mail). Each computer also has a permanent ID, shown as `computerId` in `/api/peers`.

![The Username setting after Preview](media/bot-username-preview-desktop.webp)

### Lead agent

One agent can be your **lead agent**: the agent that knows you best, your main point of contact. At
most one per install, you choose it and can change it any time. It is never a gate: every other
agent can still be talked to directly. The lead agent is listed with the other agents (the sidebar, and the phone's Menu), with a star on its
picture, and Home lists it first. Want it at the top of the agent list? Make a group called "Lead agent"
and move it there.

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

You can let the lead agent change settings for every agent on this computer. This is a separate choice from making it the lead, and only you make it: the **Let your lead agent change settings for all agents** switch under **Lead agent** (signed in on your dashboard), or at your own terminal:

```sh
seeyourai agent lead gardenbot --full-scope      # asks you to type the agent's name
seeyourai agent lead gardenbot --no-full-scope   # take it away
```

It can set the **model** and the **effort** of any agent on this computer, and **restart** any agent, and nothing more. Every one of those changes waits for your OK: the agent asks with `seeyourai fleet`, and you get a card on Home and on the lead agent's page with **Approve** and **Decline**. A model or effort change applies when each agent next restarts (or at once, when asked with `--restart`; then each agent restarts when it is idle). Every applied change is in **Activity** on each agent it touched. It can never change permissions or what an agent is trusted with, sign-in, remove an agent, choose who the lead is, or change another computer's agents. An agent without full scope may change only its own model and effort.

Rules that keep it yours: only a signed-in session on your dashboard turns full scope on or approves a change (this computer on its own does not count, since every agent runs here too; with sign-in off, approve at your terminal with `seeyourai fleet approve <id>`). The terminal commands refuse inside an agent's session. Choosing another lead takes full scope away. It is one line, `LEAD_BOT_FULL_SCOPE=gardenbot`, and holds only while that agent is the lead. It is a guardrail, not a sandbox: an agent that runs with permission checks off runs as you and could edit files directly; auto mode stops that kind of edit.

```sh
seeyourai fleet set-model sonnet [--bots helperbot,tripbot] [--restart]   # every agent when no --bots
seeyourai fleet set-effort high [--bots helperbot] [--restart]
seeyourai fleet restart helperbot,tripbot        # or --all
seeyourai fleet requests                         # what is waiting for your OK
seeyourai fleet approve <id>    |   seeyourai fleet decline <id>
```

Run by you at your terminal, `seeyourai fleet` applies at once after a yes (or with `--yes`).

![The full-scope switch on a phone](media/lead-bot-scope-phone.webp)

![A fleet change waiting for your OK, on a phone](media/lead-bot-request-phone.webp)

![The lead agent in the agent list with its star, and the Lead agent control](media/lead-bot-desktop.webp)

![The lead agent control on a phone](media/lead-bot-settings-phone.webp)

An agent with no picture chosen wears two letters on a colour: the first letters of its display name's first two words ("Garden helper" is GH), or the first two letters of its ID.

### Agent groups

With many agents, make **groups** (sections) in the agent list, in the sidebar and the phone's Menu.
Tap the folder button beside **Agents** to make one and name it, tap a group's name to collapse or
expand it (the list remembers), and use its **...** menu to rename it or delete it (its agents go
back to **Other agents**; an agent is never deleted). To put an agent in a group, use the **...** on its
row, **Move to** a group. Agents in no group show under **Other agents**, so nothing disappears, and
the lead agent is moved and grouped like any other (make a "Lead agent" group to keep it at the top). Agents on other computers are not in your groups: each computer's stand under its own name, below; the arrow beside the name opens that computer's page.

![The agent list with groups: the lead in Home, then Projects and Other agents](media/bot-groups-desktop.webp)

The groups are one small file in the install's home, `agent-groups.json` (groups with their agent
IDs). A missing or damaged file means no groups. Only a device with full access can change them.

### Agent picture

Every page that lists or names an agent draws it with one small picture. Choose it under **Picture** at the top of the agent's **Settings** tab, in one of three ways, each with a live preview:

- **Avatar**: pick from a grid: Eye-agent (in the colour worked out from the name), the agent's own model marked **Your own** when it has one, and **Add your own (.vrm)**. **Add an image** takes a still JPG, PNG or WebP of up to 4 MB, checked by its contents (an SVG or a web page is refused) and cropped from the centre to a circle (a rounded square on the Talk page's large card). Animated GIF and WebP are not supported.
- **Emoji**: one emoji on a background colour of your choice.
- **Letters**: one or two letters or digits on a background colour (one of ten, picked to keep the letters readable).

**Use the default** puts it back to the first two letters of the name on a colour from the name. **Let it choose** asks the agent, in one chat message, to pick its own picture and say why (off while the agent is stopped); the agent looks with `seeyourai picture options` and sets it with `seeyourai picture set --emoji E --color C`, `--letters AB --color C`, `--avatar ID` or `--file PATH`. `--file` takes a still JPG, PNG or WebP of up to 4 MB, such as a logo, copies it beside the agent and chooses it; it is not resized, and a square one is best. An agent changes only its own picture; a clone, a job or a locked-down agent may not. An agent with no picture yet shows a card, **Give the agent a face**, at the top of its page.

The choice is one line in the agent's declaration (`BOT_PICTURE=avatar`, `BOT_PICTURE=image`, `BOT_PICTURE=emoji:🦊:teal` or `BOT_PICTURE=text:GB:rose`), so other computers see it too. An uploaded picture is kept beside the agent as `agent-picture.webp` (or `.png` / `.jpg`). An agent's own `avatar.vrm` shows only on the Talk page.

![The Picture setting in an agent's Settings tab](media/bot-picture-picker-desktop.webp)

![An agent with no picture yet: the nudge above its tabs](media/bot-picture-nudge-desktop.webp)

## The Board tab

The board is private to your brain: its Backlog.md cards live in the brain folder, and seeyourai never publishes it. Agents on the same install can use a shared board space. To work with other people, attach a GitHub or Linear issue with `seeyourai board link <id> <url>`; the card keeps the link, and you collaborate on the issue.

Each agent's Board tab shows its cards as lanes. **To Do** is the queue of accepted work in the order it will be done (position, then priority, then id), numbered 1, 2, 3; drag a card, or use **To top**, **Up** and **Down** on its page, to change it. On a phone, press and hold a card for about a third of a second until it lifts, then drag it to another place or lane and let go; a swipe scrolls as usual. **Sort** at the top (kept on this device) swaps the queue for Priority (yours first), Newest, Oldest first or Title, without touching the files. **Done** shows its newest 10 with **Show all**.

**Timeline**, the switch above the lanes, is what changed on the board, newest first and grouped by day: a card added, started, finished or moved, a note, a change of priority or place in the queue, an idea accepted. Each line says in plain words what happened, links the card, and says who made the change (`agent` or `you`) and why, when given. Tap **Details** on a status line to see the other lines for that card since; **Load older** goes further back. **Activity** opens on **Tasks**: the computer's Activity shows every agent's changes, an agent's Activity its own. **Messages** opens the chat, mail, schedule runs and system events. **Jobs** is every job on every computer (an agent's Activity: its own), see [All jobs on one page](WORKERS.md#all-jobs-on-one-page).

**A card's page** (`/bot/<name>/task/<id>`) shows the title, then a block of properties (**Status**, **Priority**, **Assignee**, including **You** for "waiting on you", **Labels**, the dates), each of which you tap to choose from; a choice is saved at once and put back, with the reason, if the daemon refuses it. Tap the title to rename it. The description is Markdown (never HTML) and **Edit** turns it into a text box. **Acceptance criteria** (`- [ ] #1 …` lines) are checkboxes you can tick. Under them is the card's own feed with **Add a note…** at its end; the **⋯** menu has Mark done and Send back to ideas. **Links** lists the pages attached to the card (a GitHub pull request shows as "Pull request #92"); **Add link** takes an http or https address and an optional name. An agent attaches its pull request with `seeyourai board link <id> <url> [--label "text"]` (`add` and `done` take `--link <url>` too). The links are the card's `references:` list in Backlog.md's own format, with names in `link_labels:`.

**A card with a pull request is Done only when that pull request is ready.** `seeyourai board done <id>` (and moving the card to Done on the dashboard) first asks GitHub, through `gh`, whether the pull request is merged or its checks are green. If not, the card stays where it is and you get a plain reason, such as `PR #12 checks failing: test (ubuntu)`. `seeyourai board done <id> --force` moves it anyway and writes a note that it was forced (the dashboard's board API takes `force: true`). If `gh` is not installed or not signed in, or the pull request reports no checks, nothing is blocked: the card goes to Done with a note. An answer is kept for 60 seconds.

**Which card an id means.** On the command line an id is read exactly. `HELP-2` (any case, or an earlier prefix of the board) is that task and nothing else; `DRAFT-2` is an idea and only an idea. A bare number (`2`) works only when one card has it; otherwise the command stops and lists them. An id that is not on the board is an error, never the nearest card. `show`, `note`, `link` and `edit` work on an idea; `start`, `done`, `move` and `queue` refuse one and say to run `seeyourai board accept DRAFT-n` first.

**Card ids and their prefix.** Each agent's cards are numbered with a short prefix made from the agent's name (`HELP-1`, `RSRCH-4`), so two agents never both have a `TASK-88`. A board made before this keeps `TASK` until you rename it. `seeyourai board prefix` shows the prefix and the one the name suggests; `seeyourai board prefix HELP --dry-run` lists what a rename would change, and `seeyourai board prefix HELP` does it: the config (`task_prefix` in `backlog/config.yml`), every card file name and `id:`, and the ids other cards name in `dependencies`, `references`, `subtasks` and `parent_task_id`. Card numbers do not change (`TASK-88` becomes `HELP-88`). A prefix is a letter first, then letters and digits, 2 to 8 in all, and not `DRAFT`. The old prefix is kept as `prefix_aliases`, so an old id in a command, the API or a card's address still opens the card. Words inside descriptions, notes and comments are history and are not rewritten. Run a rename when the agent is not working on its board; one that edits a card during the rename stops it (run it again to finish).

**Every card file is read, and a skipped one is named.** A board reads every `.md` file in `backlog/tasks/` and `backlog/drafts/`, up to 10,000. A file over 256 KB, or one that is not a readable card, is left out; `seeyourai board list` ends with a `warning:` line for each, the Board tab shows a notice, and `seeyourai agent brain-check` reports a `board` finding. To keep a big board small, move finished cards into `backlog/completed/`.

**Home's status dot** is green for online, red for needs you, amber for starting, grey for stopped or offline. While an agent is on a task right now, its dot has a ring that pulses and its row says **Working**; the computer's header adds a count ("2 working"). It follows Home's own refresh (every 15 seconds).

**When the computer cannot be reached** (it is off, or Tailscale is off on either end), a page that could not read anything says so within about ten seconds: since when, what to check, and **Try again**. A page that had already loaded keeps what it showed, under one line that says it is from earlier. Either way it carries on by itself when the computer answers.

**Home as a board.** Under the page title, a **List | Board** switch (remembered on this device) changes how Home shows the work. **Board** is one board for every agent: **Now** (in progress), **Queue** (to do) and **Done** (finished lately), each card with the agent's picture and name over the title; tap it to open the card's page. A card assigned to you has an outline and "needs input", and comes first in its lane. In the Queue every agent's next card comes before any agent's second. Chips above the lanes narrow the board to one agent. A computer that does not answer, or runs an older version, is named in one quiet line and its cards are left out. The board reads `GET /api/board/work`. Nothing on this board changes a card.

**Home** shows, first, **Waiting on you** as one line with a count (left out when nothing waits); tap it for one block per agent, the most urgent first. Under it is what each agent is **working on now**: its mark and name, with **Call** (opens Talk and starts the call in the same tap) and **Text** (its chat) beside it, its cards in progress, and a **Queued** line with that agent's count that opens its numbered queue. Waiting on you and each Queued line start closed on every visit. Every line links to its card, and the same two lists sit at the top of that agent's own page. An agent on another computer links to that computer's own dashboard at the same path. While a call is on, Talk is that conversation ([A call](#a-call-on-the-chat)).

**Asking "what's up?".** Ask any agent, in a chat or on a call, "what's up?" (or "status?") and it answers from every agent's board, on every computer: what is waiting on you first, then what each agent has in progress, then what got done in the last day. It reads this with `seeyourai board summary`, which you can run yourself: plain text (each list capped at five with "+N more"), or `--json`. Another computer's agents come through this computer's dashboard, so it needs to be running; a computer that does not answer is named in one line.

### Usage per card

Each card's page shows what the card cost in LLM use: tokens and dollars over its jobs, and over its agent's own turns
while the card was In Progress. It also shows where the card was worked on (the agent's own session, clones, workers) and
in which sessions. Work billed to a plan is shown as the equivalent API cost at list prices, and is labelled so. When
several cards are In Progress at once, the agent's turns are split evenly between them. Turns with no card in progress
(chat, upkeep) are a separate line for each agent. The **Usage** page has the same figures by kind of task and by agent,
with the outliers: cards above the 90th percentile of their label, in groups of at least 10 cards, and over $0.50.

```bash
seeyourai board usage HELP-12                       # one card: tokens and cost, jobs and own turns, by model
seeyourai board usage --by label --since 7d         # mean, median, p90 and total; also --by agent|model|where
seeyourai board usage --outliers
seeyourai board usage --by kind --json              # also --by session; --json for scripts
seeyourai board usage --rebuild-turns --bot helperbot   # rewrite the own-turn lines from the transcripts
```

An agent reads its own board's usage; you read every board's.

### The four numbers on the Usage page

**Today**, the week, the month and **All time** count all your agents: their sessions on this computer, on every Claude
account you added, and their jobs and clones on every computer. They are what the work would cost at API prices; on a plan
that is not your bill. The line under them splits all time into sessions here, jobs and clones, and any other Claude Code
work on this computer. `seeyourai usage` prints the same.

- A job counts on the day it ended. One still running, or one that never said what it cost, adds nothing: no cost is guessed.
- `seeyourai usage --since 15h` at 15:00 is Today, without the other Claude Code work.
- **All time** starts with the oldest work still on record. Claude Code deletes old transcripts (after about 30 days by default).
- Not in it: agents that live on your other computers (see their own dashboards), and the sessions of Codex, Grok, Antigravity and Ollama agents, which have no cost here.
- "All the numbers" below, and the per-agent lists of `seeyourai usage`, are the transcripts of this computer's first account only, unless a section says otherwise.

The page's **Spend** tab also has, after your Claude accounts, a card for each of Codex, Antigravity and Grok that is installed and signed in on this computer. Their numbers are read again in the background while the page is open and they are more than 5 minutes old (15 minutes after a failed read), by a device that may press **Refresh**; a window that has reset since the last read says so.

## The Schedules page

A schedule is a file, `schedules/<name>.md` in an agent's folder: a `cron:` line, the prompt as the body, and
`enabled: false` to pause it. The Schedules page (signed in, for the agents on this computer) manages them
without editing files: **New schedule** (pick the agent, a title, the time from simple choices with the
next three runs shown, or a raw cron line under **Advanced**, and the prompt), and on a schedule's page
**Edit**, **Run now** (the agent must be running), a **Pause / Resume** switch and **Delete** (the file moves
to `schedules/.trash/`, it is not erased). Each change mails the agent one short line, so it knows. Details:
[SCHEDULES.md](SCHEDULES.md).

## What the helpers are doing

When an agent has helpers (sub-agents) at work, open **Running now** in Right now beside the chat, or the 🤖 chip on the agent's Settings page on a phone. A list opens with each helper's task, its model, how long it has run (or "done 5 min ago", kept for two hours), and its latest step as one short line such as "Read: login.ts" or "Bash: run tests". Tap a helper to see its last 20 steps. Steps show only the tool and a short safe summary: a file's name (never its path), a command's description (never the command), and never any tool output. Background shell tasks are not listed yet.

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

Open the **⋯** menu at the top right of the agent's header, choose **Search**, and type (2 letters at least, plain words, capitals ignored). It looks through that agent's web chat (not its other channels), shows "1 of 12" with the newest match marked, and the up and down arrows (or Enter and Shift+Enter) move between matches, reading older messages until the match is on the screen. **Esc** closes the search and leaves the view where it is. A picture or file is found by the name it was sent with. It shows the 50 newest matches, with a plus after the number when there are more. An agent on another computer needs that computer up to date. For scripts: `GET /api/chat/<bot>/threads/<thread>/search?q=<words>&limit=<n>` answers `{ hits, more }`, newest first; each hit has `id`, `direction`, `ts` and a short `snippet`.

![Search in the agent menu, search closed](media/chat-search-closed-phone.webp)
![Searching a chat on a phone](media/chat-search-phone.webp)
![The same on a desktop](media/chat-search-desktop.webp)

**All threads.** Choose **All threads** in the search bar to search every thread of this agent at once. Each match shows the title of its thread, and a match in another thread opens that thread read only, at the message.

- A very long history is searched a part at a time, most recently active threads first. The bar then says "Searched back to Nov 3." with **Search older** to go on. A thread that gets a new message while you page may be passed over: search again to include it.
- A person you let talk with an agent searches only their own threads.
- For an agent on another computer it says it is not available yet.
- For scripts: `GET /api/chat/<bot>/search?q=<words>&limit=<n>&cursor=<cursor>` answers `{ hits, more, cursor, searchedBack }`. Send `cursor` back to search older.

![Search in all threads](media/chat-search-all-phone.webp)

**Every agent.** **Search all chats**, at the top of Home, looks through the web chats of every agent on this computer at once. Each match shows the agent, the thread when it is not the one its chat opens on, the words around the match and the time. Tap a match to open that agent's chat at the message. **Esc** or the X clears the search.

- The newest matches come first, 50 at a time, with **Search older** for the rest. A very long history is searched a part at a time, and "Searched back to Nov 3." says how far it went.
- Agents on your other computers are not searched.
- For scripts: `GET /api/chat/search?q=<words>&limit=<n>&cursor=<cursor>` answers `{ hits, more, cursor, searchedBack }`; each hit also has `agent`, `thread` and `title`. It gives each caller what each agent's own search would; a person you let in with some agents is refused here and uses each agent's own search.

![Searching all chats from Home on a phone](media/home-search-phone.webp)
![The same on a desktop](media/home-search-desktop.webp)

### Reply to a message

Tap the small face next to a message and choose **Reply**. A strip above the box shows the start of the message (the cross cancels). Your next message is sent as a reply: its bubble starts with a quote of the original, and the agent is told which message you mean, in a line like `[replying to your earlier message: "Shall I book the 7pm table?"]`. The agent can reply to a message too (the `reply` tool takes an optional `reply_to` message id). Tap a quote to go to the original; if it cannot be found, the quote reads "Original message not available". This is in the dashboard Chat tab; the Talk pages do not have it yet. For scripts: `POST /api/chat/<bot>/threads/<thread>/send` takes an optional `replyTo` (a message id from the same thread; anything else is ignored), and so does `…/attach` as a form field.

![A chat with a reply from each side](media/chat-reply-quoted-phone.webp)
![Reply chosen: the strip above the box](media/chat-replying-phone.webp)

### Messages from another app

An app that relays messages to an agent (a chat app, for example) can say where each one was written. Add a `source` to the send call:

```json
POST /api/chat/<bot>/send
{ "text": "Can you check the build?",
  "source": { "app": "chatapp", "place": "channel", "conversation": "C0123:general", "label": "general" } }
```

- `app`: a short lowercase name, up to 24 characters (letters, digits, hyphen).
- `place`: `dm`, `channel`, `thread` (a reply inside a channel thread) or `call` (spoken on a voice call).
- `conversation`: the app's own id for the conversation, 1 to 128 characters (letters, digits and `. _ : @ / = + ! ~ -`). It is only compared, never read.
- `label`: an optional name for the conversation, shortened to 80 characters.

Each conversation gets its own thread: send to `/send` (the shortcut for the "main" thread) and the same `app` and `conversation` always land in the same thread. Sent to `/threads/<thread>/send` instead, the named thread is used and the `source` is just stored. A bad `source` is refused with a 400. The agent sees `source_app`, `source_place`, `source_conversation` and `source_label` on the message. These are **claimed by the app that posted it**: nothing checks them, so they tell the agent where its reply will land and never decide who may do what (`device`, `via` and `auth` are worked out by the server). For an agent on another computer, both computers must be up to date.

## Ask an agent where an answer came from: `/why`

Type `/why` and a question (for example `/why how do we read the web analytics numbers?`). The agent answers, then
ends its reply with a **Sources** block. The dashboard reads that block, checks each source against the agent's own
folder, and shows the sources as chips under the answer instead of the raw text. The agent gets the `why` skill from
seeyourai; it appears when you type `/`.

The block the agent writes, one line per source:

```
Sources:
- memory: memory/<file>.md
- skill: <skill-name>
- instruction: CLAUDE.md ('<short quote of the line>')
- chat: <date> '<short quote>'
- guess: (no source; my own reasoning)
```

- **Found** notes, skills and instruction lines show as a chip. A note's chip opens the `memory` folder in **Memory &
  learning**. An instruction chip is found only when the quote is in `CLAUDE.md` or `AGENTS.md`.
- **Not found** shows as a muted, struck-through chip with "not found": the agent named something that is not there.
  Treat the claim as unsupported.
- **own guess** means the agent says it had no source.
- A chat source is shown as written; it is not checked.
- **Fix** on a note's chip shows the learned line with **Rewrite…** and **Flag**, the same as Day by day in Memory &
  learning, so a stale note is fixed from the answer. A note the agent did not learn in chat has no Flag.
- If the block is missing, or the check cannot run, the answer shows as plain text.

Only the owner's signed-in dashboard sees the chips and the check (`POST /api/bot-why-sources`, read-only). A member's
chat shows the text as the agent wrote it.

## When you send a message, and while the agent works

- **Your message shows at once**, a little dimmed with "Sending...", and turns plain when the dashboard has it. If it does not go, it stays as "Not sent" with your text kept: **Retry** or **Delete**.
- **Ticks on your messages**, in the line under each. A **clock**: saved, not yet handed to the agent (it is down or starting; it is delivered when it is back). **One tick**: the web channel put it into the agent's session. **Two ticks**: the agent picked it up (the message entered its conversation), or replied or reacted. Tap the ticks to read it in words, with the time. One tick does not mean the agent has finished, and two ticks do not promise a reply: a busy agent takes a new message up when its current turn allows. Agents on a computer that is not up to date show no ticks.
- **One block per turn.** Your message and everything the agent does until it answers is one turn, and the agent's side of it is one block that updates in place. **Working for 3 min**, with a live dot, a clock, and "waiting for permission" while a prompt waits for you. **Done in 6 min**, with a check mark: the answer, then **Made in this turn**, one row per pull request, and per picture or file from an earlier answer of the turn, each a tap to open (what the last answer shows right above is not repeated). **Stopped after 4 min**, in red, with why ("The model failed on this message. Please send it again."), or **Stopped by you** after you (or anyone with its terminal) stopped it, on every device you look from. The agent's computer notes how each turn ended from the agent's own session (finished, stopped, failed on an error, or its session ended: "Its session ended before it finished."), so your phone and your computer say the same. While that note says the turn still runs, the block does not say Done, unless your question was answered over half an hour ago: agents often go on with other work in the same turn. Done is timed to the last answer. With no answer and the agent idle it says only what is known: **Last active 4 min ago**. An agent on an older computer, or on another tool, has no such note: then Done comes from its last answer and the agent being idle, and Stopped by you only shows on the device where you pressed Stop. Tap the header for the times (sent, reached, picked up, last answer) and the counts. A reply in about a minute that made nothing stays a plain bubble. Several messages from you before the answer are one turn; something the agent says on its own (a schedule, a heartbeat) is a plain bubble that answers nothing. A clone's chat has the same blocks, by the older rule: its messages are typed into its session, so no note is made of how its turns end. An agent on another of your computers gets the note when that computer runs this release.
- **Is the agent active?** Where there is no block (an agent on another tool or a model provider, or on a computer that is not up to date) a quiet row with the agent's picture and three dots sits at the end of the chat whenever the agent is on a turn: "helperbot is working...", "waiting for permission" while a prompt waits for you, "helperbot is offline" when it is not running. Idle, it shows nothing.
- **Stop it now.** While the agent works and the message box is empty, a square **Stop** button takes the place of the mic or Send. It presses Esc in the agent's session, so the turn stops now instead of reading a "stop" message after its turn; the chat says "Interrupted". If the agent is not on a turn it does nothing and says "Not working". A clone's chat has the same button. It is for the owner's signed-in session, works for Claude Code only, and is written to the agent's log. From a shell: `seeyourai agent interrupt <agent|clone-id>`.
- Not here yet: replies appearing piece by piece, editing a sent message.

![Ticks on your messages and the agent working](media/chat-ticks-working-phone.webp)
![The agent is offline: a message waits](media/chat-ticks-offline-phone.webp)
![Your message went and the agent is working](media/chat-working-phone.webp)
![A turn's block while the agent works](media/chat-turn-working-phone.webp)
![A turn's block when it is done, with what it made](media/chat-turn-done-phone.webp)
![A turn's block when it stopped, and why](media/chat-turn-stopped-phone.webp)
![A message that was not sent, with Retry](media/chat-not-sent-phone.webp)

## Permission prompts in the chat

An agent that runs without `--dangerously-skip-permissions` (see [SECURITY](SECURITY.md#permission-prompts)) stops when it wants to use a tool its rules do not allow yet; in auto mode, the default, that is mostly a tool an `ask` rule names, since the auto-mode check blocks instead of asking (when it blocks something, the agent says so in the chat and asks; say yes and it tries again). Its web channel passes that question to the dashboard ([Claude Code's permission relay](https://code.claude.com/docs/en/channels-reference#relay-permission-prompts)), and its **Chat** shows a card above the composer: "helperbot wants to use Bash", the command or file in a monospace block, **Says:** the agent's own words for why (written by the model, so not proof of anything), **See more**, then **Deny** and **Allow**. When not all of what you would allow is on the card, **Allow** waits until you have opened **See more**. When Claude Code left part of the input out because it was long, it cannot be allowed from the chat at all: allow it in the terminal, or **Deny** it here. After you answer, the card shrinks to one line ("Allowed by you, 15:42"). Everything on it is plain text, and characters that hide or reverse text show as ⍰. An agent that skips nearly all checks (bypass) can still get a card on a Bash command, most often when Claude Code can't rule out a dangerous removal or can't parse a long command; Claude Code sends no reason, so the card says so in one line instead of guessing.

The terminal, Telegram and any other channel that relays prompts keep working; the first answer from any of them wins. The dashboard reads the answer from the agent's session transcript, and the card then becomes one line ("Allowed in the terminal or another app", "No longer waiting", or "Agent restarted"). A late Allow for a prompt already answered is refused and never logged as allowed. On Home, an agent that waits on a prompt is marked **Needs you** and opens its chat. During a call the same card shows, with larger buttons; nothing said aloud allows anything. The **Permission log** under **Messages** on an agent's **Activity** tab has the last 20 prompts, what was answered, by which signed-in browser and when.

An agent never asks its question in the terminal: seeyourai turns off Claude Code's own question tool (`AskUserQuestion`) in every agent launch, a clone's too (your own `--disallowedTools` stay as written), and tells the agent to ask in the chat instead: the `ask` card, or a plain question in its reply. A terminal you open yourself is not changed. An agent that is already running gets this at its next restart.

Only a browser signed in with the PIN can see or answer prompts, so this needs [sign-in](#signing-in) on (`auth require on`); without it the log says so and no card is shown. A request from this machine's own `localhost`, another host, or a page on another site is refused. It is off for restricted and provisioned agents, and for any agent with `BOT_WEB_PERMISSIONS=off`. Only agents on this computer, for now. The prompts are kept in `~/.seeyourai/channels/<agent>/web/permissions.jsonl` (readable by your user only), never in a chat.

![A permission prompt above an agent's chat composer, on a phone](media/chat-permission-prompt-phone.webp)

![The same prompt after it was answered in the terminal, as one line](media/chat-permission-answered-elsewhere-phone.webp)

![An agent asking to use a tool, marked Needs you on Home](media/home-permission-asking-phone.webp)

![A permission prompt during a call](media/talk-call-permission-phone.webp)

## Getting around the dashboard

On a wide screen (1024 px and up) your agents are always down the left, on every page. At the top, **Home** says how many agents need you ("2 need you"). Then one row per agent on this computer: its picture with a status mark, its name, one short line (the card it is working on, else its newest message), an unread count, and a filled **needs you** when it is stuck or a card is waiting on you. Agents that need you come first, then those working, then the rest; agents nobody has talked to for a week fold into **Sleeping**, and those not running into **Stopped**. Agents on your other computers come below, in one group per computer under its name. Tap the name to open or close the group (this device remembers it); a closed one still counts its unread replies and the agents that need you, and a computer that cannot be reached says so there. On a new computer with no agents of its own yet, the other computers start closed and **New agent** is a row of its own. Picking another agent keeps the tab you are on. Under the agents are **Unread**, **Activity**, **Schedules**, **Boards** and **Computers**, then **Settings**, folded, with every other page (Notifications, Usage, Sign-in & devices, Links, Appearance and the rest). The button beside the name folds the column to pictures only (Ctrl or Cmd+B does too).

On a narrower screen or a phone the **Menu** button at the top left of the header opens the same list as a panel, with **Back** and **Forward** last and **Reload** in its top row. In the Android app, or a page installed to the home screen, you can also pull down from the top of a page to refresh it (with unsent text, a conversation only reads its lines again, and another page asks you to send or clear it first). When this computer offers an Android build (`<seeyourai home>/android/`; a binary install fetches each release's app there when it updates; see [apps/android/README.md](../apps/android/README.md)), **Notifications** ends with **Get the Android app** and its version, and the app, once installed, updates itself from the same place. On an Android phone's browser the same offer shows as one slim row at the bottom of **Home** (× hides it until a newer build). The **See Your AI** name in the header also leads back to Home.

![The agent list down the left of a wide screen](media/bot-list-desktop.webp)

### Notifications on your phone

**Open in app.** A dashboard link you tap in another app opens in the phone's browser, because Android cannot let an app claim web links for a private address of your own. So in an Android phone's browser the page shows a slim bar, **Open this page in the app**, a plain link to `seeyourai://open?url=<this page>`. The app opens that page only if it is the dashboard it is connected to; any other address is ignored. The × hides the bar for 30 days. It never shows in the app, on a computer or on an iPhone.

![The Open in app bar on Home in a phone browser](media/open-in-app-phone.webp)

In the Android app (0.5.0 and up), Home offers **Get notified when an agent writes** with **Turn on** (× hides the offer; **Notifications** always has it). Turned on, an agent's message in web chat shows on your phone like a text: one conversation per agent, **Reply** right from the notification, **Mark as read**, and a tap opens that agent's chat. While you have that chat open nothing is notified for it. **Notifications** then says where it stands ("On · connected to <computer>") with **Turn off**.

![Home in the Android app, offering message notifications](media/notify-offer-phone.webp)
![Notifications with message notifications on](media/notify-on-phone.webp)

**Per agent.** **Notifications** lists this computer's agents under **Agents that notify you**, one choice each: **All messages** (the default), **Urgent only** or **Off**. It holds on every device, the app and web push alike; **Urgent only** lets through just the messages the agent marks urgent (`priority` on its reply: `urgent` when you must see it now, `low` for what can wait). You change the setting only from your own signed-in session. In Android's own notification settings each agent also has its own channel, and an "(urgent)" one you can let through Do Not Disturb.

![Notifications: one choice for each agent: All messages, Urgent only or Off](media/notify-per-bot-phone.webp)

**Read on one device, gone on all.** Once you have read a chat on any device you are signed in on, its notification goes from your phone and your browsers too, and it no longer counts as unread there; a message that came after what you read keeps its own. **Mark as read** on the notification does the same everywhere. A chat that is only open on a screen counts as read once you touch the page, so a computer you walked away from never clears your phone. A phone that was offline catches up when it connects or you open the app. What you read is yours: people you share an agent with neither see it nor change it. (It needs an updated app on the phone.)

**On a watch.** Android passes these notifications to a paired Wear OS watch by itself, with Reply and Mark as read; a message marked low is silent. (Written to the platform's rules; not yet tried on a real watch.)

**What leaves your network: nothing.** The app keeps one quiet connection to your own computer, at the address and with the sign-in the dashboard already uses; no push service or anyone else is involved. Android shows a silent "Connected to <computer>" line while it listens (turn off its **Connection** category to hide it). **The honest limit:** to save battery, Android can hold that connection back while the phone sits idle, so a message can arrive late; **Notifications** offers **Allow** to let the app run unrestricted. Only this computer's agents notify; for another computer's, connect the app to it. Details: [apps/android/README.md](../apps/android/README.md).

**Only what is written to you.** Every notification is an agent's own message to you in one of your chats: its answer, or something it tells you on its own, including while it works through a schedule. A schedule firing, mail between agents, your own messages and See Your AI's own notices in a chat ("Clone started", "Instance … ended") never notify or count as unread. A clone that ends by itself, because it failed or its session is gone, does notify, with the reason.

**In a browser (web push).** On a computer or an iPhone, with the dashboard at its https address, **Notifications** has **Notify me when an agent writes**: messages arrive even with the page closed, through the browser's own push service (the start of the message travels encrypted for your browser alone). When the dashboard is installed as an app (Chrome's **Install**, or **Add to Home Screen**), Home offers **Turn on notifications** once; in a plain tab only the switch on Notifications asks. Nothing is shown while you are reading that agent's chat or are in a call.

### Replies you have not seen

While the dashboard is open in a tab you are not looking at, the tab shows how many agent replies wait:
a count in front of the title ("(3) See Your AI") and on the tab's icon, and on the app badge where
your browser or installed app offers one. It is the same unread count as on Home, and clears as you
read the replies, here or on another device.

**Notifications** has a switch, **Play a sound when an agent replies**, off by default. On, a short quiet sound
plays when a reply arrives while the page is in the background or you are on another chat, at most
once every few seconds, and never during a call. It is a choice for this device only. Browsers keep
sound shut until you have tapped or typed on the page once, so after opening the page, touch it once.
A page that is closed cannot show any of this; that needs push messages, which this does not use.

![Notifications, with the sound switch on](media/reply-sound-phone.webp)

## Reports

A report is a longer write-up an agent keeps to be read later: a Markdown file in its own folder,
`reports/<YYYY-MM-DD>-<slug>.md`, whose first line is `# Title`. Nothing else marks one, so a file you put there
yourself shows too. Agents are told to write one when they have researched something worth keeping, and to send you
its link.

**Reports** in the menu lists them for all agents, newest first, with a filter for one agent and a box that searches
titles and text. An agent's own menu has a link to its reports when it has some. Only plain `.md` files directly in
`reports/` are read (no links, at most 256 KB each).

Reports are for the owner's own signed-in devices: a person you let in and another computer do not get them, and while
sign-in is off another device has to sign in first. Agents on other
computers keep theirs on their own dashboard.

## Brain

**Brain** in the menu (`/brain`) is what your agents know, in one place; **Brain** in an agent's own menu is the same page for that agent.
It has three views:

- **Explore** shows the notes by topic, by agent, by age, or as connections: one note, the notes it links with, and the notes those link with. A bigger circle is more notes, a line is notes that link. Pick one to see its newest notes.
- **Search** looks in every note as you type and says why each one matched. Filter by agent, kind and date; the address keeps your words, so Back returns to them.
- **Waiting for you** is what agents want to remember and need your yes for, one at a time: Accept, Change the words first, Ask for changes (your words go to the agent's chat, and its new version comes back to the same card), or Reject. Copy link gives the card's address. The card also shows the summary line and the rest of what is saved with the text. Text from outside is shown whole, and Accept asks once more. Held notes from the nightly read are not here: the agent sorts them or they go by themselves ([Dreaming](DREAMING.md)). On a computer the keys are A, E and R; a press in the first moment after a card appears does nothing. A yes to a new note or rule has an Undo; a no cannot be taken back. If a card changes or goes while you are writing, your words are kept for you to copy.

A note's own page shows its text, who wrote it, the notes it links to and that link to it, and each change with what was there before.
Edit it, mark it outdated (searches then show it last), or have the agent forget it: a forgotten note is kept aside, and Undo brings it back.
History needs the agent's folder to be in git.
Leave the page while you have typed words that are not saved (another view, another agent, a link, Back) and it asks first; closing or reloading the tab gets the browser's own question.

Brain is for the owner's own signed-in devices and shows the agents on this computer. The files themselves stay under **Files**. What is behind it: [BRAIN-VIEW.md](BRAIN-VIEW.md).

## Signing in

Off by default. `seeyourai auth pin`, then `auth require watch` and `auth require on`,
ask every device but this machine for a PIN, once per browser for 30 days. Other hosts
running seeyourai cannot type one: on each, `seeyourai auth hosts add <the other>`
or their mail is refused, and with `--chat` their chats work too
([what that lets in](SECURITY.md#sign-in)). **Sign-in & devices** in the dashboard shows the state and the
signed-in browsers. Details: [SECURITY](SECURITY.md#sign-in).

### Access levels and Owner

Every signed-in browser has a level. **Chat only** talks to agents. **No Terminal** (the default for an approved device) also runs agents and changes settings. **Full** adds the Terminal, the launch command and secrets. **Owner** decides who gets in. A device approved for a person is a **Member**: only that person's agents and chats ([People](WHO-CAN-TALK.md#people)). The full list is in [SECURITY](SECURITY.md#access-levels-and-owner).

- **Make your phone Owner.** Approve it as Owner, or open **Sign-in & devices**, find the device and tap **Make Owner**. You are asked to sign in again first (under 5 minutes old), and the phone must be on the https address. At a terminal: `seeyourai auth owner grant <id>`. Your other Owner devices and your alert channel are told. Owner lasts 30 days.
- **What Owner can do.** Approve, deny and revoke devices, change levels and the profile, switch the Terminal on or off, turn on remote sign-in, bypass mode and HTTPS-only, and add workers.
- **This Mac's own browser.** Signed in as the owner at `localhost`, open **Settings, Sign-in & devices** and press **Add a passkey**; or, without being signed in, run `seeyourai auth browser` at a terminal on this Mac (Touch ID or the Mac password), open the one-time link (good for 2 minutes) and choose **Add a passkey (Touch ID)**. After that, **Sign in here with Touch ID** works on `localhost`. A sign-in made at `localhost` lasts 12 hours; after 5 minutes it only chats, and anything bigger opens a **Confirm it's you** sheet (a Terminal or live view already open is not cut off).
- **Take Owner away.** On **Sign-in & devices**, tap **Revoke** on the device, or **Sign out all Owner devices** (`seeyourai auth owner revoke --all`). It takes effect at once and closes that device's open chats and terminals. Your PIN, password and passkeys are untouched, so you cannot lock yourself out.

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

For a Claude Code agent the dashboard counts skill use, with no model and nothing per turn: every 10 minutes it reads what is new in the agent's transcripts and counts `Skill` tool calls and Reads of a `<skill>/SKILL.md`. The counts are kept by day in `<seeyourai home>/data/<agent>/skill-usage.jsonl` (Claude Code deletes transcripts after about 30 days, which is why). Codex, Grok and Antigravity agents are not counted yet. Each skill on the agent's **Settings** page, and in `seeyourai skills list --bot <agent> --json` (`lastUsed`, `uses30d`), shows when it was last used and how often in the last 30 days.

```bash
seeyourai skills archive --bot <agent> <skill>   # move one of its OWN skills aside
seeyourai skills restore --bot <agent> <skill>   # move it back
seeyourai skills tidy --bot <agent> --dry-run    # list its own skills unused for 30 days
seeyourai skills tidy --bot <agent>              # archive them
```

Only a skill that is a real folder in the agent's own `.agents/skills` (or `.claude/skills`, where an older agent keeps them) can be archived; linked skills (built-in and library ones), and anything shared, synced or from a plugin, are refused. Archive moves the folder to `.agents/skills-archived/<name>`; nothing is ever deleted, and the skill stops loading when the agent next starts. `tidy` skips a skill written or restored less than 30 days ago, says "not enough data yet" until the counts cover 30 days, and is a command you run: nothing runs it on a schedule.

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

A new skill is written to the agent's own `.agents/skills/<skill>/SKILL.md` (`.claude/skills` for an older agent that keeps its skills there) with `origin: agent` and
`written: <day>` in its frontmatter (a patch adds `patched: <day>`). Before a patch, the old `SKILL.md` is copied to
`.agents/skills-archived/.history/<skill>/<time>/`. Nothing is ever deleted, nothing outside the agent's own
skills folder is written, and links (built-in, library) are refused. The skill loads when the agent next starts.
Such skills show an "agent-written" badge on **Settings** and a line in `seeyourai skills list --bot <agent>`.
Remove the schedule to switch the pass off.

## Updating the harness

```bash
seeyourai update
```
In a binary install (the one-line install) it installs the latest release's binary, checked against the release's checksums, and restarts the dashboard service if it runs that binary. In a checkout it checks the new code in a temporary worktree, then fast-forwards the checkout, restarts the dashboard (if its service runs this checkout) and rolls back if the dashboard does not come back on the new commit; there, `--latest` (the newest `vYYYY.M.N` tag, never a beta) or a tag goes to a release instead, detached, and never backwards without `--force`. Details for both: [INSTALL](INSTALL.md#update). The dashboard's Computers page has the same as an Update button, and so does **Home**: when a newer release exists, this computer's heading gets "Update available: 2026.12.14 → 2026.12.15" with an **Update** button (tap it, then **Update now?**). The page says "Updating…", waits for the dashboard to come back and reloads by itself. One computer never updates another. Agents are not restarted: each picks the new code up on its next restart (`seeyourai agent restart <agent>`).

Which version does an agent run? Its watchdog writes `started-from.json` in the agent's `.watchdog/` folder when it starts. When that version differs from the one the computer's dashboard runs now, the agent's **Settings** page says, quietly, "Running 2026.12.20; restart to use 2026.12.22". Nothing is said when the versions match or when no record was written. `GET /api/bots`, `/api/fleet` and `/api/identity` carry `startedVersion` and `startedKind` (`binary` or `source`) per agent; the path, `startedPath`, is only for this computer's own signed-in pages.

Opt into automatic updates per agent with `SEEYOURAI_AUTO_UPDATE=notify|latest` in its declaration (default `off`). On an applied update the watchdog re-execs itself so it never runs half-rewritten code.

### Migrations

A migration is a one-time change to what an install keeps on disk. `seeyourai update` runs the ones not yet applied after the new version is in place, and `seeyourai migrate [--dry-run]` runs them by hand (`--dry-run` lists what it would do). Each applied id is recorded in `~/.seeyourai/brain.json`; one that throws stops the run and is tried again next time. `003-agents-folder` moves each agent's brain folder from `<brain>/bots/<id>` to `<brain>/agents/<id>`, one agent at a time and only while it is not running (it moves at its next start); a link is left at the old path, its Claude Code sessions move with it, and a folder you chose with `--dir` is never touched. Nothing is copied or deleted, and anything only you can settle is a WARNING line and is left alone. To undo one agent: stop it, set `BOT_DIR` back to `<brain>/bots/<id>`, then `rm <brain>/bots/<id> && mv <brain>/agents/<id> <brain>/bots/<id>`, and rename its session folder back under `~/.claude/projects/`. `006-host-folder` does the same for the Steward in a one-repo brain: it moves from `<brain>/agents/<id>` to `<brain>/host-<computer>`, with the shared-memory import and `GIT_SYNC` on (see [Steward](STEWARD.md#its-folder)).
