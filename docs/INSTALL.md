# Install, update, uninstall

The short version is in the [README](https://github.com/seeyourai/seeyourai/blob/main/README.md).

## Requirements

| | Tested with | Notes |
|---|---|---|
| macOS | 26.5, Apple Silicon | where it is developed and run daily |
| Linux | Ubuntu 26.04 | supported; agents and the dashboard run as systemd services. See [LINUX.md](LINUX.md) |
| Windows | not supported | |
| [Bun](https://bun.sh) | 1.4.5 | older versions untested; the lockfile format needs 1.2. Not needed for [the binary](#install) |
| [tmux](https://github.com/tmux/tmux) | 3.6a | every agent lives in a tmux session |
| [Claude Code](https://claude.com/claude-code) | 2.1.333 | signed in (the dashboard's setup does that), or agents run on [Ollama](OLLAMA.md). The message channels need 2.1.80 or newer and are a research preview |
| git | 2.50 | to install; only needed afterwards for agents whose folder is a git repo |

Also used: `cron` (schedules, on Linux), `curl` and `lsof` (the installer, when it starts the
service). Optional: [Tailscale](https://tailscale.com) (reach the dashboard from other
devices, HTTPS); `ffmpeg`, `whisper.cpp` and a speech model (voice in the Talk tab;
[set up from there](#speech), you need not install them first).

An agent uses your plan whenever it works: each message, each schedule, and everything
already in its conversation, again, every time. An idle agent sends nothing to the model.
(An agent on [Ollama](OLLAMA.md) uses none of it.)

With Homebrew on macOS: `brew install tmux bun`.

## Install

```bash
curl -fsSL https://github.com/seeyourai/seeyourai/releases/latest/download/install.sh | bash
```

Each release has `seeyourai` as one file, for macOS on Apple silicon
(`seeyourai-darwin-arm64`) and Linux on x86-64 (`seeyourai-linux-x64`). It needs neither
Bun nor a checkout; tmux, git and Claude Code are still needed.

The installer downloads the binary for this machine and the release's `SHA256SUMS`, and
installs it only if the checksum matches. It downloads the binary's gzip copy
(`seeyourai-darwin-arm64.gz`, `seeyourai-linux-x64.gz`, under half the size) when the release
has one and this machine has `gzip`, checks that against its own line, unpacks it and checks
the binary too; otherwise the binary itself. It installs it as `~/.seeyourai/bin/seeyourai` (or `--bindir`).
It adds that directory to your shell's startup file (`SEEYOURAI_NO_PATH=1` leaves the
file alone and prints the line). Open a new terminal afterwards, or run
`export PATH="$HOME/.seeyourai/bin:$PATH"`. Then, with no flags, it also installs:

- **the dashboard** as a service (launchd or systemd), so it is up now and after a
  restart. Run again later, it starts the service again but leaves a service file you
  have edited as it is, apart from the path of the command, and says what it kept. If a
  dashboard runs from a checkout, it changes nothing and stops; `--switch` moves it, and
  the agents, to the binary. Without the service, most `seeyourai` commands start the
  dashboard in the background when it isn't running, and the tick starts it again. On a
  Linux machine with no working systemd --user (a container, WSL, a minimal VM) that is
  how it runs: see [LINUX.md](LINUX.md#no-systemd---user-a-container-wsl-a-minimal-vm).
  The install ends with a summary: the dashboard, the tick, what is still needed before a
  agent can start (with the command to install it), and the next step.
- **the tick**, which fires schedules and backup every minute (see
  [Schedules](SCHEDULES.md)). On macOS it is a LaunchAgent, `ai.seeyour.tick`, which
  replaces a crontab line an earlier install wrote. On Linux it is one crontab line.

To leave one out, pass flags through bash:

```bash
curl -fsSL https://github.com/seeyourai/seeyourai/releases/latest/download/install.sh | bash -s -- --no-daemon --no-tick
```

For one release instead of the latest, add `--version v2026.12.1` (or `2026.12.1`; a beta
such as `v2026.12.2-beta.1` only when named). From then on, `seeyourai update` updates it
([Update](#update)). To check by hand, download both files from the
[releases](https://github.com/seeyourai/seeyourai/releases) and run
`shasum -a 256 -c SHA256SUMS --ignore-missing`.

The release also carries the Android app, `seeyourai-android.apk`. The installer fetches it
for the dashboard to offer (checked against the same `SHA256SUMS`), so the phone's first copy
comes from the dashboard's **Notifications**, **Get the Android app**, or straight from the release's
page; from then on the app updates itself from the dashboard. A release without it changes
nothing. See [apps/android/README.md](../apps/android/README.md).

The binary carries the dashboard, the channel servers (an agent's `.mcp.json` runs
`seeyourai internal channel mail`, not `bun …/server.ts`) and the files an agent is given,
such as its skills. Those files are written out once per release, under
`~/.seeyourai/runtime/`; a folder there from an older release can be deleted. Plugins
are not part of it: install those as Claude Code plugins, as before.

Check it:

```bash
seeyourai version
seeyourai --help
```

### From a checkout (advanced)

To read or change the code. This also needs Bun.

```bash
git clone https://github.com/seeyourai/seeyourai
cd seeyourai
./install.sh --with-daemon --with-tick
```

This installs the dependencies inside the checkout and links the `seeyourai` command
into `~/.seeyourai/bin`. The checkout is the program, so keep it where it is.

From a checkout, `./install.sh` alone installs only the command: the service and the
tick are asked for, so a second checkout never takes them over by accident (choose now:
with a dashboard already running, `--with-daemon` asks you to end it first):

- `--with-daemon` installs the dashboard as a service, as above. If a dashboard runs
  from another checkout, it changes nothing and stops; `--switch` moves it, and the
  agents, to this one.
- `--with-tick` (or `--with-cron`) installs the tick, as above.

`./install.sh --compiled` builds the binary from the checkout and installs that.

## First agent, with the details

> **Before the first launch:** a fresh Claude Code asks a few questions on its first
> run (theme, folder trust, the permissions warning), and an agent has no keyboard to
> answer them, so it can sit frozen. Run `claude` once yourself and answer them before
> starting an agent; if an agent looks stuck, `seeyourai agent peek mybot` shows what it is
> waiting on. This applies on macOS as well as Linux
> ([details](LINUX.md#interactive-first-run-prompts-will-hang-a-headless-agent)).

| | Dashboard | Terminal |
|---|---|---|
| Sign in or get a model, first agent, hello | **Set up this machine** (`/setup`, from the welcome on Agents) | `seeyourai setup` |
| Is this machine ready | **This machine**, on the New agent page | `seeyourai doctor` |
| Make one and start it | **＋ New agent** on Agents | `seeyourai agent new mybot` |
| Start at login (agent) | On by default for new agents. Turn it off under **Advanced → Start at login** when creating one. For existing agents, use **Settings → Start at login**. | `seeyourai agent new helperbot --no-service` to opt out, or `seeyourai agent service helperbot on\|off` for an existing agent |
| Start at login (dashboard) | **Computers → Dashboard on this computer → Install service** | `seeyourai daemon start` |
| Start, stop | its page | `seeyourai agent start mybot`, `stop mybot` |
| Restart | its page | `seeyourai agent restart mybot` |
| Remove | its page | `seeyourai agent remove mybot --stop` |

Both run the same code, with the same checks. An agent made this way has Agent Mail and
Talk set up. Success means its session is up and its channels are connected; otherwise
you are told what it is stuck on. Creating that fails leaves nothing behind; an agent that
was made but does not come up stays, and `new` exits 2. If Claude is not signed in on
this machine, a Claude agent is still made but not started (the button says *Create (start
after you sign in)*; `new` says so and exits 2): sign in with `claude auth login`, or *Log
in with Claude* on the setup page, then `seeyourai agent start mybot`. A new agent's instructions go in
`AGENTS.md`; an `AGENTS.md` or `CLAUDE.md` already in the folder is never changed.
Without a terminal `new` asks nothing: give it everything, with `--yes` for "it runs
as you, in auto mode".

`seeyourai agent start --all` starts stopped agents declared on this computer one at a
time, including agents with **Start at login** off. It skips running agents, reports each
agent's result, and exits with status 1 if any start fails.

> **Over SSH on macOS:** macOS keeps the login keychain locked in an SSH session, so
> Claude Code there looks logged out, and an agent started from that session may come up
> signed out. `doctor` then asks your dashboard, or says it can't tell; `start` and `new`
> have the dashboard start the agent (or its service) instead.

Agents find programs on the PATH their watchdog gives them, which is not your shell's:
`doctor` checks that one, and `EXTRA_PATH` in an agent's declaration adds to it.

**Setup** keeps no state of its own: each step is done when the machine says so (`claude
auth status`, the models Ollama has, the agents declared), so a refresh or another day goes
on from there. Without a terminal `seeyourai setup` prints what is missing and exits 1.

- *Log in with Claude* runs `claude auth login` as you, in the dashboard's own session.
  You open its link on any device and paste the code back. It ends by itself after 10
  minutes. An API account works too; choose it on Claude's page. At a terminal the
  command has your terminal to itself.
- macOS keeps the sign-in in the login keychain. A dashboard started over SSH may not get
  at it; setup says so. Start it at the machine, or as the service the installer sets up.
- *Claude Code's first questions* (theme, notes, the bypass warning) are shown in its own
  words, and a tap presses that key in the agent's terminal. Nothing is answered for you
  and no file of Claude Code's is edited. A question the page can't read as a list says
  to open the terminal; so does the terminal command, which waits while you do.
- *Ollama* is described in [OLLAMA.md](OLLAMA.md).

The rest of this section is the same by hand.

**1. Get Claude Code's own questions out of the way.** An agent has nobody at its
keyboard, so do this once per machine:

```bash
mkdir -p ~/bots/mybot
cd ~/bots/mybot
claude --permission-mode auto
```

Log in, pick a theme and trust the folder. Then `/exit`. (What auto mode does, and how to
turn the check off for one agent, is under
[Permission prompts](SECURITY.md#permission-prompts).)

**2. Give it a mission.** `AGENTS.md` is loaded in every session. (An older agent's
`CLAUDE.md` works too; never have both, as Claude Code then reads only `CLAUDE.md`.)
One sentence is enough to start; [examples/config/AGENTS.md.example](https://github.com/seeyourai/seeyourai/blob/main/examples/config/AGENTS.md.example) is a
fuller outline, and [examples/bots/samplebot](https://github.com/seeyourai/seeyourai/tree/main/examples/bots/samplebot) is a complete example.

```bash
echo 'You are mybot. Keep answers short. Save durable facts to memory/.' > AGENTS.md
```

**3. Declare it and start it.**

```bash
seeyourai agent add mybot --dir ~/bots/mybot  # writes ~/.seeyourai/bots/mybot.env
```

`add` only declares the agent: it leaves the folder alone, so the agent has no channels
until `mail setup` below (and Talk, below that). `seeyourai agent new mybot --dir ~/bots/mybot`
does all of step 3 in one go, Talk included.

The launch command it writes includes `--remote-control` (drive the agent from the
Claude app), which needs a Claude subscription login. **If you use an API key, take it
out now:**

```bash
seeyourai agent config mybot set "BOT_CMD=claude --permission-mode auto"
```

Then:

```bash
seeyourai mail setup mybot             # lets the dashboard send it messages
seeyourai agent run mybot                    # starts it and shows you its terminal
```

`run` attaches you to the live session. **Ctrl-b then d** leaves it running; closing
it with Ctrl-c or `/exit` ends that session and the watchdog starts another. Later,
`seeyourai agent run mybot`, or just `mybot`, brings you back.

On each start seeyourai writes hooks into the agent's `.claude/` folder, links its skills
into `.claude/skills` (see [Skills](USING.md#skills)), and with `--remote-control` names
the session after the agent and this computer.

**4. If it looks stuck:**

```bash
seeyourai agent status mybot    # is it up, are its channels connected
seeyourai mail doctor mybot   # send it a test message and watch it arrive
seeyourai agent peek mybot      # a snapshot of its terminal; leads with any prompt it is stuck on
seeyourai agent answer mybot 1  # answer that prompt
seeyourai agent logs mybot      # follow its log; Ctrl-C to stop
```

Agents start at least 15 seconds apart, so a start or restart can take a moment.

## First message through the dashboard

Open <http://localhost:4300> on the same machine. `seeyourai daemon status` says
whether it is running (exit 3 when it is not), and how to start it.

- **Terminal** works with any agent: pick it, see its terminal, type to it.
- **Mail** is a conversation with one agent, by mail. It needs step 3's `mail setup` (`new` does it). Pick the
  agent, write "hello", and the answer appears in the same conversation. It reaches the
  agent as mail, which agents are told to treat as information rather than orders, so use
  Terminal or Talk to tell an agent what to do.
- **Talk** is chat and push-to-talk voice. It needs one more channel, which New agent and
  `new` set up; for an agent made with `add`, see
  [USING.md](USING.md#the-talk-tab).

From a phone or another computer, use this machine's Tailscale name. To ask every device
for a PIN first (off by default), on this machine:

```bash
seeyourai auth pin
seeyourai auth require watch     # a day of this shows who would be refused
seeyourai auth require on
```

[SECURITY](SECURITY.md#sign-in) says what that covers, and what to do about a forgotten PIN.

The rest of the dashboard shows your agents, what each one is doing, its schedules,
token use, and Agent Mail. You can edit an agent's settings there too.

### Speech

For the microphone in Talk, the machine the dashboard runs on needs `ffmpeg`,
`whisper-cli` (whisper.cpp) and a 488 MB speech model. Tap the microphone and press
**Set up speech on this machine**, or:

```bash
seeyourai speech                   # what is there, what is missing
seeyourai speech setup             # says what it will do and how big, asks, does it, tries it
seeyourai speech setup --yes       # without asking
```

On macOS the programs come from Homebrew (`brew install`, only what is missing; Homebrew
may update libraries these need). Homebrew itself, and packages on Linux, it does not
install: it shows you the command. The model is one fixed file from huggingface.co,
checked against its known size and SHA-256 before it is put in place; a model that is
already there is used, whichever it is, and never overwritten. At the end a test tone
goes through it; only then does it say that it works, and it remembers how the last try
ended (`~/.local/share/whisper/.speech-setup.result.json`). It can be stopped: a
download goes on where it was next time, and Homebrew is never killed, so Stop waits
until it is done finishing or undoing. Nothing has to be restarted. To remove it: `brew
uninstall whisper-cpp ffmpeg` (if nothing else of yours uses them) and delete
`~/.local/share/whisper/ggml-small.en.bin`.

## Memory and git

An agent writes what it learns to `memory/` in its folder. A plain folder works. If the
folder is a git repository, seeyourai commits and pushes it for you every minute
something changed (once the tick is installed; the one-line install does that) and
rebases when the remote moved. Use a **private** repository, set your git name and
email, and read
[PRIVACY.md](PRIVACY.md) and [SYNC.md](SYNC.md) first.

```bash
seeyourai agent add otherbot --repo git@github.com:you/otherbot-brain.git
seeyourai agent run otherbot           # clones it to ~/.seeyourai/checkouts/otherbot
seeyourai mail setup otherbot    # then restart it
```

`mail setup` writes this machine's path into the folder's `.mcp.json`; run it again
on each machine you clone to.

## Keep it running

A watchdog restarts an agent whose session ends. New agents get a service that starts them at login.
To opt out, turn off **Start at login** when creating the agent or use `seeyourai agent new helperbot --no-service`.
For an existing agent, use **Start at login** in Settings or `seeyourai agent service helperbot on`.
You can also use the service templates described in
[USING.md](USING.md#always-on-service).

An Owner can change these settings in the dashboard. Turning on the agent switch schedules it
to start at the next login. Turning it off removes the service and leaves the agent's current session running.
Installing the dashboard service from Computers takes effect at the next login. On Linux these
services need a working systemd user manager.

To stop an agent: `seeyourai agent stop mybot`, or Stop on its page. That unloads its service
if it has one and ends its session, watchdog included. It stays stopped until it is
started, the machine restarts (a service), or `restart --all`.
To restart it: `seeyourai agent restart mybot`. To remove it: stop it, then
`seeyourai agent remove mybot` (its folder stays). On Linux, units from before
`KillMode=process` need one line: [LINUX.md](LINUX.md#service-always-on--systemd-user-unit).
An agent service gets a short PATH from launchd or systemd; `doctor` says if one cannot
find tmux there, which keeps its agent from starting.

On a laptop: while it sleeps, its agents, schedules and dashboard don't run. On macOS,
`caffeinate -s` keeps it awake while it is plugged in and that command runs.

On macOS, agents answer for themselves in privacy warnings: a prompt for Documents, Photos or the
network names the agent's own program (Claude Code, Codex), not seeyourai. A new install turns it on (an existing one keeps its setting), for
the agent's launch and for the tmux server it starts; change it with `seeyourai responsibility off`
or on the Computers page. It takes effect at each agent's next restart, and a tmux server that was
already running keeps its old attribution until it exits.

## Move an agent to another machine

Run an agent on one machine at a time, so stop it on the old one first.

1. Old machine: stop it, push its folder, copy `~/.seeyourai/bots/mybot.env` somewhere
   private (it can hold tokens), and only then `seeyourai agent remove mybot`, which deletes it.
2. New machine: `seeyourai agent add mybot --repo <its repository>`, then put the settings it
   needs into the new `.env` (paths may differ), `seeyourai agent run mybot`,
   `seeyourai mail setup mybot`, and restart it. If its folder is encrypted with
   git-crypt, clone it yourself, unlock it with the key ([PRIVACY](PRIVACY.md)), and use
   `add mybot --dir <that clone>` instead: an agent started on a locked folder reads noise.

Its memory and schedules come with the repository. Chat history, mail and Claude Code's
own transcripts stay on the old machine.

## Update

```bash
seeyourai update --check          # show the current and latest versions and whether an update is available
seeyourai update                  # update immediately
seeyourai agent restart mybot      # each agent, when it suits you
```

After an update, each running agent is mailed (from `seeyourai`) to prepare for a restart: finish or
pause, write down where it is (a board note or handoff note), and run
`seeyourai internal ready-to-restart`. The minute tick then restarts it onto the new
code once its pane is idle and it said it is ready, or 2 hours have passed since the ask. A busy
agent is never restarted; after 6 hours the ask is dropped and logged. An agent whose launch
command certainly gives it no shell tool (`--tools` without Bash, or Bash in `--disallowedTools`)
cannot run that command, so it is not asked to: the tick restarts it when nothing is running, no mail
waits for it and nobody has written to it for 10 minutes, so not in the middle of a chat. After 2
hours, idle is enough. A launch command that cannot be read this way keeps the ask. Set
`RESTART_AGENTS_AFTER_UPDATE=off` in `~/.seeyourai/config` to turn this off. Workers are not
covered yet. The update prints which agents it asked, and names any it could not ask, with the
reason. The ask is made by the version you update FROM: updating from a release older than
2026.12.93 asks no one, so restart those agents yourself that once.

`--check` changes nothing and exits 0 when the check succeeds, whether or not an
update is available. Scripts can still pass `--yes`.

### A binary install

In a binary install (the one-line install), `seeyourai update` installs another
release's binary over this one. The latest release is the default; name one with
`--version`:

```bash
seeyourai update --check                     # this version, the latest, and whether it is newer
seeyourai update                             # the latest release
seeyourai update --version v2026.12.1        # that release (2026.12.1 works too)
seeyourai update --check --version v2026.12.1   # does that release exist, and what would it be
```

The latest is the newest release that is not a beta; a beta such as `v2026.12.2-beta.1` is
installed only when named. An older release than the one you run is allowed (a rollback),
and the output calls it a downgrade. The version you already run does
nothing, unless `--force`. A release that does not exist is an error, and nothing is
changed. This also applies when checking a named release.

It downloads the release's file for this machine and its `SHA256SUMS` beside the binary
(the file's gzip copy when the release has one, unpacked in-process; an older release's binary
itself), refuses it unless the checksums match (the copy's and the binary's), makes it runnable (on a Mac, signs it ad hoc if
its signature does not hold, as the installer does), runs `<it> version` and refuses it
unless it says the release's version, and only then renames it over the binary, in one
step. Anything that fails before then leaves the old binary as it was. If the dashboard
service runs this binary, it is restarted on the new one; if it does not answer as the
new version, the old binary is put back and the dashboard restarted on that. Agents are
not restarted: the output names the running ones, to restart each when it suits you.
One update runs at a time: its locks are the home's and one beside the binary
(`.seeyourai.update.lock`). Folders an older release wrote under `~/.seeyourai/runtime/`
can be deleted once no agent runs it.

Release lookups start anonymously on GitHub (`api.github.com`). On HTTP 403, 404 or
429, the lookup is retried if a token is available from `GH_TOKEN`, `GITHUB_TOKEN` or
a signed-in `gh`. The token is sent only to GitHub's API. A dashboard started as a service does not have
your shell's `GH_TOKEN`, so there only a signed-in `gh` counts. `SEEYOURAI_RELEASE_URL`
points `update` at a folder of one release's files instead, as it does the installer;
such a folder says its version only through its binary, so `--check` downloads it to a
temporary directory to tell.

Each run also fetches the Android app of the release it installed (or found already
installed), `seeyourai-android.apk`, from the same place, checks it against the same
`SHA256SUMS`, and puts it on offer in `~/.seeyourai/android/` (the APK and its
`latest.json`, switched in one rename; the previous APK is removed after). It never
replaces a build on offer with a higher versionCode (a newer release, or one you published
yourself), except after a deliberate downgrade. A release without the app, or any trouble
fetching it, is one `app:` line and changes nothing else: the update's result is the
binary's. `seeyourai update --app` does only that, for the release installed now (`--force`:
even over a newer build). A checkout fetches no app: build it yourself.

Or press **Update** under This harness on the dashboard's Computers page: in a binary
install it shows this version and the latest release (asked at most every 10 minutes, or
with **Check now**), and runs the same update for the release it showed.

### A checkout

Or press **Update** under This harness on the dashboard's Computers page: in a checkout it
runs the same command for the commit the page showed (if the remote moved meanwhile, it refuses and
asks you to look again), and waits for the dashboard to come back.

`update` follows the branch the checkout is on (normally `main`). With `--check` it
compares the current and remote commits without fetching into the checkout. An update refuses, and
changes nothing, when there are uncommitted changes to tracked files, commits the remote
does not have, or a file (untracked, ignored, or marked skip-worktree) where the update
would write one. One update runs at a time, from the command line or the dashboard. While
applying the update it holds a lock for the harness home
(`~/.seeyourai/.watchdog/update.lock`) and one for the checkout (`.git/seeyourai-update.lock`,
for two homes on one checkout). A refusal names the lock file. A lock whose process has
ended, or whose pid now belongs to another process (after a reboot: its start time is
compared), counts as stale and is cleared by the next run. A run refreshes its lock at each
step; only when its process's start time cannot be read does a lock not refreshed for 30
minutes count as stale. A lock held by a live run is never taken from it, however long it
runs. The refusal names the pid that holds it. If that run is hung: a SIGTERM only stops it
between steps, so end it with `kill -9 <pid>`, then run the `restore` command its record
holds (the refusal prints it when the record has one; otherwise the next `update` does).

In order:

1. The new commit is checked out into a **temporary worktree**, never this checkout:
   `bun install --frozen-lockfile` there if `package.json` or `bun.lock` changed, then
   the checks: the new CLI starts and the dashboard page builds. If they fail, nothing
   was changed (exit 1).
2. Only then is this checkout fast-forwarded, and `bun install --frozen-lockfile` run in
   it if the dependencies changed. **This is the window to know about:** cron's tick,
   an agent relaunch, and the agents' channel servers start from this checkout, so from the
   fast-forward on they get the new code, before the dashboard has proved it. It lasts the fast-forward, that install (fast: the packages are in bun's
   cache from step 1), and the restart below — seconds, not the minute the checks take.
3. The dashboard is restarted if it is this home's service **and runs this checkout**.
   `update` reads the service file (the plist's ProgramArguments, the unit's ExecStart and
   WorkingDirectory, through a symlinked launcher such as `~/.seeyourai/bin/seeyourai`):
   run from a worktree or a second checkout, it updates that one and does not restart the
   service, and says so. It then waits up to 30 seconds (`SEEYOURAI_UPDATE_HEALTH_SECONDS`
   in the environment, 5 to 600) for the dashboard to answer with this home's proof, from a
   **new process, on the new commit**. A dashboard that is slow to start (a cold disk, a
   busy machine) can miss that window: the update is then rolled back, safely, and can be
   run again with a longer one.

If step 2 or 3 fails it puts the old commit back with `git reset --keep` (or `git
checkout`), never `--hard`: an edit made to a tracked file meanwhile is kept, or the
rollback stops and says the checkout was not restored, with the command that restores it.
Then it reinstalls the old dependencies if they had changed and restarts the dashboard on
the old code. Exit 2 = rolled back; exit 3 = not fully, and the output says whether the
checkout was restored.

Stopping it (Ctrl-C, `launchctl bootout`, `systemctl stop`) does the same: before step 2
nothing is changed; after it, the step under way finishes and the old code is put back the
same way, before it exits. Only a process killed outright (`kill -9`) cannot do that; the
next `update` and the dashboard then say the run was ended part way, with the command that
puts the checkout back.

`--latest` (the newest `vYYYY.M.N` tag; betas only by name) or a tag (`<ref>`, or `--version v2026.12.1` / `2026.12.1`, as in a binary install) goes to a release instead: checked out detached (only the branch's own
upstream moves the branch), and refused if it is older than what is checked out unless
`--force`. Each run is a line in `~/.seeyourai/.watchdog/update.log`; the last run's
output is `update-run.log` beside it.

Agents are never restarted: a running process keeps the code it started with, so each
agent picks up the update on its next restart. A dashboard that is not a service is
restarted by ending it (`lsof -ti tcp:4300 -sTCP:LISTEN` prints its process id); the
next command starts a new one.

## Uninstall

```bash
seeyourai uninstall --dry-run    # the exact list of what it would remove; changes nothing
seeyourai uninstall              # shows the same list, then asks before removing anything
seeyourai uninstall --yes        # does not ask (a script, or no terminal)
seeyourai uninstall --purge      # also removes ~/.seeyourai: settings, tokens, chats, secrets (never agent folders)
```

It removes what the installer and `seeyourai install-cron` put down, in this order:

1. **The tick**, so nothing starts again: its LaunchAgent on macOS, or its block in your
   crontab on Linux. Only the lines between the two `SEEYOURAI TICK` markers go; every other
   line of your crontab stays exactly as it was.
2. **Every agent**, stopped one at a time as `seeyourai agent stop` stops it, and an agent's own
   login service put away if installed.
3. **The dashboard**: its LaunchAgent or systemd `--user` unit (stopped first), or the
   dashboard running in the background where there is no service manager.
4. **The `seeyourai` command** and the `<agent>` shortcuts next to it, the two lines the
   installer added to your shell's startup file, and `~/.seeyourai/runtime`, the files the
   binary writes out. A command in a seeyourai checkout stays, and so does the checkout.

It keeps:

- **Your agents' folders**, with their memory, always, `--purge` too: they may be your git
  repos. An agent declared without a `BOT_DIR` lives in `~/.seeyourai/checkouts/<agent>`; that
  folder stays with `--purge` as well. Delete an agent's folder yourself when you no longer want
  it. Push it first if it is a repo you want to keep.
- **`~/.seeyourai`**: settings, agent declarations, Telegram tokens and other secrets, mail and
  chat history. `--purge` removes these. Decide before you run it: a plain uninstall removes
  the `seeyourai` command too, so afterwards delete the folder yourself.
- **Three folders in `~/.seeyourai`, with `--purge` too**, kept whole, because what is in
  them belongs to agents that may no longer be declared: `checkouts/` (agents' folders; `agent
  remove` keeps a removed agent's), `provisioned/` (an app's users, and `provisioned/.removed/`,
  where `provision remove` puts a removed one) and `providers/` (Ollama agents' Claude Code
  sessions). The list says where each is; delete one yourself with `rm -rf` when you no
  longer want it. A declared agent's folder elsewhere in `~/.seeyourai` stays too.

It lists everything before it does anything, removes only those exact paths, and removes a
link as a link: nothing it points to is touched. A service file or crontab block that belongs
to another `SEEYOURAI_HOME`, or a startup-file line that is not exactly as the installer wrote
it, is left alone and named. At the end it prints what was removed and what failed. If a step
fails, for example an agent that would not stop, the steps that would remove seeyourai itself
(the command, the shortcuts, the PATH line, the runtime and, with `--purge`, `~/.seeyourai`)
are skipped, so `seeyourai uninstall` is still there to run again. The exit code is 1 if
anything failed or could not be checked, for example a crontab it could not read. Run it
again after fixing the problem.

With `SEEYOURAI_HOME` set, it uninstalls that home. A command installed with `--bindir` is
found through the dashboard service, the tick or `SEEYOURAI_BINDIR`.

What it does not remove: an agent folder you made yourself has `.watchdog/`,
`.claude/settings.local.json`, `.claude/.gitignore`, links under `.claude/skills/` (in a
newer agent, `.agents/skills/` and the `.claude/skills` link to it), and `mail` and `web`
entries in `.mcp.json`, all made by seeyourai. Service logs are `/tmp/seeyourai.*.log`.
Tools you installed for seeyourai (bun, tmux, Claude Code, whisper-cpp) stay.
