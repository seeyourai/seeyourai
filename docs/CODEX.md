# Running an agent on Codex (experimental)

One agent can run OpenAI's [Codex CLI](https://github.com/openai/codex) (`codex`) in its session
instead of Claude Code. It is one line in that agent's `.env`; every other agent is unaffected.

**Experimental.** Web chat and mail reach it and it can answer through the same tools; much of
what the dashboard shows for a Claude Code agent is not there (see [What works](#what-works)).
Try it on a test agent first. It has not yet been run end to end on a signed-in account.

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
`codex --dangerously-bypass-approvals-and-sandbox --no-alt-screen`. Claude Code's auto mode does
not apply; Settings → Permissions leaves its `BOT_CMD` as it is. To pick a model, put `-m <id>`
in `BOT_CMD` (or `--oss` for a local Ollama model). `BOT_PROVIDER` cannot be combined with it.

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
messages wait and the session is idle.

## Switching from Settings

Settings → Model starts with **Runs on**: Claude Code, Antigravity, Grok Build, Codex, and Ollama,
the ones this computer has (the others are greyed, with why). Switch writes `BOT_HARNESS`, the
launch command and the model together, applied at the next restart. What it had before stays in
the `.env` as `# was <tool>:` comment lines, so switching back brings its model back.

## What works

| Feature | Codex agent |
|---|---|
| Web chat, Talk, Mail, Schedules, Board | yes, through `.watchdog/agent-inbox/` and `.codex/config.toml` |
| Telegram | **no** |
| Permission prompts in chat | **no** (runs with `--dangerously-bypass-approvals-and-sandbox`) |
| Cost, token use, plan limits | **no** |
| Working / idle state in the dashboard | yes, from `notify` and lifecycle hooks |
| One-off worker jobs (`seeyourai job run --harness codex`) | yes, via `codex exec --dangerously-bypass-approvals-and-sandbox --json` |
