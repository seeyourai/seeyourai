# Running the harness on Linux

Linux is supported: agents and the dashboard run on Ubuntu as systemd services.
The harness is developed on macOS, so this page covers what is different.

## Prerequisites

The harness shells out to these — install them first:

| Tool | Why | Install (Ubuntu) |
|------|-----|------------------|
| `bun` | only to run the harness from a checkout; the one-line install's binary needs none | <https://bun.sh> (installs to `~/.bun/bin`) |
| `git` | brain sync (skipped for non-git agents) | `sudo apt install git` |
| `tmux` | every agent runs in a tmux session (`run` fails with *"tmux not found on PATH"* if missing) | `sudo apt install tmux` |
| `cron` / `crontab` | the single machine-wide schedule tick | `sudo apt install cron` if missing |
| `lsof`, `curl` | naming what holds the daemon port | `sudo apt install lsof curl` |
| `claude` | the agent the agent *is* — on PATH, or on the agent's `EXTRA_PATH` | see below |

## Speech to text

For the microphone in Talk. `seeyourai speech setup` downloads the model and tries the
whole thing; the two programs are yours to install, as it never uses `sudo`. It prints the
command for your distribution.

| | `ffmpeg` | `whisper-cli` |
|---|---|---|
| Ubuntu 26.10 and newer, Debian 14 | `ffmpeg` | `whisper.cpp-tools` |
| Ubuntu 26.04 | `ffmpeg` | `whisper.cpp` |
| Arch | `ffmpeg` | `whisper-cpp` |
| Alpine | `ffmpeg` | `whisper.cpp` (community) |
| Fedora | `ffmpeg-free` | build it (`whisper-cpp` there is only the library) |
| older Ubuntu and Debian, others | `ffmpeg` | build it |

With Homebrew on Linux, `brew install whisper-cpp` is another way. To build it (`git`,
`cmake` and a C++ compiler; a few minutes):

```bash
git clone --depth 1 https://github.com/ggml-org/whisper.cpp
cd whisper.cpp
cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF
cmake --build build -j2 --target whisper-cli
install -Dm755 build/bin/whisper-cli ~/.local/bin/whisper-cli
seeyourai speech setup
```

## The `claude` CLI — especially with the Claude **desktop app**

The harness launches each agent by running `claude …`. On a server install that's
whatever `claude` is on your PATH. But if you use the **Claude desktop app** on
Linux, there is often **no `claude` on your PATH at all** — the app bundles the
CLI at a versioned path:

```
~/.config/Claude/claude-code/<version>/claude
```

Because the path carries a version, don't hard-code it. Add a small **stable shim**
on your PATH that always execs the newest bundled build:

```bash
mkdir -p ~/.local/bin
cat > ~/.local/bin/claude <<'EOF'
#!/usr/bin/env bash
# Stable shim -> newest Claude CLI bundled by the desktop app.
exec "$(ls -d "$HOME"/.config/Claude/claude-code/*/claude 2>/dev/null | sort -V | tail -1)" "$@"
EOF
chmod +x ~/.local/bin/claude
```

Then point the agent's declaration `EXTRA_PATH` at the shim (plus your package
manager's bin, e.g. Homebrew for tmux):

```bash
seeyourai agent config <agent> set EXTRA_PATH='/home/you/.local/bin:/home/linuxbrew/.linuxbrew/bin'
```

## Interactive first-run prompts will hang a headless agent

This applies on macOS too. An agent has no keyboard, so an interactive prompt on first
launch freezes it. There are **three**, in sequence, and (counter-intuitively)
`--dangerously-skip-permissions` suppresses *none* of them on a fresh config. The
watchdog answers the second one for the agent's own folder; the other two are yours:

1. **Onboarding wizard** (theme picker):
   ```
   Welcome to Claude Code vX.Y.Z
   Let's get started. Choose the text style that looks best with your terminal
   ```
2. **Folder-trust dialog** (first time the CLI opens the agent's `BOT_DIR`):
   ```
   Quick safety check: Is this a project you created or one you trust?
   ❯ No, exit
     Yes, I trust this folder
   ```
3. **Bypass-permissions acceptance** (only for an agent switched to bypass, whose `BOT_CMD`
   uses `--dangerously-skip-permissions`; an agent in auto mode, the default, showed a notice
   here in our runs, not a question):
   ```
   WARNING: Claude Code running in Bypass Permissions mode
   ❯ 1. No, exit   2. Yes, I accept
   ```

Clear them for the config the agent uses (`~/.claude.json` +
`~/.claude/settings.json` by default) *before* starting the agent.

- **Simplest:** run the agent's own launch command (`claude --permission-mode auto`, or
  `claude --dangerously-skip-permissions` for a bypass agent) yourself in a terminal
  once — pick a theme, log in, trust the folder, accept the bypass warning if shown —
  then quit. Later launches are clean.
- **Desktop-app users:** your CLI config may already hold auth (`oauthAccount` is
  set in `~/.claude.json`) even though the wizard still shows, because the app
  never sets the CLI's onboarding/trust flags. Seed both non-interactively:

  ```bash
  # seeds all three gates; does not touch auth
  BOT_DIR=/home/you/bots/<agent>
  python3 - "$BOT_DIR" <<'PY'
  import json,os,sys
  # ~/.claude.json: onboarding, folder trust, bypass-perms accepted
  p=os.path.expanduser('~/.claude.json'); d=json.load(open(p))
  d['hasCompletedOnboarding']=True; d.setdefault('theme','dark')
  d['bypassPermissionsModeAccepted']=True
  e=d.setdefault('projects',{}).setdefault(sys.argv[1],{})
  e['hasTrustDialogAccepted']=True; e['hasCompletedProjectOnboarding']=True
  json.dump(d,open(p,'w'),indent=2)
  # ~/.claude/settings.json: documented bypass-perms key
  sp=os.path.expanduser('~/.claude/settings.json')
  s=json.load(open(sp)) if os.path.exists(sp) else {}
  s['skipDangerousModePermissionPrompt']=True
  json.dump(s,open(sp,'w'),indent=2)
  print('seeded onboarding + trust + bypass-perms for',sys.argv[1])
  PY
  ```

Onboarding and bypass-permissions are once per machine. These are Claude Code's own
files; the keys above can change between its versions.

### Watch for one-time *feature* prompts too

Even after the three gates, a **feature-announcement** prompt can appear on the first launch after a CLI update and block the agent (e.g. *"Try the new fullscreen renderer?"*). Pin the renderer so it never asks (`"tui": "default"` in `~/.claude/settings.json`), and after any major CLI update run `claude` interactively once, then restart the agent.

### Isolated vs. shared CLI config

By default the agent's `claude` shares `~/.claude.json` with your interactive/desktop Claude Code: auth is reused, but the agent and your own sessions share global CLI state. The harness has no per-agent setting for this.

## Service (always-on) — systemd user unit

New agents get a systemd user service so they survive crashes and reboots (`seeyourai agent service <agent> on`; the template stays at `src/templates/services/linux/seeyourai.service.example`).

**On Linux, check the unit's `PATH`.** A user service does not get
your shell's PATH. The template lists the usual places (`~/.bun/bin`,
`~/.local/bin`, Linuxbrew, the system dirs); if `bun`, `tmux` or `claude` lives
elsewhere, add its directory there.

```bash
systemctl --user status  seeyourai-<agent>      # -> Active: active (running)
```

A service is safe to enable while the agent is **already** running in a tmux session: it *adopts* it and supervises from there; `Restart=always` relaunches it if the session dies.

**Units from before `KillMode=process` was in the templates** need it added. Without it
systemd ends everything a unit ever started, and the first agent (or the dashboard) started
the tmux server that every agent is in: stopping that one unit ends them all.
`seeyourai doctor` names such units, and `stop` and `restart` (an agent or the daemon, from
the dashboard too) refuse while one is running.

```bash
systemctl --user edit --full seeyourai-<agent>   # under [Service]:  KillMode=process
systemctl --user edit --full seeyourai-daemon  # the dashboard too
systemctl --user daemon-reload                   # takes effect without a restart
```

Units of other services are not touched. A `KillMode` in a drop-in works; `doctor` reads
only the file itself.

**Running out of memory** ends only the process the kernel kills: the units set
`OOMPolicy=continue`, where systemd's default would restart the whole service and cut off every
job. When the dashboard starts, it gives units written before this the same line in a drop-in,
`seeyourai-oom.conf`, and reloads systemd without restarting anything; a unit or drop-in of
yours that sets `OOMPolicy` is left as it is. It needs systemd 243 or newer.

`systemd-oomd`, the memory guard on Ubuntu and Fedora, works another way: when memory is short
for a while it ends a whole unit. So each job runs in a unit of its own (its AI tool, its setup
step and each check, as `seeyourai-j-….scope` and the like), and the guard ends one job instead
of the service with every job in it. `systemd-cgls --user` shows them. The dashboard's unit also
says `ManagedOOMPreference=avoid`, so the guard takes it last; the same drop-in adds the line,
unless you set it. An older systemd does not heed it from a user's unit. All this works when the
dashboard runs under your systemd user manager. Elsewhere jobs run in the unit of the dashboard
as before, and its log says so. When systemd only did not answer, it is asked again five minutes later.

**Survive reboots with no login** (headless box): enable lingering so the user
manager starts at boot instead of at first graphical login:

```bash
sudo loginctl enable-linger "$USER"
```

`seeyourai doctor` and the installer say when lingering is off (`Linger=no`); neither turns
it on for you.

### No systemd --user (a container, WSL, a minimal VM)

Where `systemctl --user` cannot be reached ("Failed to connect to user scope bus"), there
is no service to install. The installer says so, writes no unit, and runs the dashboard as
a background process instead (`seeyourai daemon start`); the every-minute tick starts it
again if it stops, and after a reboot. Its pid is in `~/.seeyourai/.watchdog/daemon.pid`
and its output in `daemon.log` beside it. `seeyourai daemon status|start|stop|restart`,
`seeyourai update` (it restarts the dashboard on the new version) and `doctor` all work
the same way there.

Only one runs per home: when the tick and a command start it at the same moment, one
starts it and the other says it is already starting.

After a reboot nothing starts it at boot itself. The first tick does, within a minute,
and so does any `seeyourai` command run before that. Where cron does not run either (many
containers have no cron daemon), it comes back only when you run a `seeyourai` command,
such as `seeyourai daemon start`.
