# Running a bot on Grok Build (experimental)

One bot can run xAI's [Grok Build](https://x.ai/cli) (`grok`) in its session instead of Claude
Code. It is one line in that bot's `.env`; every other bot is unaffected.

**Experimental.** Web chat and mail reach it and it can answer through the same tools; much of
what the dashboard shows for a Claude Code bot is not there (see [What works](#what-works)).
Try it on a test bot first. Written against grok 1.0.106. It has not yet been run end to end on a
signed-in account.

## Before you start

On the computer that will run the bot, once, in a terminal:

1. Install grok and run `grok` by itself.
2. Sign in when it asks. grok uses that account's plan.
3. Run `grok` once from inside the bot's folder and say yes when it asks whether to trust that
   folder: grok only loads a folder's hooks and servers once it is trusted.

seeyourai never signs in or trusts a folder for you. If one of these steps is missing, the bot
waits on grok's own screen: the watchdog types nothing while it shows (a line typed there would
answer it), and the log says what it waits on. Answer it in its terminal.

## Turn it on for a bot

In the bot's `.env`:

```sh
BOT_HARNESS=grok
```

Then restart the bot. With no `BOT_CMD` it runs `grok --always-approve --no-alt-screen`.
Claude Code's auto mode does not apply; Settings → Permissions leaves its `BOT_CMD` as it is.
To pick a model, put `-m <id>` in `BOT_CMD`. `BOT_PROVIDER` cannot be combined with it.

## What it is kept from

grok imports a lot of Claude Code's setup by default: skills, rules, `CLAUDE.md`, hooks, MCP
servers and plugins, **including a Telegram plugin**, which would start a second poller on the
owner's bot. So every launch is set up to give grok only the bot's own mail and web servers.
Nothing is written to `~/.grok` or `~/.claude`; each of these applies to this bot's process only:

| Mechanism | What it does |
|---|---|
| Environment: `GROK_{CLAUDE,CURSOR}_{SKILLS,RULES,AGENTS,MCPS,HOOKS}_ENABLED=0` | turns off every Claude and Cursor import cell (an environment variable beats config files) |
| `.grok/config.toml` in the bot's folder | declares the mail and web servers, and `[plugins] disabled` names every Claude Code and grok plugin found on this computer, always `telegram` and `bot-mesh`. The names are worked out at each start |
| Environment: `TELEGRAM_*` removed, `TELEGRAM_STATE_DIR` pointed at an empty folder | even a server that starts has no token and no state to poll |
| Environment: telemetry, error reporting, trace upload and the auto-updater off; a `GROK_CONFIG` overlay turns telemetry off too | nothing is sent, and grok does not update under a running bot |
| `--leader-socket` in the bot's own state folder | the bot has its own grok background process; a shared one would hold another process's configuration |
| A check before each launch | `grok inspect --json` is read with the launch's own environment (it starts no server). If it lists an MCP server that is not from the bot's own folder, one named telegram anywhere, or a plugin that brings servers or hooks, the bot is **not started** and the log says what grok would have started |

What the environment cannot reach: grok has no environment variable for its Codex cells
(`compat.codex.skills` and `.hooks`, user config only). They only read `~/.codex` skills and
hooks, never MCP servers, and are not set here. A `.mcp.json` in the bot's folder is read by grok
whatever the cells say: its servers named `mail` or `web` are replaced by ours, any other is
caught by the check above.

## What seeyourai sets up

In the bot's folder, at each start (a folder git ignores):

```
.grok/
  config.toml        the mail and web servers, and the plugins kept off
  hooks/seeyourai.json   SessionStart, UserPromptSubmit, Stop, StopFailure, StopCancelled
  skills/seeyourai/  a copy of the built-in seeyourai skill
```

grok reads `CLAUDE.md` and `AGENTS.md`, but skills only from `.agents/skills/`. A bot with a real
`.claude/skills/` folder and no `.agents/skills` gets `.agents/skills` as a link to it.

## How a message reaches it

Same as [Antigravity](ANTIGRAVITY.md#how-a-message-reaches-it): the mail and web servers write
each message to `.watchdog/agent-inbox/`, and grok's own hooks hand them over. When it is about
to stop, the `Stop` hook answers `{"decision":"block","reason":...}` with the waiting messages in
the usual `<channel ...>` envelope, which keeps it going. A message that arrives while it is idle
needs a turn: the watchdog types one fixed line when the hooks say it is idle and something
waits, and one start line after each launch, because grok starts the servers on its first turn.

Settings → Model starts with **Runs on**: Claude Code, Antigravity, Grok Build and Ollama, the ones this computer has (the others are greyed, with why). Picking one lists its models; the warning under the button says what the bot loses, and Switch writes `BOT_HARNESS`, the launch command and the model together, applied at the next restart. What it had before stays in the `.env` as `# was <tool>:` comment lines, so switching back brings its model back.

## What works

| | Grok Build bot |
|---|---|
| Web chat and Talk, mail from other bots | yes, through the hooks above |
| Schedules | yes, typed into its terminal; the Schedule page does not show the run |
| Start, stop, restart, crash alerts | yes |
| "Working" on Home, model on Home | yes, from its hooks |
| Its instructions and skills | `AGENTS.md` / `CLAUDE.md`; skills from `.agents/skills/` and `.grok/skills/` |
| Telegram | no |
| Cost, token use, plan limits, signed-out alert, sub-agent count | no |
| Permission prompts in chat | no |

## Troubleshooting

- **The bot does not start; the log says "NOT launched".** grok would have started a server or
  plugin that is not the bot's own. The log names it. Remove or disable it (`grok mcp list`,
  `grok plugin list`), then restart the bot.
- **Nothing happens on a message.** Look in `.watchdog/agent-inbox/`: a file still there was not
  handed over. `.watchdog/grok-state.json` shows what the hooks last saw. No file at all means
  grok never ran a hook: is the folder trusted, and is `.grok/hooks/seeyourai.json` there?
- **The bot stops at a trust or sign-in screen.** Answer it in its terminal
  (`seeyourai bot attach <name>`), then it carries on.
