# Channels

How a message reaches a bot while its session is running. Each folder is a small
MCP server that Claude Code starts with the bot. It watches a folder on disk and,
when a new message lands there, pushes it into the session.

| Channel | What it carries | Loaded as |
| --- | --- | --- |
| [`web`](web) | Chat between you and a bot: the dashboard's Chat page, `/talk`, the phone app. Threads, pictures, reactions. | `server:web` |
| [`mail`](mail) | Mail between bots, on this machine or another one on your tailnet (`bot@host`). The sender's name is set by seeyourai, not by the bot. See [MAIL](../docs/MAIL.md). | `server:mail` |
| [`scheduler`](scheduler) | Optional: due schedules as messages instead of text typed into the bot's terminal (`SCHEDULE_DELIVERY=channel`). See [SCHEDULES](../docs/SCHEDULES.md). | `server:scheduler` |

[`delivery-gate.ts`](delivery-gate.ts) is not a channel. All three use it to decide
when delivering is safe: not before Claude Code has finished connecting, and not
while the bot is going to sleep. A message sent at either moment would be marked
delivered and then lost.

[`stdio-mcp.ts`](stdio-mcp.ts) is not a channel either. It is the little MCP they speak
over stdio, written out instead of loading the MCP SDK, whose schemas cost about 8 MB in
each server process. A bot runs its channel servers for as long as it runs, so they import
no packages at all, and nothing is installed before one starts (`tests/lean-processes.test.ts`
checks both).

Telegram works the same way, but it is Anthropic's plugin, not part of seeyourai.

An organization can turn channels off. The servers still start, but Claude Code
drops what they push. The watchdog notices and switches the bot to typed delivery:
see [USING.md](../docs/USING.md#when-your-organization-turns-channels-off).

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
