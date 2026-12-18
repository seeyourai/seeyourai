# Channels

How a message reaches a bot while its session is running. Each folder is a small
MCP server that Claude Code starts with the bot. It watches a folder on disk and,
when a new message lands there, pushes it into the session.

| Channel | What it carries | Loaded as |
| --- | --- | --- |
| [`web`](web) | Chat between you and a bot: the dashboard's Chat page, `/talk`, the phone app. Threads, pictures, reactions. | `server:web` |
| [`mail`](mail) | Mail between bots, on this machine or another one on your tailnet (`bot@host`). The sender's name is set by seeyourai, not by the bot. See [MAIL](../docs/MAIL.md). | `server:mail` |
| [`scheduler`](scheduler) | Optional: due schedules as messages instead of text typed into the bot's terminal (`SCHEDULE_DELIVERY=channel`). See [SCHEDULES](../docs/SCHEDULES.md). | `server:scheduler` |
| [`telegram`](telegram) | Telegram: seeyourai's copy of Anthropic's official Telegram plugin, with patches (below). Same messages, tools and `access.json` as the plugin. | `server:telegram` |
| [`buzz`](buzz) | Buzz, the chat app: messages from a Buzz agent, and posts back with `reply`. One setting for the whole computer (below). | `server:buzz` |

[`delivery-gate.ts`](delivery-gate.ts) is not a channel. All of them use it to decide
when delivering is safe: not before Claude Code has finished connecting, and not
while the bot is going to sleep. A message sent at either moment would be marked
delivered and then lost.

[`stdio-mcp.ts`](stdio-mcp.ts) is not a channel either. It is the little MCP they speak
over stdio, written out instead of loading the MCP SDK, whose schemas cost about 8 MB in
each server process. A bot runs its channel servers for as long as it runs, so they import
no packages at all, and nothing is installed before one starts (`tests/lean-processes.test.ts`
checks both).

## Telegram: `server:telegram`

Telegram used to be only Anthropic's plugin (`plugin:telegram@claude-plugins-official`). That
plugin has to be installed on each machine (when it isn't, the bot has no Telegram and nothing
says so), runs `bun install` every time it starts (bots starting together collide in one
`node_modules`, and the loser never starts), and updates itself underneath the bots.

[`telegram`](telegram) is the plugin's server copied into seeyourai and patched
([UPSTREAM.md](telegram/UPSTREAM.md) has the list and how to take a new upstream release). It
is built into seeyourai like the other channels, so it needs no install and changes only when
seeyourai is updated. It keeps the plugin's `<channel source="telegram" …>` messages, its tools
(`reply`, `react`, `edit_message`, `download_attachment`) and its `access.json` in the bot's
`TELEGRAM_STATE_DIR`. On top of the plugin:

- **One poller per token.** A lock file keyed by the token; a second process does not poll, and
  says so in its log and to the operator on Telegram. A 409 Conflict is retried forever, backing
  off to a minute, logged every time and told to the operator once.
- **Nothing before the session is ready.** It starts polling only after Claude Code has
  finished connecting (the delivery gate), so a message sent while the bot was down is not lost.
- **Permission prompts go to the admin only.** Not to everyone on the allowlist: to
  `permissionChats` in `access.json` if set, else the bot's own chat (`TELEGRAM_CHAT_ID`). Only
  they can answer. Each prompt says which bot asks, why, and the exact command.

- **Typed delivery** ([`telegram/typed.ts`](telegram/typed.ts)). For an agent whose Claude Code drops
  channel messages (a local model), each message that passed the same gate is typed into its session
  instead of pushed; see [TELEGRAM.md](../docs/TELEGRAM.md#an-agent-on-a-local-model).

To switch a bot, see [TELEGRAM.md](../docs/TELEGRAM.md#switching-a-bot-to-servertelegram).

An organization can turn channels off. The servers still start, but Claude Code
drops what they push. The watchdog notices and switches the bot to typed delivery:
see [USING.md](../docs/USING.md#when-your-organization-turns-channels-off).

## Buzz: `server:buzz`

Buzz, the chat app, has one identity per computer, so there is no secret per
agent as with Telegram: one setting for the computer says which agents Buzz may reach, **all
agents** (also ones made later) or **pick agents**. It is under Computers in the dashboard, each
agent's Settings page shows whether it is on, and `seeyourai buzz status | on | off` does the same.

Turning an agent on does three things (`src/lib/buzz`): the `buzz` app token may talk to it,
its `.mcp.json` gets the `buzz` server, and its `BOT_CMD` loads `server:buzz`. Off undoes each.
The agent has to restart to load the channel; nothing restarts it for you.

The server talks to Buzz's plugin through folders under `$SEEYOURAI_HOME/buzz/`
(`agents/<agent>/inbox`, `outbox`, `presence`, `presence-others`, and `listener`, written by the plugin's bridge).
A message in `inbox/` arrives as `<channel source="buzz" channel thread message_id from owner ts>`;
`reply` queues a post in `outbox/`. While no channel is running (`presence` is stale), the bridge
sends the message to the agent's web chat instead.

Known gap: where an organization turns channels off and seeyourai types messages instead (above),
a pushed Buzz message does not reach the session. The server then writes no `presence`, so Buzz
falls back to the web chat; delivering Buzz messages through the typed path, as web does, is still to do.

## What is Claude-specific

Each channel has three parts, and only one of them depends on Claude Code:

- **Storage**: messages are plain files (an inbox per bot, a file per chat thread).
  Anything can read and write them.
- **Tools**: `reply`, `react`, `send_mail`, `incoming_mail` and `schedule_done` are
  ordinary MCP tools.
- **The push**: waking a session when a message arrives uses Claude Code's
  [channels](https://code.claude.com/docs/en/channels) feature (the
  `claude/channel` capability), a research preview, loaded with
  `--dangerously-load-development-channels`.

Another agent tool could use the storage and tools as they are; it would need its own
way to wake the bot.
