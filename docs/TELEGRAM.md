# Telegram

How to talk to a bot from Telegram: setting it up from start to finish, and the
**non-obvious platform gotchas** nothing else warns you about. Most of those aren't
seeyourai quirks; they're Telegram Bot API and BotFather behavior.

*Requires Claude Code v2.1.80+; channels are a research preview and may change.*

## Setup, start to finish

You need: a bot that runs on Claude, the Telegram app on your phone, and about five
minutes. Open the dashboard, go to the bot's page, open **Config**, and find the
**Telegram** section. Its checklist at the top shows what is done and what to do
next. Work down it.

![A bot's Telegram section before setup, with example data: the checklist with nothing done yet, and a warning that the Telegram plugin is not installed](media/telegram-form-new.webp)

1. **Install the Telegram plugin.** Press **Install plugin**. Claude Code hears
   Telegram through a plugin, and a fresh machine does not have it. Without it
   Claude Code starts the bot anyway and says nothing, so this step matters. It
   installs for your user on this machine, once, for every bot. From a terminal it
   is:
   ```bash
   claude plugin install telegram@claude-plugins-official --scope user
   ```
2. **Make a Telegram bot and save its token.** In Telegram, message
   [@BotFather](https://t.me/BotFather), send `/newbot`, and answer its two
   questions (a name, then a username ending in `bot`). It replies with a token
   like `123456789:AAH…`. Paste it into **Bot token** and press **Save**.
3. **Check the token works.** Press **Test connection**. It should say
   `✓ Connected: this token is @your_bot`. The test only asks Telegram who the token
   belongs to; it never reads messages.
4. **Turn Telegram on.** Tick **Telegram on**.
5. **Restart the bot.** Press **Restart** in the checklist (or the page's own
   Restart button). The step turns green when the bot's Telegram channel is actually
   running, not just configured.
6. **Let yourself in.** In Telegram, open your new bot and send it any message. It
   answers with a six-character code. On the page, under **Waiting to pair**, find that
   same code and press **Approve**. The bot tells you in Telegram that you are
   paired. Check the code matches the one you were sent: anyone who messages the bot
   gets a code.

   ![A pairing waiting for approval, with example data: a code, who sent it, and Approve and Deny buttons](media/telegram-pairing.webp)

That's it. Message the bot and it answers.

When you approve the first person, their id also goes into **Alerts**
(`TELEGRAM_CHAT_ID`) if that is still empty. That is where the bot's own alerts go,
like "back online" after a restart. See [the operator channel](#the-operator-channel-the-back-online-ping-and-alerts).

**Optional: lock it down.** Once everyone who should reach the bot is in, set
**Who can message it** to **allowlist**. Strangers are then ignored instead of being
sent a code.

![The Telegram section when it is set up, with example data: every step done, a warning that another bot shares the token, and a two-id allowlist](media/telegram-form.webp)

### If a step won't go green

- **Telegram plugin installed** stays red after pressing Install: the error is
  shown under the button. Run the command above in a terminal to see the whole
  message. `seeyourai doctor` also checks it for every bot.
- **Token works** fails: copy the token again from @BotFather (`/mybots` → your bot
  → API Token). A token has a number, a colon, then letters.
- **Connected** stays red after a restart: `seeyourai bot status <bot>` says what the
  channel is doing. If the plugin is missing it says so, with the command to run.
- **The bot never answers with a code:** the bot is not connected yet (step 5), or
  **Who can message it** is not **pairing**.
- **Two bots share one token:** the section warns you. Only one of them can listen
  at a time. Make each bot its own token with @BotFather.

Telegram needs a bot that runs on Claude. A bot on a local model ([Ollama](OLLAMA.md))
can't use it, because Claude Code turns channel plugins off for those. So Telegram is
off for such a bot: its launch leaves the channel out even when `BOT_CMD` names it,
and the section shows it off and won't turn it on. Switch the bot back to Claude and
it comes back.

### The same from the command line

1. Install the plugin, once per machine:
   ```bash
   claude plugin install telegram@claude-plugins-official --scope user
   claude plugin list   # -> telegram@claude-plugins-official ... enabled
   ```
2. Save the token:
   ```bash
   seeyourai bot config <bot> set TELEGRAM_BOT_TOKEN=123456789:AAH...
   ```
3. Turn the channel on in the bot's launch command (`BOT_CMD` in its `.env`):
   `--channels plugin:telegram@claude-plugins-official`. If the bot also loads mail
   or another development channel, put Telegram in *that* flag instead (see
   [MAIL.md](MAIL.md#enabling-mail-on-a-bot)).
4. Start or restart it: `seeyourai bot restart <bot>`.
5. DM the bot, then approve the code it sends you:
   ```bash
   seeyourai bot access <bot> pair a1b2c3
   ```
6. Optional: `seeyourai bot access <bot> policy allowlist`.

If the plugin is missing when the bot starts, its log says so on every launch, and
the operator gets one alert with the command to run.

## Access is per-bot (multi-bot isolation)

Each bot runs its Telegram channel **isolated** — its own token and its own
`TELEGRAM_STATE_DIR` (`~/.seeyourai/channels/<bot>/telegram`), so pairing state,
allowlist, and inbox never collide between bots.

⚠️ The stock **`/telegram:access` skill hardcodes the global**
`~/.claude/channels/telegram` path and ignores `TELEGRAM_STATE_DIR`, so it can't
approve a pairing for an isolated bot. **Use the bot's Telegram section, or
`seeyourai bot access <bot>`.** Both target the right per-bot `access.json`.

```bash
seeyourai bot access <bot> list               # policy, allowlist, pending, groups
seeyourai bot access <bot> pair <code>        # approve a DM pairing (the page's Approve does the same)
seeyourai bot access <bot> policy allowlist   # pairing | allowlist | disabled
```

## The operator channel: the "back online" ping and alerts

The harness has its own line to the person running the bots. It calls the Telegram
HTTP API itself, with no agent or plugin involved, so it works when the bot is the
broken part. It carries the "back online" message a `SessionStart` hook sends on
every launch (the hook lives in a gitignored `.claude/settings.local.json`), and the
alerts: crash loops, failing pushes, a bot stuck on a prompt, undelivered mail.

It goes to one Telegram **user id**, `TELEGRAM_ADMIN_CHAT_ID` in
`~/.seeyourai/config`, which every bot inherits. `seeyourai admin enroll` sets it
by having you DM a code to the bot and sends a test message; `seeyourai admin show`
says who gets alerts. A group id is refused, so an alert never lands in a group. With
no id set, nothing is sent and the log says so. A bot with no token of its own
borrows the token of another bot on the same machine, and the message still names
the bot it is about; `OPERATOR_TRANSPORT_BOT` in the same file picks which.

`TELEGRAM_CHAT_ID`, the **Alerts** field in a bot's Telegram section, is the
fallback: when no `TELEGRAM_ADMIN_CHAT_ID` is set (for the bot or the machine), that
bot's alerts go to `TELEGRAM_CHAT_ID`. Approving the first pairing on the page fills
it with that person's id when it is empty. The section says where alerts go now, and
which setting decided it. A change takes effect at the bot's next restart.

---

## ⚠️ Inbound needs `$TELEGRAM_STATE_DIR/.env` — outbound doesn't

The single most confusing Telegram failure: **the bot sends its "back online"
ping and any replies fine, but never receives your messages.** It looks online;
it's deaf.

The reason is that the two directions use different credentials paths:

- **Outbound** (the restart ping, `notify`) calls the Bot API `sendMessage`
  directly using `TELEGRAM_BOT_TOKEN` from the agent's environment. Works as soon
  as the token is set.
- **Inbound** is done by the Telegram channel **plugin**, which Claude Code runs
  as a **separate subprocess**. That subprocess does **not** inherit the agent's
  environment block — by design. Its `server.ts` reads the token from
  **`$TELEGRAM_STATE_DIR/.env`** and, if it isn't there, `exit(1)`s. When that
  happens the plugin still registers its tools (so the session *looks* like it
  has Telegram), but the `getUpdates` poller never starts — no `bot.pid` is
  written and nothing is ever received.

**The harness provisions this file for you.** On every launch, for any bot whose
`BOT_CMD` uses the telegram channel and has a `TELEGRAM_BOT_TOKEN`, the watchdog
writes `$TELEGRAM_STATE_DIR/.env` (mode `0600`) containing the token (and
`TELEGRAM_CHAT_ID`). You don't need to create it by hand.

**Diagnosing** a bot that pings but doesn't hear you:

```sh
# Is the poller alive? A live PID here means it's consuming getUpdates.
cat "$TELEGRAM_STATE_DIR/bot.pid"          # e.g. ~/.seeyourai/channels/<bot>/telegram/bot.pid
# Is the token file present?
ls -l "$TELEGRAM_STATE_DIR/.env"
# Is there a telegram plugin subprocess under the agent?
pgrep -af "plugins/cache/claude-plugins-official/telegram"
```

No `bot.pid` / no plugin subprocess ⇒ the poller exited, almost always because
`$TELEGRAM_STATE_DIR/.env` was missing.

---

## Interactive-picker tools never reach Telegram

Some Claude Code tools render a choice widget in the **Claude Code app's own
UI** — e.g. the tool that asks "which of these should I do?" with clickable
options. That UI is local to the app; it never gets forwarded through a
channel plugin. A user driving the bot purely through Telegram just sees the
session go quiet, with no way to answer — from their side it looks hung, not
like it's waiting on them.

For example: mid-task, Claude
asks the user to pick between a few options via the picker tool while the
user is only ever talking to the bot over Telegram. The session stalls
from the user's point of view until they ask, over Telegram, what is
going on.

Fix: when the current turn came in from a Telegram message, ask decisions as
a plain text question in a normal reply — list the options inline (e.g. "A)
first option  B) second option  C) third option — which one?") — and treat the next inbound
Telegram message as the answer, instead of calling an interactive-picker
tool. This generalizes to any Claude-Code-app-only affordance: if it's a UI
element rather than a chat message, a Telegram-only user can't see or answer
it.

---

## Groups — read this first

### 1. Use a GROUP, not a CHANNEL

A **channel** is broadcast / one-way: a bot there must be an *admin* and there's
no real back-and-forth. For a bot you actually chat with, make a **group**. (Tell
them apart: a channel's composer says "Broadcast" and it has "subscribers.")

### 2. Add the bot by @username — invite links don't work for bots

`t.me/+…` invite links are for human accounts; a bot can't join through one. A
member/admin must add it: group title → **Add Members** → search the bot's
`@username`.

### 3. chat_id and the `-100` prefix

The Bot API chat_id isn't always what the web URL shows:

| Chat type            | web.telegram.org URL | Bot API `chat_id`   |
|----------------------|----------------------|---------------------|
| Basic group          | `#-1234567890`       | `-1234567890`       |
| Supergroup / channel | `#-1234567890`       | `-100` + `1234567890` = `-1001234567890` |

A wrong-prefix (or not-a-member) send returns **`400 chat not found`** — that error
means *wrong id or not a member*, not a permissions problem.

### 4. Allowlisting a group gates OUTBOUND too

A bot can't even **post** to a chat that isn't in its allowlist. Add the group to
the bot's `access.json` under `groups`:

```json
"groups": { "-1234567890": { "requireMention": false, "allowFrom": [] } }
```

The poller re-reads `access.json` on every inbound — no restart needed. `seeyourai bot access`
does not edit groups; edit the json directly.

### 5. ★ Privacy mode — the silent killer

BotFather enables **privacy mode by default**. A privacy-ON bot in a group receives
**only** messages that @mention it, replies to its own messages, and `/commands` —
**never plain chatter.** This is the #1 reason a correctly-added, correctly-
allowlisted bot still says nothing.

Check it from the bot's own token (no poller conflict):

```bash
curl -s "https://api.telegram.org/bot<TOKEN>/getMe" | grep -o '"can_read_all_group_messages":[a-z]*'
# false  → privacy ON  (mentions/replies/commands only)
# true   → privacy OFF (sees all group messages)
```

Fix: [@BotFather](https://t.me/BotFather) → `/setprivacy` → pick the bot →
**Disable** → then **remove and re-add** the bot to the group (the change only
applies to groups it joins *after* the toggle).

### 6. Bots can't hear other bots

Telegram **never delivers a bot's messages to another bot** — in DMs *or* groups.
So two bots can't drive each other (e.g. "take turns counting" won't work on its
own): the second bot never sees the first's message. A back-and-forth needs a
human, or one orchestrator relaying between them.

---

## Diagnosing with the bot's own token (read-only)

You can introspect a lot without touching the running poller:

- `getMe` → `username`, and `can_read_all_group_messages` (privacy mode).
- `getChat` / `getChatMember` → is the bot a member? what's the chat title?

```bash
TOKEN=$(seeyourai bot config <bot> get TELEGRAM_BOT_TOKEN)
curl -s "https://api.telegram.org/bot$TOKEN/getMe"
curl -s "https://api.telegram.org/bot$TOKEN/getChatMember?chat_id=<group>&user_id=<botId>"
```

Avoid `getUpdates` while the bot is running — that's what the live poller
long-polls, and a second reader will fight it.

## The `access.json` shape

Under each bot's `TELEGRAM_STATE_DIR`:

```json
{
  "dmPolicy": "pairing",                      // pairing | allowlist | disabled
  "allowFrom": ["1234567890"],                // approved DM user ids
  "groups": { "-100…": { "requireMention": false, "allowFrom": [] } },
  "pending": {                                // codes awaiting approval (at most 3, each good for 1 hour)
    "a1b2c3": { "senderId": "1234567890", "chatId": "1234567890", "createdAt": 0, "expiresAt": 0, "replies": 1 }
  }
}
```

Approving a code moves the sender into `allowFrom`, removes the code, and writes
`approved/<senderId>` next to `access.json`. The plugin watches that folder, tells
the person they are paired, and removes the file.
