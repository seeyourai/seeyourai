# Telegram

Everything about running an agent on Telegram with the harness — the setup, and the
handful of **non-obvious platform gotchas** nothing else warns you about. Most of these aren't seeyourai quirks; they're Telegram Bot API +
BotFather behavior.

*Requires Claude Code v2.1.80+; channels are a research preview and may change.*

## Setup — a fresh agent on Telegram

From the dashboard, the agent page's **Config → Telegram** section does steps 1, 2
and 6: save the token, test it (a `getMe` call, which never reads messages), turn
the channel on or off in `BOT_CMD` (applies at the next restart), and edit the
policy and allowlist. It also warns when another agent has the same token. The
steps below are the same thing from the command line.

![The agent page's Telegram section, with example data: on, token tested, a warning that another agent shares the token, and a two-id allowlist](media/telegram-form.webp)

An agent on a local model ([Ollama](OLLAMA.md)) gets Telegram too, a different way: see [An agent on a local model](#an-agent-on-a-local-model) below. So does one on [Antigravity, Grok Build or Codex](#an-agent-on-antigravity-grok-build-or-codex). The steps are the same.

1. **Token:** DM [@BotFather](https://t.me/BotFather) → `/newbot` → copy the token.
   ```bash
   seeyourai agent config <agent> set TELEGRAM_BOT_TOKEN=123456:ABC...
   ```
2. **Enable the channel** in the dashboard or add `server:telegram` to the `--dangerously-load-development-channels` list in `BOT_CMD`.
3. **Set the operator** — who gets the "back online" ping and the harness's alerts
   (see below). Once per machine, and before the agent starts, or its own poller may
   take the code:
   ```bash
   seeyourai admin enroll          # prints a code to DM to the agent
   ```
4. **Start it:** `seeyourai agent run <agent>`.
5. **Pair yourself** — you never need to know your numeric id: DM the agent anything →
   it replies with a 6-char code → approve it:
   ```bash
   seeyourai agent access <agent> pair a1b2c3
   ```
6. **Lock it down** once the right people are in:
   ```bash
   seeyourai agent access <agent> policy allowlist
   ```

## An agent on a local model

Claude Code turns channels off for any model that isn't Anthropic's, so a local-model agent is never *pushed* a Telegram message and can't count on the channel's reply tools. It gets Telegram by **typed delivery** instead, the way [web chat](OLLAMA.md#how-a-web-message-arrives) already reaches it:

- The launch loads seeyourai's own `server:telegram` for such an agent, also when `BOT_CMD` names the plugin (the plugin can't work there; `BOT_CMD` keeps what you wrote, for a switch back to Claude). The same typed delivery is used for an agent on Claude whose organization has channels turned off ([Using](USING.md#when-your-organization-turns-channels-off)); that agent answers with `reply`, since the final-text hook below is for local models only.
- Who may write is exactly what it is on Claude, decided before delivery by the same gate and the same `access.json`: pairing, the allowlist, the DM policy, group policy and `requireMention`. A message from someone not allowed is never typed.
- Each allowed message is typed into the agent's tmux session in the same `<channel source="telegram" chat_id="…" message_id="…" …>` tag, one at a time: the next is typed when the agent's turn is over. One that can't be typed yet is kept in `typed-queue.json` of the state folder and retried, and survives a restart. After a minute of trying (ten when the agent is only busy) the sender is told in the chat.
- **The answer:** the agent may call `reply` (the tools work as on Claude). When a turn ends without it, the turn's final text is sent to the chat for it, as a reply to the message, by the same hook that posts web answers (`BOT_PROVIDER_REPLY_FALLBACK`, on by default). It is sent only to a chat `access.json` still allows. A turn that failed, or that left no answer, tells the chat to send it again, once.
- **A merged turn never crosses origins.** Several messages from the same chat in one turn get one answer. If a turn holds messages from more than one origin (two chats, or a chat and a web thread), the text goes nowhere and each sender is told to send again.

Limits: messages arrive one at a time (no live typing), so the agent is slow to answer when it is on a long turn; there are no permission buttons (permission prompts stay on the agent's terminal and dashboard, [Ollama](OLLAMA.md)); a photo reaches it as a line `[attached image: <path>]`, another file by `download_attachment`; and the final text is sent as plain text, with no Markdown.

## An agent on Antigravity, Grok Build or Codex

These tools are not pushed channel messages either, so Telegram reaches them the way mail and web chat do: through the agent inbox and the tool's hooks ([Codex, Grok Build and Antigravity](AGENT-TOOLS.md)). Switching an agent to one of them keeps its Telegram: nothing to set up beyond the `TELEGRAM_BOT_TOKEN` it already has in its `.env`.

- With a token, the agent's launch adds seeyourai's own telegram server (the one used for Claude Code agents) to the servers of its plugin or project file, next to mail and web. Without a token there is no telegram server.
- Each message from an allowed sender is written to the agent inbox in the usual `<channel source="telegram" chat_id="…" message_id="…" …>` tag and handed over by the hooks (the agent is woken if it is idle). Who may write is decided before that, by the same gate and the same per-agent `access.json`: pairing, allowlist, DM and group policy. A stranger's message is never written.
- The agent answers with the server's `reply`, `react`, `edit_message` and `download_attachment` tools. There is no final-text fallback (that is for local models), and no permission buttons.
- **The token:** it is the agent's own, written (mode 0600) to `$TELEGRAM_STATE_DIR/.env`, which only the telegram server reads. It is not put in the tool's config files, and the tool's own environment still has `TELEGRAM_*` removed, so Claude's Telegram plugin, were it to start, finds no token. One poller per token on a computer: a second server given the same token waits instead of polling. The server only polls out to Telegram; it opens no port.

seeyourai's own server also puts `own_words` on each message in, for every agent: `no` when it was forwarded, sent through another bot, or holds a quote or code. Only a `yes` can prove that [a rule is from your own words](BRAIN.md#a-rule-the-agent-takes-from-your-words). Edits and deletes of your messages do not reach the agent: what counts is the text as you first sent it.

## Sleeping an agent with Telegram

[Sleep when idle](USING.md#sleep-when-idle) stops an idle agent's session. Claude Code's stock
Telegram plugin polls only while that session runs, so an agent on the plugin **cannot sleep** (the
Put to sleep item says so). The built-in channel can:

1. **Switch it:** agent page → Telegram → **Use the built-in channel**, or edit `BOT_CMD` as in the
   next section. Same tools (`reply` with `chat_id`, `text`, `files`, `reply_to`; `react`;
   `edit_message`; `download_attachment`) and the same per-agent `access.json`, so its
   instructions keep working. Restart the agent to apply.
2. **What changes:** while the agent sleeps, the seeyourai service polls Telegram for it (one
   poller per token). A message from someone in its `access.json` wakes it, and the held messages
   are delivered, in order, once it has started. Messages from anyone else are dropped as always
   and never wake it. While asleep, a stranger cannot get a pairing code (the agent must be awake
   to give one). If another process polls the same token, the service logs a 409 Conflict.

## Switching an agent to `server:telegram`

`server:telegram` is seeyourai's own copy of the plugin, patched
([channels/README.md](../channels/README.md#telegram-servertelegram)): nothing to install, one
poller per token, no message lost at startup, permission prompts only to the admin. Messages,
pairing and `access.json` stay as they are. The dashboard leaves enabled plugin setups in place.

Switch **one agent at a time**, and let it settle before the next. Never restart a fleet as a
wave.

1. In the agent's `BOT_CMD`, take out `plugin:telegram@claude-plugins-official` and add
   `server:telegram` to `--dangerously-load-development-channels` (Claude Code loads `server:`
   channels only from that flag):
   ```
   # before
   claude --dangerously-load-development-channels plugin:telegram@claude-plugins-official server:mail server:web
   # after
   claude --dangerously-load-development-channels server:mail server:web server:telegram
   ```
2. Restart that agent: `seeyourai agent restart <agent>`. At launch the harness adds the `telegram`
   server to the agent's `.mcp.json`, and turns the plugin off for that agent by setting
   `"enabledPlugins": {"telegram@claude-plugins-official": false}` in the agent's
   `.claude/settings.local.json` (your other keys stay). That matters when the plugin is enabled
   globally in `~/.claude/settings.json`: Claude Code would still start it as a plain server that is
   not in `--channels`, it would win the Telegram poller, and its messages would be dropped.
3. DM the agent and confirm it replies. The agent's `Channels:` line in `seeyourai info`
   lists the `server:` channels too.

The watchdog uses the same retry and alert flow for both channels when the channel process is missing.

If the plugin does run for a `server:telegram` agent anyway (the agent's `agent.pid` names it, or
Telegram keeps answering 409), the channel logs it, tells the operator on Telegram once, and names
the `settings.local.json` fix. It never stops the plugin's process itself.

### Claude Code 2.1.346 and the plugin

Claude Code 2.1.346 and later never start the Telegram **plugin** (`plugin:telegram@claude-plugins-official`) when it is named inside `--dangerously-load-development-channels`, and say nothing: the agent just has no Telegram tools. The framework puts the plugin behind that flag whenever a `server:` channel such as mail or web is also present. `seeyourai agent status` and the watchdog's alert name this case. The fix is the switch above; nothing switches an agent for you. New agents get `server:telegram`.

### A channel that stops mid-session

Claude Code can lose a channel's process **after** it started, with no log line. Once a minute the tick checks every channel in `BOT_CMD` that was seen running in this session. One that has gone away is logged once, the operator is told once, and the agent is restarted the next time it is idle (at most twice, a few minutes apart). `seeyourai agent status` then says "started, then stopped at HH:MM". Nothing rewrites `BOT_CMD` for you.

**Rollback:** swap the two back and restart. The harness takes its `telegram` server out of
`.mcp.json` again, so it can't poll beside the plugin, and removes the `false` it wrote from
`settings.local.json`. A plugin setting you made yourself is left as it is.

Who gets permission prompts: `"permissionChats": ["<chat id>"]` in `access.json`; without it,
the agent's `TELEGRAM_CHAT_ID`, if that chat is paired. A `permission-chats` file in the state dir
(ids split by commas or spaces) is read too. `[]` sends prompts nowhere; they still show in the
terminal. One difference in tool names: Claude Code prefixes a plugin's tools
`mcp__plugin_telegram_telegram__…` and this server's `mcp__telegram__…`, so a permission rule
that names the old prefix needs the new one.
On restart, seeyourai updates its Claude rule to name the reply tool for the configured channel.

### Telegram is silent after a restart, and nothing in the log says why

Claude Code remembers a failed MCP server start in `mcp-needs-auth-cache.json` in its config
folder (`~/.claude`, or `$CLAUDE_CONFIG_DIR`) and, for about 15 minutes, every new session on the machine
skips that server without trying. One failed Telegram start during a restart wave can deafen every agent that way.
seeyourai removes the entries for an agent's own channels before each launch, and `seeyourai agent status` says when
one is still cached. To clear it by hand, delete just the Telegram entry from that file and restart the agent.

## Access is per-agent (multi-agent isolation)

Who may write follows [Who can talk to an agent](WHO-CAN-TALK.md): everyone on the allowlist can steer the agent with your rights.

Each agent runs its Telegram channel **isolated** — its own token and its own
`TELEGRAM_STATE_DIR` (`~/.seeyourai/channels/<agent>/telegram`), so pairing state,
allowlist, and inbox never collide between agents.

⚠️ The stock **`/telegram:access` skill hardcodes the global**
`~/.claude/channels/telegram` path and ignores `TELEGRAM_STATE_DIR`, so it can't
approve a pairing for an isolated agent. **Always use `seeyourai agent access <agent>`** —
it targets the right per-agent `access.json`.

```bash
seeyourai agent access <agent> list               # policy, allowlist, pending, groups
seeyourai agent access <agent> pair <code>        # approve a DM pairing
seeyourai agent access <agent> policy allowlist   # pairing | allowlist | disabled
```

## The operator channel: the "back online" ping and alerts

The harness has its own line to the person running the agents. It calls the Telegram
HTTP API itself, with no agent or plugin involved, so it works when the agent is the
broken part. It carries the "back online" message a `SessionStart` hook may send at a
launch (the hook lives in a gitignored `.claude/settings.local.json`), and the
alerts: crash loops, an agent stuck on a prompt, undelivered mail, and, when the
[Steward](STEWARD.md#housekeeping-it-is-told-of) cannot settle it, memory that is not being backed up.

### When "back online" is sent

It is sent when an agent is back after trouble you may have noticed:

- it kept ending right after it started, or its program stopped on its own;
- seeyourai restarted it because something was wrong (a channel that had stopped working);
- the computer restarted. You get **one** message for the computer, naming the agents that are up, a few minutes after the first.

It is **not** sent after a start somebody asked for or planned: an update, a restart or start by
command, from the dashboard or by the Steward, or a wake from sleep. Each message not sent is a line in
the agent's log. When it cannot be told whether a start was planned, it is sent.

Which start of the computer it is comes from the system's own boot id, not from the clock. Without one, each agent sends its own
message. The computer's message is sent only while that same start lasts, and tried again every ten minutes when nobody could be reached.

The message says which agent, that it is back, why when that is known, and one dashboard link: the
dashboard's own public address (`REGISTRY_DASHBOARD_URL`, or the tailnet's https name), else its
Tailscale address, else its address on the local network.

It goes to one Telegram **user id**, `TELEGRAM_ADMIN_CHAT_ID` in
`~/.seeyourai/config`, which every agent inherits. `seeyourai admin enroll` sets it
by having you DM a code to the agent and sends a test message; `seeyourai admin show`
says who gets alerts. A group id is refused, so an alert never lands in a group. With
no id set, nothing is sent and the log says so. An agent with no token of its own
borrows the token of another agent on the same machine, and the message still names
the agent it is about; `OPERATOR_TRANSPORT_BOT` in the same file picks which.

`TELEGRAM_CHAT_ID` is something else: the agent's own conversation chat.

---

## ⚠️ Inbound needs `$TELEGRAM_STATE_DIR/.env` — outbound doesn't

The single most confusing Telegram failure: **the agent sends its "back online"
ping and any replies fine, but never receives your messages.** It looks online;
it's deaf.

The reason is that the two directions use different credentials paths:

- **Outbound** (the restart ping, `notify`) calls the Agent API `sendMessage`
  directly using `TELEGRAM_BOT_TOKEN` from the agent's environment. Works as soon
  as the token is set.
- **Inbound** is done by the Telegram channel, which Claude Code runs
  as a **separate subprocess**. That subprocess does **not** inherit the agent's
  environment block — by design. Its `server.ts` reads the token from
  **`$TELEGRAM_STATE_DIR/.env`** and, if it isn't there, `exit(1)`s. When that
  happens the session may still list Telegram tools, but the `getUpdates` poller never starts.

**The harness provisions this file for you.** On every launch, for any agent whose
`BOT_CMD` uses the telegram channel and has a `TELEGRAM_BOT_TOKEN`, the watchdog
writes `$TELEGRAM_STATE_DIR/.env` (mode `0600`) containing the token (and
`TELEGRAM_CHAT_ID`). You don't need to create it by hand.

**Diagnosing** an agent that pings but doesn't hear you:

```sh
# Which process started the Telegram server?
cat "$TELEGRAM_STATE_DIR/bot.pid"          # e.g. ~/.seeyourai/channels/<agent>/telegram/bot.pid
# Is the token file present?
ls -l "$TELEGRAM_STATE_DIR/.env"
# Is there a Telegram channel process?
pgrep -af 'channels/telegram/server.ts|internal channel telegram|plugins/cache/.*/telegram'
```

If there is no channel process, check for a missing `$TELEGRAM_STATE_DIR/.env`.

---

## Interactive-picker tools never reach Telegram

Some Claude Code tools render a choice widget in the app's own UI (for example the one that asks "which of these should I do?"). It never reaches a channel, so a person using Telegram only sees the session go quiet.

Fix: when the turn came in from Telegram, ask decisions as a plain text question in a normal reply, listing the options inline ("A) … B) … C) …"), and treat the next inbound message as the answer. The same goes for any Claude-Code-app-only affordance.

---

## Groups — read this first

### 1. Use a GROUP, not a CHANNEL

A **channel** is broadcast / one-way: an agent there must be an *admin* and there's
no real back-and-forth. For an agent you actually chat with, make a **group**. (Tell
them apart: a channel's composer says "Broadcast" and it has "subscribers.")

### 2. Add the agent by @username — invite links don't work for agents

`t.me/+…` invite links are for human accounts; an agent can't join through one. A
member/admin must add it: group title → **Add Members** → search the agent's
`@username`.

### 3. chat_id and the `-100` prefix

The Agent API chat_id isn't always what the web URL shows:

| Chat type            | web.telegram.org URL | Agent API `chat_id`   |
|----------------------|----------------------|---------------------|
| Basic group          | `#-1234567890`       | `-1234567890`       |
| Supergroup / channel | `#-1234567890`       | `-100` + `1234567890` = `-1001234567890` |

A wrong-prefix (or not-a-member) send returns **`400 chat not found`** — that error
means *wrong id or not a member*, not a permissions problem.

### 4. Allowlisting a group gates OUTBOUND too

An agent can't even **post** to a chat that isn't in its allowlist. Add the group to
the agent's `access.json` under `groups`:

```json
"groups": { "-1234567890": { "requireMention": false, "allowFrom": [] } }
```

The poller re-reads `access.json` on every inbound — no restart needed. `seeyourai agent access`
does not edit groups; edit the json directly.

### 5. ★ Privacy mode — the silent killer

BotFather enables **privacy mode by default**. A privacy-ON agent in a group receives
**only** messages that @mention it, replies to its own messages, and `/commands` —
**never plain chatter.** This is the #1 reason a correctly-added, correctly-
allowlisted agent still says nothing.

Check it from the agent's own token (no poller conflict):

```bash
curl -s "https://api.telegram.org/bot<TOKEN>/getMe" | grep -o '"can_read_all_group_messages":[a-z]*'
# false  → privacy ON  (mentions/replies/commands only)
# true   → privacy OFF (sees all group messages)
```

Fix: [@BotFather](https://t.me/BotFather) → `/setprivacy` → pick the agent →
**Disable** → then **remove and re-add** the agent to the group (the change only
applies to groups it joins *after* the toggle).

### 6. Agents can't hear other agents

Telegram **never delivers an agent's messages to another agent** — in DMs *or* groups.
So two agents can't drive each other (e.g. "take turns counting" won't work on its
own): the second agent never sees the first's message. A back-and-forth needs a
human, or one orchestrator relaying between them.

---

## Diagnosing with the agent's own token (read-only)

You can introspect a lot without touching the running poller:

- `getMe` → `username`, and `can_read_all_group_messages` (privacy mode).
- `getChat` / `getChatMember` → is the agent a member? what's the chat title?

```bash
TOKEN=$(seeyourai agent config <agent> get TELEGRAM_BOT_TOKEN)
curl -s "https://api.telegram.org/bot$TOKEN/getMe"
curl -s "https://api.telegram.org/bot$TOKEN/getChatMember?chat_id=<group>&user_id=<botId>"
```

Avoid `getUpdates` while the agent is running — that's what the live poller
long-polls, and a second reader will fight it.

## The `access.json` shape

Under each agent's `TELEGRAM_STATE_DIR`:

```json
{
  "dmPolicy": "pairing",                      // pairing | allowlist | disabled
  "allowFrom": ["1234567890"],                // approved DM user ids
  "groups": { "-100…": { "requireMention": false, "allowFrom": [] } },
  "pending": {}                               // codes awaiting `access pair`
}
```
