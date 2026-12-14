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
4. If Codex reports that the generated hooks need review, open `/hooks` in the agent's terminal
   and trust the See Your AI hooks. [Codex hook setup](https://developers.openai.com/codex/hooks)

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
  hooks.json       SessionStart, UserPromptSubmit, Stop, Interrupt, SessionEnd hooks
  skills/seeyourai/ a copy of the built-in seeyourai skill
```

Codex reads `AGENTS.md` and `.agents/skills/` natively. If an older agent only has `CLAUDE.md` or
`.claude/skills/`, seeyourai links `AGENTS.md` and `.agents/skills` to them.

Codex does not follow the `@file` imports in `CLAUDE.md`. At each start seeyourai writes
`AGENTS.override.md` (which Codex reads in place of `AGENTS.md`) with those files filled in. It is
generated and git-ignored; `CLAUDE.md` and `AGENTS.md` are never changed.

The same rules Claude Code reads from `.claude/rules/` reach Codex as a `seeyourai:rules` block: in `AGENTS.override.md` when that is generated, otherwise in `AGENTS.md` (an override would hide a hand-written `AGENTS.md`). Text outside the markers is never changed.

## How a message reaches it

The agent's mail and web MCP servers write messages to `.watchdog/agent-inbox/`. The Codex
`Stop` hook hands them over as a continuation. Pending files stay available for retry if the
continuation is interrupted before Codex returns to `Stop` in the same turn.
If Codex already acted on a message before the interruption, it may act on it again or send
another reply when the message is retried.

The lifecycle hooks and `notify` record activity in `.watchdog/codex-state.json`. When a
message is waiting and Codex is idle at an empty composer, the watchdog sends a fixed line
to start a turn. The mail server reports live presence under the agent's own name. Codex
replies with the web `reply` tool using the original thread, or with `send_mail` using the
original sender and conversation ID.

Codex starts these MCP servers from its shared app-server daemon, not from the agent's
terminal, so they are not under the agent's tmux pane. The mailbox check counts a server as the
agent's when its environment names the agent and its agent inbox (`BOT_NAME`,
`BOT_CHANNEL_DELIVERY=hook`, `BOT_AGENT_INBOX`). The daemon can keep a server from an earlier
session alive: before each launch the watchdog stops this agent's mail and web servers that are
bound to anything else, and a mail server whose client is Codex but that has no agent inbox
leaves mail in the inbox rather than claiming it.

## Switching from Settings

Settings → Model starts with **Runs on**: Claude Code, Antigravity, Grok Build, Codex, and Ollama,
the ones this computer has (the others are greyed, with why). Switch writes `BOT_HARNESS`, the
launch command and the model together, applied at the next restart. What it had before stays in
the `.env` as `# was <tool>:` comment lines, so switching back brings its model back.

## What works

| Feature | Codex agent |
|---|---|
| Web chat, Talk, Mail, Schedules, Board | Existing channel and tool support. Inbox and hook delivery tested with a fake CLI. |
| Telegram | yes, when the agent has a `TELEGRAM_BOT_TOKEN` of its own: [Telegram](TELEGRAM.md#an-agent-on-antigravity-grok-build-or-codex) |
| Permission prompts in chat | **no** (runs with `--dangerously-bypass-approvals-and-sandbox`) |
| Model and reasoning effort | New agent and Settings |
| Plan limits | Capacity → Refresh or `seeyourai limits`. Shows the weekly window and the 5-hour window where available. Reads the ChatGPT account via app-server without a model turn and caches the result for 60 seconds. |
| Per-agent cost and token use | **no** |
| Working / idle state in the dashboard | yes, from `notify` and lifecycle hooks |
| One-off worker jobs (`seeyourai job run --harness codex`) | yes, via `codex exec --dangerously-bypass-approvals-and-sandbox --json` |
