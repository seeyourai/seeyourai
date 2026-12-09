# Running an agent on Codex

One agent can run OpenAI's [Codex CLI](https://github.com/openai/codex) (`codex`) in its session
instead of Claude Code. It is one line in that agent's `.env`; every other agent is unaffected.

Model discovery and plan usage have been checked with the signed-in Codex CLI. Web chat, mail
and the watchdog's wake path have been tested with a fake CLI. Live channel delivery remains
experimental.

## Before you start

On the computer that will run the agent, once, in a terminal:

1. Install `codex` and run `codex` by itself.
2. Sign in when it asks (or use `--oss` in `BOT_CMD` for a local model via Ollama without signing in).
3. Run `codex` once from inside the agent's folder and say yes if it asks whether to trust that
   folder: project `.codex/` config and hooks apply once the folder is trusted.

seeyourai never signs in or trusts a folder for you. If one of these steps is missing, the agent
waits on codex's own screen: the watchdog types nothing while it shows, and the log says what it
waits on. Answer it in its terminal.

## Turn it on for an agent

In the agent's `.env`:

```sh
BOT_HARNESS=codex
```

Then restart the agent. With no `BOT_CMD` it runs
`codex --dangerously-bypass-approvals-and-sandbox --no-alt-screen`. The watchdog appends a starter
prompt at launch so Codex opens a fresh session in the agent's folder. The watchdog leaves the
Agent command center and working-directory resume prompt for the owner if either appears.
Claude Code's auto mode does not apply. Choose a model in New agent or Settings.
**System default** lets Codex choose.
The model goes into `BOT_CMD` as `-m <id>` and an explicit effort goes in as
`-c model_reasoning_effort=<level>`. The picker offers the reasoning levels reported for the selected
model. The CLI can fall back to a cached or bundled catalog when a refresh fails.
For a local Ollama model, use `--oss` in `BOT_CMD`. `BOT_PROVIDER` cannot be combined with Codex.

## What seeyourai sets up

In the agent's folder, at each start (`.codex/` is gitignored):

```text
.codex/
  .gitignore       ignores everything under .codex/
  config.toml      notify command (turn-end detection) and mail/web MCP servers
  hooks.json       SessionStart, UserPromptSubmit, Stop, SessionEnd hooks
  skills/seeyourai/ a copy of the built-in seeyourai skill
```

Codex reads `AGENTS.md` and `.agents/skills/` natively. If an older agent only has `CLAUDE.md` or
`.claude/skills/`, seeyourai links `AGENTS.md` and `.agents/skills` to them.

## How a message reaches it

Same as [Antigravity](ANTIGRAVITY.md#how-a-message-reaches-it) and [Grok Build](GROK.md): the mail
and web servers write each message to `.watchdog/agent-inbox/`, and `.codex/hooks.json` (`Stop`)
hands them over. `notify` in `.codex/config.toml` (`agent-turn-complete`) and the lifecycle hooks
record `busy` / `idle` in `.watchdog/codex-state.json`, so the watchdog types the wake line when
messages wait and the session is idle. File changes wake the watchdog immediately and it checks
once a second as a fallback. Codex starts independently of the launch queue for Claude's plugin cache.

## Switching from Settings

Settings → Model starts with **Runs on**: Claude Code, Antigravity, Grok Build, Codex, and Ollama,
the ones this computer has (the others are greyed, with why). Switch writes `BOT_HARNESS`, the
launch command and the model together, applied at the next restart. What it had before stays in
the `.env` as `# was <tool>:` comment lines, so switching back brings its model back.

## What works

| Feature | Codex agent |
|---|---|
| Web chat, Talk, Mail, Schedules, Board | Existing channel and tool support. Inbox and hook delivery tested with a fake CLI. |
| Telegram | **no** |
| Permission prompts in chat | **no** (runs with `--dangerously-bypass-approvals-and-sandbox`) |
| Model and reasoning effort | New agent and Settings |
| Plan limits | Capacity → Refresh or `seeyourai limits`. Shows the weekly window and the 5-hour window where available. Reads the ChatGPT account via app-server without a model turn and caches the result for 60 seconds. |
| Per-agent cost and token use | **no** |
| Working / idle state in the dashboard | yes, from `notify` and lifecycle hooks |
| One-off worker jobs (`seeyourai job run --harness codex`) | yes, via `codex exec --dangerously-bypass-approvals-and-sandbox --json` |
