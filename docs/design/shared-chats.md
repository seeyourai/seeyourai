# Shared chats

Status: design (SYA-755). Nothing here is built yet. It builds on
[agent-scoped-access.md](agent-scoped-access.md) (people, owner and member, member devices, `trust`).
Read that one first.

Today every chat with an agent belongs to one person: a member sees only their own chats. This
document adds **shared chats**: several people and one agent in one conversation. Everyone in it
sees the whole conversation, and each message shows who wrote it. **Notifications stay quiet**: a
person's phone alerts only when a message is for them.

The examples are invented: the owner **Alex**, a member **Robin**, the agents **helperbot** and
**travelbot**.

## Contents

1. [What people get](#1-what-people-get)
2. [Words](#2-words)
3. [Data](#3-data)
4. [Owner controls: CLI and Access page](#4-owner-controls)
5. [Server enforcement](#5-server-enforcement)
6. [What the agent is told, and the reply tool](#6-what-the-agent-is-told-and-the-reply-tool)
7. [Notifications: alert or unread](#7-notifications-alert-or-unread)
8. [The messenger](#8-the-messenger)
9. [The owner's admin view](#9-the-owners-admin-view)
10. [Migration and older versions](#10-migration-and-older-versions)
11. [Telegram groups and outside chat apps](#11-telegram-groups-and-outside-chat-apps)
12. [Threats](#12-threats)
13. [Tests](#13-tests)
14. [Build slices, in order](#14-build-slices-in-order)

---

## 1. What people get

Each agent has one of two **sharing modes**. Only the owner sets it.

| Mode | Label on the Access page | What it means |
| --- | --- | --- |
| `each` (default) | **Each person has their own chat, plus optional shared chats** | Each person still has their own private chats with the agent, as today. If Robin uses helperbot alone, Alex gets no alert and no unread. The owner can also make one or more **shared chats** for this agent, each with a named list of people. |
| `everyone` | **Shared with everyone on it** | Every chat with this agent is shared by everyone who has the agent. Alex sees Robin's chats and Robin sees Alex's, and either of them can write in any of them. Use it for an agent whose whole job is shared, such as a family travel agent. |

In both modes, notifications follow the same rule in every shared chat (section 7):

- **Alert** (a notification with sound or vibration) only when the message is **for you**: the
  agent tags you, asks you something, or answers something you asked.
- **Unread only** (no notification) for everything else in a shared chat you are in.
- **Private chats** notify as they do today.
- A person can turn on **"Notify me about everything in shared chats"** (off by default).

## 2. Words

| Word | Meaning |
| --- | --- |
| **Private chat** | Today's person thread: id `<personId>` or `<personId>-<8 hex>`. Only that person (and the owner's admin app) can read it. |
| **Shared chat** | A thread with a **member list** of people, on one agent. Its id is `shr_` followed by 26 base32 characters. |
| **Everyone agent** | An agent in the `everyone` mode. Each of its conversation threads counts as a shared chat whose members are everyone who has that agent. |
| **Conversation thread** | A thread people talk in. It is not an instance thread (`i-…`), the app thread (`app`), or a hidden thread (`HIDDEN_THREADS`). |
| **`for`** | The people a message from the agent is meant for: a list of person ids on the `out` line. It decides who gets an alert, and it never decides who can read the message. |
| **Audience** | Who can read a thread: its members. |

## 3. Data

### 3.1 Where it lives: `auth.json`

Membership is access control: the gate reads it on every request. So it lives in the sign-in
file, next to `people`, and is written only by the owner's routes and commands under the machine
lock (`updateAuth`). It does **not** go in the agent's own folder: the agent's process can write
there, so it could add people to a chat. (The "later slices" list in agent-scoped-access.md
suggested `threads/<id>.members.json`; this design does not use that file, for this reason.)

New fields on `AuthState` (`src/lib/access/auth-store.ts`):

```ts
/** A chat several people share with one agent (docs/design/shared-chats.md). */
export type SharedChatRecord = {
  /** "shr_" and 26 base32 characters, from newSharedChatId(). Also the thread id. Never from a request. */
  id: string
  /** The agent, by its permanent id (BOT_ID), with its name for routing. Same rule as PersonRecord.agents. */
  agent: { id: string; name: string }
  /** Shown in the chat list. Cleaned like a person's name, at most 60 characters. */
  title: string
  /** Person ids. Between 2 and 20 people. Each one must have this agent (owners reach every agent). */
  members: string[]
  /** Set when it fell below 2 members: readable, no one can send. */
  closed?: boolean
  createdAt: number
  updatedAt: number
}

// On AuthState:
sharedChats?: Record<string, SharedChatRecord>
/** Per agent, by BOT_ID. Missing means 'each'. */
agentSharing?: Record<string, 'everyone'>
```

On `PersonRecord`, one setting that the person may change for themselves (section 7.4):

```ts
/** 'for-me' (default when missing): in shared chats, alert only for messages for me. 'all': alert for every agent message. */
sharedNotify?: 'for-me' | 'all'
```

Rules:

- **Only the owner** creates, changes or deletes a shared chat or a sharing mode. Members and
  agents cannot do either.
- **The owner must have an owner person record** (`seeyourai people me "<name>"`) before
  creating a shared chat or switching an agent to `everyone`. Without it, the owner could not be
  listed as a member or be tagged in `for`. The error message says to run that command.
- If a person loses access to an agent, they also leave every shared chat on that agent. If a
  person is removed, they leave every shared chat. If the agent is removed, its shared chats are
  removed too (the thread files stay on disk, like any other thread).
- If a shared chat falls below 2 members, it stays readable in the owner's admin app and is
  **closed** (`closed: true`): no one can send in it. The owner can add people back or delete it.
- Limits: at most 50 shared chats per computer. These are limits on the file, not product
  rules.
- `looksLikeState` checks each entry's shape: the id format, the agent id, the member id
  format, and `'everyone'` as the only value in `agentSharing`. A damaged entry makes the file
  count as damaged, as it does today.

### 3.2 The thread file

A shared chat is an ordinary thread file named `<shr_…>.jsonl`, in the agent's normal threads
folder. Lines gain one optional field:

```ts
// On ChatMessage (src/commands/chat.ts), only on 'out' lines (and decision cards):
for?: string[]   // person ids, at most 20
```

`in` lines already carry `person_id`, `person`, `role` and `trust`. The server works these out
from the session, so each message already shows who wrote it.

### 3.3 What the agent's process gets: a snapshot

The agent's channel server (`channels/web/server.ts`) cannot read `auth.json`, and should not be
able to. Whenever people, shared chats or a sharing mode change, the daemon writes a snapshot for
each agent at `channels/<agent>/web/people.json`:

```json
{
  "mode": "each",
  "people": [{ "id": "per_…", "name": "Alex", "role": "owner" },
             { "id": "per_…", "name": "Robin", "role": "member", "trust": "talk" }],
  "shared": [{ "thread": "shr_…", "title": "Trip planning", "members": ["per_…", "per_…"] }]
}
```

The snapshot is used for two things only: telling the agent who is in a chat, and checking `for`
when the agent replies. It is **never** used to decide who can read anything. The agent's
process can edit the file, so the daemon checks `for` again against `auth.json` when it decides
who gets an alert (7.2).

## 4. Owner controls

### 4.1 CLI

Every command goes through `ownerAtTerminal`, like `seeyourai people …` does.

```
seeyourai people sharing travelbot everyone|each           set the agent's sharing mode
seeyourai people chats                                      list shared chats: agent, title, members
seeyourai people chats add helperbot "Trip planning" --with Alex,Robin
seeyourai people chats members <chat> --add Robin --remove Alex
seeyourai people chats rename <chat> "Summer trip"
seeyourai people chats remove <chat>                        members lose access; the file stays for the owner
```

`<chat>` is the `shr_…` id, or a title if no other chat shares it. Before switching an agent to
`everyone`, the command shows how many existing chats will become visible, and to whom:
"travelbot has 4 chats (Alex: 3, Robin: 1). Everyone with travelbot (Alex, Robin) will see all of
them. Continue?" It asks again in the other direction: switching back to `each` makes those chats
private again.

### 4.2 HTTP (Access page)

Every route is `minScope: 'owner'` in `ROUTE_SCOPE_RULES` and calls `requireOwner(ctx)`.

```
GET  /api/shared-chats                          → { chats: [SharedChat], sharing: { <agent>: 'each'|'everyone' } }
POST /api/shared-chats                          { agent, title, members: [personId] }   → { chat }
POST /api/shared-chats/<id>                     { title?, members? }                    → { chat }
POST /api/shared-chats/<id>/remove                                                      → { ok }
POST /api/agents/<agent>/sharing                { mode: 'each'|'everyone' }             → { mode, exposed: { <personId>: count } }
```

`POST /api/agents/<agent>/sharing` with `everyone` needs `confirm: true` when it would expose any
existing chat. Without it, the route answers 409 with the counts so the page can ask.

### 4.3 The Access page

In the People section (`PeopleSection.tsx`), each agent row gets a **Sharing** choice: "Each
person has their own chat, plus optional shared chats" or "Shared with everyone on it". There is a
new **Shared chats** list with New, Rename, Members (checkboxes of the people who have that agent)
and Remove. Removing asks for confirmation and says that the members lose access and the
conversation stays in the owner's admin app.

## 5. Server enforcement

### 5.1 One question: can this person read this thread on this agent?

The thread check in `member-policy.ts` currently looks at the thread alone (`threadOk`). It
becomes a check of the agent and the thread together, because a shared chat belongs to one agent:

```ts
export type MemberCtx = {
  personId: string
  agents: readonly string[]
  /** agent name → shared chat ids this person is listed in, on that agent. */
  shared: ReadonlyMap<string, ReadonlySet<string>>
  /** Agent names in 'everyone' mode, among this person's agents. */
  everyone: ReadonlySet<string>
}

/** The one rule. Pure. */
export function canRead(p: MemberCtx, agent: string, thread: string): boolean
//   the agent is one of the person's (exact name, no '@'), and the decoded thread passes the
//   sanitize round trip, and one of these holds:
//   - it is the person's own: thread === personId or starts with personId + '-'   (as today)
//   - it is a shared chat the person is in on this agent: shared.get(agent)?.has(thread)
//   - the agent is an everyone agent and the thread is a conversation thread
//     (not i-…, not app, not in HIDDEN_THREADS)
```

`memberAllows` calls `canRead(p, agent, thread)` wherever a rule has both an `agent` and a
`thread` group. For attachments, `fileOk` gets the agent too and accepts an id that starts with
`<thread>-`, where `<thread>` is any thread `canRead` accepts for that agent. Attachment ids
already start with their thread id (`saveAttachment`, `copyOutboundFiles`). Shared chat ids
have a fixed length and their own prefix, so no attachment id can match two threads.

The gate builds `shared` and `everyone` together with the person's agents, in the same cache
(`memberAgentsNow()`). The cache key adds a `sharingVersion` that goes up with every change to
`sharedChats` or `agentSharing`. So removing a member takes effect on the next request, as
taking away an agent does today.

**Writing** follows the same rule as reading. `send`, `attach`, `react` and `answer` work in
every thread `canRead` accepts, except a **closed** shared chat, where they return 403. `edit`
and `delete` still apply only to the person's own messages (`person_id` must match), so in a
shared chat Robin cannot edit Alex's lines.

### 5.2 Route changes

| Where | Change |
| --- | --- |
| `chat-routes.ts` `GET threads` | A member gets every thread `canRead` accepts. Each one says `kind: 'private' \| 'shared'`, plus `title` and `members: [{ id, name }]` for a shared chat. |
| `chat-routes.ts` `POST threads` | Unchanged: a member can only create `<personId>-<hex>`. A shared chat is created only by the owner (4.2). |
| `chat-routes.ts` `send` and others | 403 in a closed shared chat. `source` is still refused for members. |
| `/ws/chat/A/T` | Checked at upgrade by the gate. Open sockets are checked again on the existing sweep, and `chatWs.closeHandle()` runs immediately for each device of a removed member. |
| `/api/me` | Each agent adds `sharing: 'each' \| 'everyone'` and `shared: [{ thread, title, members }]` for the shared chats the person is in. The person gets `sharedNotify`. |
| `POST /api/me/notify` (new) | `{ sharedNotify: 'for-me' \| 'all' }`. Changes only the caller's own person record. On the member allowlist. |
| `feedForPerson()` | Keeps items where `canRead` is true, and marks each one `alert: true \| false` (7.2). |
| push pump (`push.ts`) | Sends only items with `alert: true` for that subscription's person (7.3). |

The route inventory test (agent-scoped-access.md 8.2) requires every new route to have a member
decision. Only `POST /api/me/notify` is `allow`.

### 5.3 Owner devices

The owner's admin app can still read every thread, shared chats included, as it does today.
What changes for the owner's devices is notifications (7.3).

## 6. What the agent is told, and the reply tool

### 6.1 Envelope

In a shared chat, a message from a person carries the sender fields it carries today
(`person_id`, `person`, `role`, `trust`) and two more, read from the snapshot (3.3):

```
<channel source="web" thread="shr_…" chat="shared" chat_title="Trip planning"
         members="per_…:Alex:owner,per_…:Robin:member"
         person_id="per_…" person="Robin" role="member" trust="talk" …>text</channel>
```

In a private chat there is `chat="private"` and no `members`. In an everyone agent, every
conversation thread is `chat="shared"`, and its members are everyone who has the agent.

### 6.2 Instructions (one new paragraph in `channels/web/server.ts`)

> SHARED CHATS. `chat="shared"` means several people read this thread: `members` lists them as
> `person_id:name:role`. Each message's `person_id` and `trust` say who wrote it and how far to
> trust that person's asks. Trust belongs to each message, not to the chat: a request from a
> `trust="talk"` member is still a talk-only request, even when the owner is in the chat.
> Everything you write here is seen by every member, so do not bring one person's private chats
> or private matters into a shared chat unless that person asked you to. Pass `for` on `reply`
> and `ask`: the person ids the message is meant for. Their phone alerts and everyone else only
> sees it as unread. Answering someone means `for` that person. A question means `for` whoever
> you ask. For everyone, list everyone. Leave nobody out who needs to act, and do not tag people
> who don't: tagging is what interrupts them. `chat="private"` means only that person (and the
> owner) reads it, so you do not need `for` there.
>
> MESSAGES YOU START YOURSELF (a schedule, a finished job, a reminder). About one person: send
> it to their private chat (the thread is their `person_id`). About several people: send it to a
> shared chat that has all of them, with `for` set to them. If there is no such chat, send it to
> each person's private chat. You cannot create shared chats; only the owner can.

The list of people and shared chats for a proactive message comes from a new read-only tool,
`people`, that returns the snapshot (3.3). An agent with no snapshot (sign-in off, no people)
gets `{ people: [], shared: [] }` and keeps today's behaviour.

### 6.3 Reply tool change

`reply` and `ask` get one optional field:

```ts
for: {
  type: 'array', items: { type: 'string' }, maxItems: 20,
  description: 'Optional, for shared chats: the person ids this message is for. They get a notification; everyone else only an unread. Ignored in a private chat.'
}
```

What the channel server does with it:

- In a **private** chat: `for` is ignored, and the line gets `for: [owner of the thread]`
  (the person whose id starts the thread). The owner's own threads (`main`, `voice`, …) get no
  `for` (7.2).
- In a **shared** chat: ids not in `members` are dropped, and the tool result says so
  ("`for` ignored for per_…: not in this chat"). If `reply_to` points at a person's message, that
  person is added. Duplicates are removed.
- **No `for` in a shared chat** (or none left after dropping): if the newest line in the thread
  is a person's message, the reply is taken as an answer to it and `for` is that person. If not
  (the agent is starting something), the line has `for: []`, which means unread only for
  everyone, and the tool result reminds the agent: "nobody was notified; pass `for` to notify
  someone". An exception: `priority: "urgent"` with no `for` goes to every member.
- A **proactive reply into a private thread that does not exist yet** (`per_…` from the
  snapshot, never written to): the server creates it. Today `unknownThreadError` refuses this.
  Only ids listed in the snapshot's people are allowed, so the agent cannot create arbitrary
  threads this way.

The harness's text-reply mode (`BOT_WEB_REPLIES=text`) cannot pass `for`. In that mode,
`reply_to`, when present, decides `for`. Otherwise the message goes to whoever wrote the last
`in` line.

## 7. Notifications: alert or unread

### 7.1 One rule, per reader

For one agent message (an `out` line) and one person who can read its thread:

```
alert(person, line, thread) =
    the owner's per-agent setting (notify-settings: on / urgent only / off) lets it through
and ( (agent is in 'each' mode and thread is the person's private chat)
      or (agent is in 'each' mode and thread is the owner's own thread and person.role is owner)
      or line.for includes person.id
      or (line.for is empty and line.priority is urgent)        // urgent with no `for`: every member
      or person.sharedNotify is 'all' )
```

`priority` still decides how loud an alert is: `low` means a silent notification, `urgent` means a
heads-up. A message that is not an alert for that person is **unread only**: their chat list shows
the dot, and nothing appears on the phone or watch.

### 7.2 The feed

`FeedItem` (`chat-feed.ts`) adds `for?: string[]` and `shared?: boolean`. The feed still contains
only agent messages. A person's own lines never alert anyone, including in a shared chat (slice 11
in section 14 covers people tagging each other).

`feedForPerson(page, person, ctx)`:

- drops items whose thread the person cannot read (`canRead`);
- takes `for` from the line, **filtered again against `auth.json`** (the shared chat's members
  now, or the thread owner for a private chat). An id that the snapshot added and `auth.json`
  does not have is dropped;
- sets `alert` with the rule in 7.1;
- keeps an item with `alert: false` **only** if the reader asked for `quiet=1`. The new Android
  app and the messenger page ask for it, to update unread dots without a notification. An older
  app does not ask for it, so it sees only alert items and never posts a notification it should
  not.

### 7.3 Web push, Android, and the owner's devices

- **Web push** sends an item to a subscription only when `alert` is true for that subscription's
  person. There is no quiet push: the page updates unread when it is open.
- **The owner's devices** (subscriptions and app sessions with no `personId`) are treated as the
  owner's person record when one exists. **This is a change from today**: right now the owner's
  devices get every agent reply in every thread, including a member's private chats. After this
  change, a member using an agent alone in their private chat does not alert the owner. The owner
  still sees it as unread in the admin app. If there is no owner person record, nothing changes
  for the owner's devices.
- **Android** (`Notify.kt`, `MessageService.kt`): a conversation is keyed by **agent and
  thread**, not by agent alone. Two chats with helperbot (private and "Trip planning") are two
  notification conversations. The title is "helperbot · Trip planning". Quick reply posts to that
  conversation's own thread. Today a reply goes to the thread of the newest item for that agent,
  which could be the wrong chat once there are several. An item with `alert: false` changes no
  notification, and only refreshes the app's unread state.

### 7.4 "Notify me about everything in shared chats"

`PersonRecord.sharedNotify`, `'for-me'` by default. The person changes it from the messenger
menu (`POST /api/me/notify`), and the owner changes their own from the Notifications page. It
applies to every shared chat the person is in, on every one of their devices. The owner's
per-agent setting (on / urgent only / off) still applies on top of it. Muting a single shared
chat is a later slice (14).

## 8. The messenger

Changes in `src/ui/messenger.ts`, `MessengerList.tsx`, `MessengerView.tsx`.

- **List.** For each agent: the person's private chat first, then the agent's shared chats
  (title, small initials of the members, last message with its sender: "Robin: book the 9:40?").
  With one agent and no shared chats, the messenger still opens straight into the chat, as it
  does today.
- **Everyone agents.** The list shows every chat of that agent. Chats another person started
  show that person's name ("Robin's chat"), and there is a small "Shared with everyone" line
  under the agent's name.
- **Unread and "for you".** A dot means unread. An **@** badge on the chat means there is an
  unread message for you. In the thread, a message for you has a thin accent bar and "for you".
  Messages for others show "for Robin" in small text. Unread is computed on the device from what
  it has shown (`readSeenAt`), keyed by agent **and** thread (today it is keyed by agent).
- **Who said it.** In a shared chat, every person's message shows their name. Your own messages
  are on the right as usual. Other people's messages are on the left with their name above them,
  in a colour different from the agent's.
- **Routes.** `/m/<agent>` opens the private chat. `/m/<agent>/<thread>` opens a shared chat or
  another person's chat on an everyone agent. If the person cannot read the thread, it is
  replaced with `/m/<agent>`.
- **Closed chat.** It can be read, the composer is replaced with "This chat was closed by the
  owner", and if the person was removed from it, it is gone from the list.
- **Menu.** It adds a switch, "Notify me about everything in shared chats".

Pictures in a PR for this work use the fake home of the media tool (helperbot, Alex, Robin).

## 9. The owner's admin view

- The chat sidebar (`ChatView` thread list) shows shared chats with their title and a "Shared"
  label, and members' private chats under "People". This only changes labels; the owner could
  already read all of them.
- In a shared chat, the header lists the members, and the composer shows that the owner writes
  as their owner person ("Alex"). The `DeviceBadge` already shows the sender's person name.
- In the admin app, unread counts include members' private chats. Their notifications follow
  7.3.
- The Access page holds the controls (4.3).

## 10. Migration and older versions

- **No migration.** Existing threads stay private chats (members) or the owner's own threads.
  `sharedChats` and `agentSharing` are missing, which means "none" and `each`.
- **Rolling back to an older daemon.** The new top-level keys are kept and ignored. A shared
  chat id does not match any person's prefix, so an older gate refuses it to every member, and
  the owner still sees the thread. The older daemon ignores the `for` field: owner devices get
  every message again (today's behaviour), and member devices get only their private chats. An
  older daemon makes no one see more than before.
- **An older Android app** does not send `quiet=1`, so it gets only alert items (7.2). It still
  groups notifications by agent, so its quick reply can land in the wrong thread (the newest
  item's). The feed gives the item's thread as it does today, which keeps that error small, and
  updating the app fixes it.

## 11. Telegram groups and outside chat apps

Today, a family that wants one agent in a group uses a Telegram group. A shared chat replaces
that for the dashboard and the Android app: the agent is told who each person is (Telegram
gives a username, not a person the owner approved), and alerts follow `for` instead of "every
message alerts everyone". **No Telegram changes** are part of this work. A Telegram group keeps
working as it does.

Later, an outside chat app that relays to the agent (`source_app`, `source_place="channel"`,
`source_conversation`) could map one of its channels to one shared chat. The owner would link
the two, messages from linked accounts would carry `person_id` (agent-scoped-access.md, "Linking
chat-app ids"), and `for` would become that app's mention. This design leaves room for that and
builds none of it.

## 12. Threats

| Attempt | What stops it |
| --- | --- |
| **A member sets `for`** (in the body of `send`, in the text, by sending a fake `out` line) | `appendMessage` builds `in` lines on the server, from a fixed set of fields. `for` is never read from a request, and members cannot write `out` lines. Text such as "tag Robin" is only text. The agent decides, under 6.2. |
| **A member gets the agent to tag someone over and over** | `for` only alerts people in the same chat, so it reaches nobody new. The owner can set the agent to "urgent only" or remove members. Each person muting one chat is slice 10. |
| **The agent (or something writing in its folder) tags a non-member, or edits `people.json`** | The daemon checks `for` again against `auth.json` (7.2). The snapshot is not used to decide who can read anything. |
| **Reading a chat after removal** | `canRead` reads `auth.json` through a cache that changes with `sharingVersion`. The next request gets 403, open sockets close on the sweep (and immediately through `closeHandle`), the feed and push drop the thread. Notifications and pages already on the device cannot be taken back. Section 4.3 says so when removing someone. |
| **Guessing a shared chat id** | 128 random bits. A wrong id gets the same 403 as any other refusal (`memberDeniedResponse`), whether or not it exists. |
| **A shared chat id on the wrong agent** (`/api/chat/gardenbot/threads/shr_…` where the chat is helperbot's) | `canRead` checks the agent and the thread together: a chat is readable only through its own agent. |
| **Attachments** | `fileOk` accepts only ids that start with a thread `canRead` accepts on that agent. A removed member gets 403 for the chat's files too. |
| **Notification leaks** (an alert or a push preview to someone who cannot read the chat) | Every item goes through `canRead` before `alert` is checked, in `feedForPerson` and in the push pump alike. `alert` false is never sent by push. Older apps never get quiet items. |
| **The owner's private chat becoming visible** | Only switching an agent to `everyone` does that. It asks for confirmation with counts per person (4.1, 4.2), and switching back makes the chats private again. |
| **A `trust="talk"` member asks for something in a chat where the owner is present** | Trust belongs to each message (6.2). The owner being in the chat does not raise Robin's requests. |
| **An agent repeats one person's private matters in a shared chat** | It is in the agent's instructions (6.2). The server cannot judge content. As in agent-scoped-access.md, the server's job is to tell the agent truthfully who is reading. |

## 13. Tests

Unit (`tests/member-policy.test.ts`, extended; `tests/shared-chats.test.ts`, new):

- `canRead`: private chats as today; a shared chat the person is in, on the right agent, on the
  wrong agent, after removal; a closed chat (read yes, send no); an everyone agent with each kind
  of thread, including the `i-…`, `app` and hidden threads (no); attachments of each.
- The store: owner only, needs the owner person record, 2–20 members, members must have the
  agent, the agent and person removal cascades, `looksLikeState` with damaged entries, and
  rollback (an older checker reads the file without damage).
- The `alert` rule (7.1) as a table: private, owner thread, `for` hit or miss, empty `for`
  with urgent, `sharedNotify: 'all'`, the owner's setting set to off.
- The reply tool: non-members dropped from `for` and reported; `reply_to` adds its author; no
  `for` after a person's message means that person, and after the agent's own line means nobody;
  `for` ignored in a private chat; creating a `per_…` thread from the snapshot, and refusing any other
  unknown id.

Route level (`tests/member-access.test.ts`, extended): Alex (owner person) and Robin (member),
helperbot in `each` mode with the shared chat "Trip planning", and travelbot in `everyone` mode.

- Robin lists helperbot threads: her own and "Trip planning", not Alex's `main`. On travelbot
  she sees every conversation thread.
- Robin's message in the shared chat reaches the agent with `chat="shared"`, `members`, and her
  person fields.
- Feed and push: an agent line `for: [Robin]` alerts Robin, and with `quiet=1` Alex gets it as
  `alert: false`. Without `quiet=1`, Alex does not get it at all. An agent reply in Robin's
  private chat does not alert Alex's devices (the owner change in 7.3).
- After Robin is removed from the chat: the thread is 403, her socket closes, its attachments
  are 403, and the feed and push leave it out.
- `POST /api/me/notify` changes only the caller's own setting. `/api/shared-chats*` and
  `/api/agents/*/sharing` need Owner, and the switch to `everyone` returns 409 without `confirm`.

UI (`messenger.ts` is pure): the list order, the @ badge, unread keyed by agent and thread,
routes with a thread, the closed chat view. The network audit test (agent-scoped-access.md 8.3)
also opens a shared chat. Android: `Notify` keyed by agent and thread, `alert: false` posts
nothing, quick reply uses the conversation's own thread.

## 14. Build slices, in order

Each one ends with its tests passing and `bun run typecheck`.

1. **Store.** `SharedChatRecord`, `agentSharing`, `sharedNotify`, `newSharedChatId`, the
   cascades, `looksLikeState`, the `sharingVersion`. Tests: the store.
2. **Who can read what.** `canRead`, the new `MemberCtx`, `fileOk` by agent, the gate's cache,
   the thread list, 403 in a closed chat, closing sockets on removal. Tests: policy and routes.
3. **Owner controls.** `/api/shared-chats*`, `/api/agents/<agent>/sharing` with confirmation,
   `seeyourai people sharing|chats …`. The daemon writes `people.json` for each agent.
4. **The agent side.** `chat`, `chat_title` and `members` in the envelope, the instructions
   paragraph, `for` on `reply` and `ask`, the `people` tool, creating a private thread from the
   snapshot.
5. **Feed and push.** `for` and `shared` on `FeedItem`, `alert` in `feedForPerson`, `quiet=1`,
   the push filter, owner devices as the owner person, `POST /api/me/notify`.
6. **Android.** Conversations keyed by agent and thread, `quiet=1`, quick reply to the right
   thread, `alert: false` posts nothing.
7. **Messenger.** The list, routes with a thread, names on messages, "for you", the @ badge,
   closed chats, the notify switch.
8. **Admin.** The People section's Sharing choice and Shared chats list, labels in the admin
   chat sidebar.
9. **Docs.** A "Shared chats" section in `docs/USING.md` (and in the Notifications part), and
   `docs/SECURITY.md` (who can read a shared chat).

Later, not in this build:

10. Muting one shared chat per person ("Nothing" / "For me" / "Everything").
11. A person tagging another person (`@Robin` in the composer, a server-checked `mentions` list
    on the `in` line that alerts that person). Until then, people's own messages never alert
    anyone.
12. Shared chats with more than one agent.
13. Linking an outside chat app's channel to a shared chat (section 11).
