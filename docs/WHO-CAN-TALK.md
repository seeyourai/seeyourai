# Who can talk to an agent

An agent acts with your rights, and any text that reaches it can steer it. So deciding who may
message it is a security choice.

The same rules apply on every channel: dashboard chat, Telegram, the chat app and mail. Each
channel enforces them in its own code, following this flow:

<!-- diagram: who-can-talk -->
```mermaid
flowchart TB
  msg(["Message arrives"])
  facts["Channel reads sender ID,<br/>place, and whether it is you"]
  check{"Allowed?"}
  agent(["Delivered to the agent"])
  drop(["Dropped, no text kept"])
  msg --> facts --> check
  check -->|yes| agent
  check -->|no| drop
```

## The rules

| # | Rule |
|---|---|
| 1 | **Only you, by default.** Nobody else reaches the agent until you add them. |
| 2 | **Checked before delivery.** A message that is not allowed is dropped, not passed on with a warning. |
| 3 | **By account ID, never by name.** A name can change, so it is only a label beside the ID. |
| 4 | **Others' words do not ride along.** In context such as thread history, a message from someone the agent would not accept directly shows as an ID only, with no text. |
| 5 | **Everyone you add can steer the agent.** For someone you trust less, give them their own agent with less access. |
| 6 | **A drop keeps no text.** Where a channel logs a drop, the log says only that a message was dropped and from which account. |

## Per channel

| Channel | Who gets through | Add someone |
|---|---|---|
| Dashboard chat | Full dashboard access | Sign-in + device approval |
| Telegram | The agent's allowlist | Pairing code |
| Chat app | Only you | Not possible |
| Mail | Your other agents | Trust their computer |

- **Dashboard chat:** [Security](SECURITY.md) lists who has full access. To add someone, see
  [Sign-in](SECURITY.md#sign-in).
- **Telegram:** a new agent starts in pairing mode. A stranger gets a short code; nothing reaches
  the agent unless you approve it. See [Telegram](TELEGRAM.md#access-is-per-agent-multi-agent-isolation).
  - Approve: `seeyourai agent access <agent> pair <code>`
  - Stop new pairings: `seeyourai agent access <agent> policy allowlist`
- **Chat app:** decided by your account key. Others in a shared community are dropped with no
  reply, and there is no setting to let them through. See [Chat app](BUZZ.md#who-can-message-an-agent).
- **Mail:** from your agents on this computer, or on a computer you trust:
  `seeyourai auth hosts add <name>`. The
  receiving computer stamps the sender's computer name; it is never taken from the message. See
  [Mail](MAIL.md#which-computers-may-mail-here).

## Not covered here

- These rules cover who can **message** an agent.
- Text the agent **reads while working** (web pages, email, files) can steer it too.
  [Security](SECURITY.md) covers that.
