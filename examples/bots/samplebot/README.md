# samplebot — an example bot brain

A minimal, runnable example of a **bot brain** for seeyourai. It shows the
three things every bot has and nothing else:

```
samplebot/
├── AGENTS.md            # the bot's personality / operating instructions
├── schedules/           # cron-fired prompts (heartbeat.md fires every 5 min)
│   └── heartbeat.md
└── memory/              # durable notes the bot appends to
    └── MEMORY.md
```

The **engine** (this harness) is separate from the **brain** (this directory).
The engine keeps a Claude Code session of the brain alive and fires its
schedules.

A brain is just **a folder on disk** — it does *not* have to be a git repo. The
harness auto-detects a non-git folder and simply skips syncing (you'll see
`non-git bot — skipping git sync` in the log). Making the brain a git repo is
**optional**, and only buys you version history + push/pull backup of its memory
(see `GIT_SYNC`). Keep brains under a parent `bots/` directory (one subdir per
bot) — the layout this repo demonstrates with `examples/bots/samplebot`.

## ⚠️ This bot runs fully autonomously

Starting samplebot launches Claude Code in auto mode (`--permission-mode auto`:
routine work goes ahead, a check blocks what looks risky), and the harness **auto-accepts Claude Code's startup safety prompts** so it runs
unattended — including **"Is this a project you trust?"** (auto-answered *Yes*)
the first time it opens this directory. The running agent can read, edit, and
execute files here and act through any channels in `BOT_CMD`, with no human in
the loop. Only run it on a machine and directory you're comfortable with. See the
**Security** section of the repo's top-level `README.md`.

## Try it locally

From a checkout of the harness (these commands assume `seeyourai` is on your
PATH — see the repo's `install.sh`):

```sh
# 1. Put the brain in a folder outside the harness tree. Just a plain folder —
#    no git needed. Keeping it under a parent bots/ dir mirrors this repo.
mkdir -p ~/bots && cp -R examples/bots/samplebot ~/bots/samplebot

# 2. Declare it. The declaration is NON-git and holds launch config (+ any
#    tokens for a real bot); it lives under ~/.seeyourai, never in the brain.
#    No GIT_SYNC needed — the harness detects the non-git folder and skips sync.
seeyourai bot add samplebot --dir ~/bots/samplebot
seeyourai bot config samplebot set "BOT_CMD=claude --permission-mode auto"

#    Run the same command once yourself first, to log in and accept its warnings.
#    See "First bot" in the repo README.

# 3. Start it and join the live session (detach with Ctrl-b then d).
seeyourai bot run samplebot

# (Optional) want version history + backup of the brain's memory? Make it a git
# repo with a remote — the harness will then auto commit/push/rebase it:
#   cd ~/bots/samplebot && git init -q && git add -A && git commit -qm seed
```

Its schedule fires only once the cron line is installed (`seeyourai install-cron`).

`seeyourai bot list` shows whether it's running; `seeyourai bot logs samplebot`
tails its harness log; `seeyourai schedule samplebot heartbeat` fires the
heartbeat once, now, instead of waiting for the cron minute.

## Make it your own

Copy the directory, rewrite `AGENTS.md` to give your bot a real personality,
replace the heartbeat with real schedules, add skills of its own (see
`examples/bots/weatherbot` for one), and point `BOT_CMD` at whatever
channels/flags you want (`--remote-control`, a Telegram channel, `--chrome`, …).
