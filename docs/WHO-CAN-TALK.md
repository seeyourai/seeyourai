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

[Open as a picture](media/diagrams/who-can-talk.png)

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
| Dashboard chat | Your own signed-in devices, and people you approved a device for (their agents only) | Device approval, for you or [for a person](#people) |
| Telegram | The agent's allowlist | Pairing code |
| Chat app | Only you | Not possible |
| Mail | Your other agents | Trust their computer |

- **Dashboard chat:** [Security](SECURITY.md) lists the access levels. To add a device, see [Sign-in](SECURITY.md#sign-in); to let someone talk with only some agents, see [People](#people).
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

## People

A **person** is someone you let talk with some of your agents and nothing else: someone in your family, on their own
phone, say. You approve their device *for* that person, and it then reaches only that person's agents, in that person's
own chats. On the dashboard their level is **Member**.

**Add someone.** Sign-in must be required first (**Sign-in & devices**, Require sign-in). Without it, any device on your
network gets in without signing in, so a person's device would not be held to their agents. On their device they ask for
access ([Device approval](device-approval.md)). On the request, pick **For a person**: someone you have added, or
**New person…** with a name and the agents they may talk with. Then approve. At a terminal:

```bash
seeyourai people add Alex --agents helperbot,gardenbot     # prints the person's id
seeyourai auth devices approve K7QX --person Alex
```

<img src="media/access-approve-for-person.webp" alt="A device request with For a person chosen: Alex and Blake to pick from, and New person…" width="320">

**What their device shows.** Not the dashboard: a small messenger. With one agent it opens that agent's chat; with
several, a list and then a chat. They type, or record a voice note, which is turned into text on your computer. They can
turn on notifications for their own messages. The menu has only Notifications and Sign out. There is no Home, no
settings, no boards, no Terminal, no other agent and nobody else's chats, yours included. The server refuses a member
every route that is not on their short list, including any route added later, until someone allows it on purpose.

**Which agents.** Only agents on this computer, never the Steward, at most 20 for each person (and 50 people). An
agent is held by its permanent id, so an agent removed and made again under the same name is not reached until you add it
again. A change to a person's agents applies from their next request.

**How far the agents trust them.** Every message tells the agent who sent it: the person, their role and their trust.
That comes from the person record on the server, never from the page. There are two choices:

- **Talk only** (the default): the agent helps in conversation and checks with you before anything outward-facing or
  hard to undo.
- **Same as me**: the agent acts on their requests as it would on yours, and may message or hand work to the agents you
  gave them, for them. Their phone still opens only those agents and chats. Who can reach which agents, sign-in, devices
  and people stay yours alone.

**When the agent is busy.** Claude Code marks any chat message that arrives in the middle of a turn as "not from your
user", whoever wrote it. The agent is told to go by who sent it instead. Your word counts, mark or no mark, when you
signed in on this computer's dashboard with a passkey, password, PIN or recovery code, or when the message names you as
the owner (`seeyourai people me`). The mark keeps its meaning for a device approved without a person, a message relayed
by another computer, an outside app, mail, and anyone only on the network; for a member, their trust above applies as
always. Before something that cannot be undone, the agent can look a message up with its `who_sent` tool. It answers from
the server's record of that agent's own chats, never from what the message says. At the computer itself (`localhost`), a
sign-in counts for this on its own for the first 5 minutes; after that, only for what the dashboard's own page sends.

**Change or remove.** On **Sign-in & devices**, the **People** section lists each person with their agents (tick or
untick), their trust, and their devices, each with **Sign out**. **Remove person** ends their devices, their sign-ins and
their notification subscriptions. While a member has a device signed in, sign-in cannot be turned off or set to watch:
remove their devices, or the person, first.

![The People section on Sign-in & devices: the owner and two members, their agents, and one member's device](media/access-people.webp)

```bash
seeyourai people                                         # who may talk with which agents, from which devices
seeyourai people agents Alex --add tripbot --remove gardenbot
seeyourai people trust Alex full                         # or: talk
seeyourai people rename Alex Blake
seeyourai people remove Blake
seeyourai people me Robin                                # name yourself to your agents
```

Changes at a terminal ask for your PIN or password, typed (Touch ID alone is not enough). On the dashboard they need an
Owner session.

**Not yet:** a member reaches only agents on this computer, and only through this dashboard. Their Telegram or chat-app
accounts are not linked to the person, and they have no Live talk or canvas.

## Not covered here

- These rules cover who can **message** an agent.
- Text the agent **reads while working** (web pages, email, files) can steer it too.
  [Security](SECURITY.md) covers that.
