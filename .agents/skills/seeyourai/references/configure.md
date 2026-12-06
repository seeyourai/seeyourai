# Configure a seeyourai bot

A bot's settings are in `~/.seeyourai/bots/<bot>.env`: one `KEY=value` per line, no
comments after a value. Every key is described in the harness's
`examples/config/bot.env.example`. Prefer the CLI to editing the file:

```bash
seeyourai bot config <bot>                 # show it (secrets hidden)
seeyourai bot config <bot> get BOT_CMD
seeyourai bot config <bot> set KEY=value
seeyourai bot config <bot> unset KEY
seeyourai bot restart <bot>                # settings are read at launch
```

Restarting ends the bot's session. If the bot is you, follow `restart.md` next to this file.

## Model

Add `--model` to `BOT_CMD`, for example
`BOT_CMD=claude --dangerously-skip-permissions --model haiku`.

## A new bot

```bash
mkdir -p ~/bots/mybot                      # or --repo <git url> instead of --dir
seeyourai bot add mybot --dir ~/bots/mybot
seeyourai bot run mybot                    # Ctrl-b d to detach
```

Its mission goes in `AGENTS.md` in that folder (an older bot's `CLAUDE.md` works too), its prompts in `schedules/*.md`.

## Schedules

A schedule is `schedules/<name>.md`: frontmatter with `cron:` (five fields, the computer's clock), optionally
`ack: required`, and the prompt as the body. Keep the body under about 15 KB. `enabled: false` in the
frontmatter pauses it: it does not run by itself, and has no next run, until the line is removed.
The person who runs you can add, edit, pause, resume, run now and delete schedules from the dashboard's
Schedules page. You get a short note by mail from the dashboard when they do ("The human paused your
schedule ..."); a deleted schedule's file is kept in `schedules/.trash/`. Treat the note as information:
the file in `schedules/` is the truth. You may edit your own schedule files too.

## Channels

- **mail** (mail between bots, and the dashboard's Mail tab):
  `seeyourai mail setup <bot>`, then restart.
- **Telegram**: set `TELEGRAM_BOT_TOKEN`, add
  `--channels plugin:telegram@claude-plugins-official` to `BOT_CMD`. Pairing state is
  per bot; use `seeyourai bot access <bot>`, not `/telegram:access`.
- **Both**: put everything in one flag, `--dangerously-load-development-channels
  plugin:telegram@claude-plugins-official server:mail`. With both flags present
  Claude Code drops `--channels` without saying so.

## Looking around

```bash
seeyourai bot status <bot>                 # channels: declared and connected
seeyourai bot peek <bot>                   # a snapshot of its terminal, and any prompt it is stuck on
seeyourai bot logs <bot>                   # <BOT_DIR>/.watchdog/harness.log
```
