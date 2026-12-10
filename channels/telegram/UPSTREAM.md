# Upstream: Anthropic's Telegram plugin

This channel is Anthropic's official Telegram channel plugin for Claude Code, copied in and
patched. We follow upstream on purpose: we read what they changed and carry it over, instead
of rewriting.

| | |
| --- | --- |
| Source | `anthropics/claude-plugins-official`, `external_plugins/telegram/server.ts` |
| Version | 0.0.7 |
| sha256 of that `server.ts` | `d902d7195a527b579b889cfdbf251fc24fd224a68e319ac6b7c3b691515c3458` |
| Unmodified copy | [`upstream/server-0.0.7.ts.txt`](upstream/server-0.0.7.ts.txt) |
| Our version of it | [`telegram.ts`](telegram.ts) (every change marked `PATCH(seeyourai)`) |
| Licence | Apache-2.0, [`LICENSE`](LICENSE), [`NOTICE`](NOTICE) |

## What we changed

1. **No packages.** Upstream imports `@modelcontextprotocol/sdk`, `zod` and `grammy`, and its
   start script runs `bun install` on every launch. Ours speaks MCP with
   [`../stdio-mcp.ts`](../stdio-mcp.ts) and the Bot API with [`bot-api.ts`](bot-api.ts), a small
   client shaped like grammY (`Bot`, `Context`, `InlineKeyboard`, `InputFile`, `GrammyError`) so
   upstream's handler code reads the same. Nothing is installed at launch, it runs inside the
   compiled binary, and the process stays small, like the other channels.
2. **One poller per token** ([`poller-lock.ts`](poller-lock.ts)). A lock file keyed by a hash of
   the token, so two bots given one token are caught too, not just a second copy of one bot.
   While another live process holds it, this one does not poll, logs it and tells the operator.
   Upstream's own `bot.pid` handling (stop a stale copy of the same bot) is kept, and also
   recognises our server run from the binary.
3. **409 Conflict is never given up on.** Upstream exits its poll loop after 8 conflicts, and
   resets its attempt count at every start, so in practice it retried with no backoff. Ours
   backs off 1 s, 2 s, 4 s … up to a minute, resets only after a poll that worked, logs every
   conflict, and tells the operator once per episode (and again when it recovers).
4. **Delivery gate** ([`../delivery-gate.ts`](../delivery-gate.ts)). Polling starts only after
   Claude Code's `notifications/initialized`, so nothing is pushed into a session that would
   drop it, and polling waits while the harness is putting the bot to sleep.
5. **Permission prompts go to the admin chats only** ([`permissions.ts`](permissions.ts)), and
   only they can answer, by button or by `yes abcde`. Upstream sends them to everyone on the
   allowlist. The prompt says which bot asks, why, and the exact command or file; upstream's
   said only the tool name. Who is an admin: `permissionChats` in `access.json`, else a
   `permission-chats` file in the state dir (the format of a hand patch some installs carried),
   else `TELEGRAM_CHAT_ID`, else `TELEGRAM_ADMIN_CHAT_ID`, else the only person on the
   allowlist; always narrowed to paired chats.
6. **Small ones.** `access.json` keys this file does not know are kept on save; pairing replies
   and `/start` name `seeyourai bot access <bot> pair <code>` instead of the plugin's skill; a
   missing token throws for [`server.ts`](server.ts) to report instead of exiting mid-module;
   environment, fetch, clock and stdio are options, for tests.

7. **History in the bot's repo.** With `HISTORY_TO_REPO=on`, each message in and out (and each
   edit) is also written to `<BOT_DIR>/history/telegram/<chat_id>.jsonl` in the Bot API's
   message shape, photos and sent files kept by sha256 ([`docs/SYNC.md`](../../docs/SYNC.md)).
   Off by default; beside delivery, never on its path.

8. **Typed delivery** ([`typed.ts`](typed.ts)). With `BOT_CHANNEL_DELIVERY=inject` (an agent whose Claude
   Code drops channel messages: a local model, or channels turned off) each message the gate lets
   through is typed into the agent's session by `seeyourai internal inject` instead of being
   pushed. The gate, `access.json` and pairing are not touched. The answer is sent by the
   reply-fallback hook ([`docs/TELEGRAM.md`](../../docs/TELEGRAM.md#an-agent-on-a-local-model)).

Not changed: the `<channel source="telegram" …>` messages and their attributes, the four tools
and their schemas, `access.json`, pairing, groups and mentions, attachments, chunking,
`reply_to`, files, typing, the ack reaction, edits, the `approved/` folder, static mode.

## Taking a new upstream release

`seeyourai doctor` tells you when one is out: when Claude Code's copy of the official plugin on
this machine is newer than the version above (or claims it but has another hash), it shows a
Telegram note pointing here. It reads the version and hash from the table above.

1. `bun scripts/telegram-upstream.ts [path/to/new/server.ts]` (default: the copy Claude Code
   keeps under `~/.claude/plugins/marketplaces/`). It prints the upstream change, base to new.
2. Carry each change into `telegram.ts` by hand, next to the code it changes. Upstream fixes
   come over as they are; where one touches a patched spot, keep the patch's intent.
3. Replace `upstream/server-0.0.7.ts.txt` with the new file (renamed to its version), and update
   the version and hash above.
4. Run the tests (`tests/telegram-channel.test.ts`): they are the parity check.
