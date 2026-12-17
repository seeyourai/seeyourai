# Messaging gateway: a plugin system for every source

Status: design. Nothing here is built yet.

## In one screen

Three words carry the whole design:

- A **source** is anywhere a message comes from: Telegram, Buzz, the dashboard's web
  chat, the scheduler, and later anything else (say, examplechat).
- A **plugin** is the code for one source. It is a separate process that speaks one small
  public protocol. It reports facts (who sent it, where, what it says) and delivers
  replies. It never decides who may talk to the agent.
- The **gateway** is one long-lived part of the daemon that hosts every plugin. It knows
  nothing about any source.

What the gateway does with every message, from every source, is the same:

1. **One policy per agent.** It checks the sender and conversation against the agent's one
   policy. The rules are in [Who can talk to an agent](../WHO-CAN-TALK.md). Today each
   channel enforces them in its own code; with the gateway they are enforced in one spot.
   A refused message is dropped with no text kept.
2. **Everything becomes mail.** An allowed message is written once to the agent's mail
   inbox. The agent reads every source the same way and answers with the same reply tools.
3. **One wake rule.** An asleep agent wakes when its mail inbox is not empty, or when
   someone asks it to.
4. **Replies go back the same way.** A reply goes into the gateway's outbox, which hands
   it to the plugin that owns the conversation.

```mermaid
flowchart LR
  SRC["Sources<br/>Telegram, Buzz, web chat,<br/>scheduler, examplechat"]
  PLG["Plugins<br/>one process per plugin,<br/>serving its connections"]
  subgraph G["Gateway, in the daemon"]
    POL{"The agent's<br/>one policy"}
    LED["Ledger<br/>each message once"]
    OUT["Outbox<br/>replies, with retries"]
  end
  DROP(["Dropped, no text kept"])
  subgraph A["Agent"]
    INBOX[("Mail inbox")]
    SES["Session"]
  end
  SRC <--> PLG
  PLG -- "Message: facts only" --> POL
  POL -- "allowed" --> LED --> INBOX
  POL -- "refused" --> DROP
  INBOX -- "not empty: wake" --> SES
  SES -- "reply tool" --> OUT
  OUT -- "send to a Conversation" --> PLG
```

**Adding a source = writing a plugin.** It ships a manifest and speaks the protocol. The
core, the policy, the mail format, the reply tools and the wake rule do not change.

Mail between agents keeps its own path and its own trusted-computer check; it already
lands in the same inbox.

## Words used here

Some of these words already mean something else in seeyourai. In this page they always
mean the gateway's version:

| Word here | Not to be confused with |
| --- | --- |
| **plugin** (a gateway plugin) | a Claude Code plugin, such as `plugin:telegram@…` in an agent's launch command |
| **ledger** (the gateway ledger) | the usage ledger that counts tokens and cost |
| **Capability** | device access capabilities (`src/lib/access/capabilities.ts`) |
| **Sender** | the web chat's sender record (`src/lib/channels/sender.ts`) |
| **Message** | Telegram's Bot API `Message` type (`channels/telegram/bot-api.ts`) |
| **Connection** | a Claude plan account, which this design never calls a connection |
| **channel** (a Conversation `kind`) | seeyourai's channels (Telegram, mail, web), which this design calls sources |

In code, every type here takes a `Gateway` prefix (`GatewayMessage`, `GatewaySender`,
`GatewayCapability`, `GatewayConnection` …) and lives under `src/lib/gateway/`, so none
of them shadows an existing name.

## Primitives

Nine primitives make up the protocol. The table shows where each one appears; the
sections below define them.

| Primitive | Who makes it | Where it travels |
| --- | --- | --- |
| [Message](#message) | plugin | `inbound` |
| [Conversation](#conversation) | plugin | inside a Message and an Outbox item |
| [Sender](#sender) | plugin | inside a Message |
| [Capability](#capability) | plugin | the manifest, sent with `hello` |
| [Connection](#connection) | owner | `start` |
| [Binding](#binding) | owner | stays in the gateway; plugins never see it |
| [Cursor and ack](#cursor-and-ack) | plugin, then gateway | `start`, `inbound`, `ack` |
| [Outbox item](#outbox-item) | agent, through a reply tool | `send` |
| [Status](#status) | plugin, plus the host | `status` |

### Message

A **Message** is one inbound message, in the same shape for every source. It carries
facts only: a plugin never drops a message for policy and never picks the agent.

```ts
interface Message {
  connection: string            // the Connection it arrived on (the id from `start`)
  id: string                 // the platform's message id, unique within the Connection
  conversation: Conversation               // where it was written; replies go here by default
  sender: Sender
  text: string
  files?: FileRef[]          // { ref, name, mime, size }; fetched only after the policy allows
  replyTo?: string           // the platform id of the message it answers, if any
  at: string                 // ISO time from the platform
  cursor?: string            // opaque; see "Cursor and ack"
}
```

Files come as references, so nothing is downloaded for a sender the policy refuses.

### Conversation

A **Conversation** is somewhere a plugin can deliver a reply: a DM, a group, a channel, a thread,
a schedule run.

```ts
interface Conversation {
  key: string                       // stable, opaque; e.g. "chat:-100…/topic:7"
  kind: 'dm' | 'group' | 'channel' | 'thread' | 'other'
  attrs?: Record<string, string>    // shown to the agent as-is (chat_id, thread …)
  label?: string                    // for the UI only
}
```

Only the plugin reads `key`. The gateway stores it, compares it for equality and hands it
back. `kind` lets a policy say "DMs only" without knowing the platform. `attrs` are the
fields agents see today (`chat_id`, `message_id` …), passed through untouched, so existing
prompts keep working.

### Sender

A **Sender** is who wrote the message, as strongly as the platform can prove it.

```ts
interface Sender {
  id: string                         // stable on the platform: user id, public key, device id
  proof: 'platform' | 'signed' | 'session' | 'none'
  owner?: boolean                    // set only when the platform proves this is the owner
  name?: string                      // a label; never used for a decision
}
```

The policy matches on `id`. `proof` says how strong `id` is: the platform's own user id,
a cryptographic signature, a signed-in dashboard session, or nothing. Anyone can change a
name, so names are shown, never trusted.

### Capability

A **Capability** is one thing a plugin can do on its platform. The plugin lists its
capabilities in its manifest.

```ts
type Capability =
  | 'send' | 'edit' | 'react' | 'typing' | 'files' | 'threads'
  | 'pairing' | 'permission-prompts'
```

The gateway refuses an Outbox item the plugin cannot do. The dashboard shows only the
controls that apply, and the agent only sees the reply tools some bound connection can carry
out. `pairing` means the plugin can deliver the gateway's pairing reply to a stranger.
`permission-prompts` means it can show a yes/no prompt and return the answer.

### Connection

An **Connection** is one configured copy of a plugin: one bot token, one community, one web
chat. A plugin can have several connections.

```ts
interface Connection {
  id: string                          // e.g. "telegram-helperbot"; never made from the secret
  plugin: string                      // the manifest's name
  config: Record<string, unknown>     // checked against the manifest's config schema
  secrets: Record<string, SecretRef>  // e.g. { token: "secret:telegram-helperbot" }
}
```

Secrets are stored by reference in the secret store. The host looks them up and gives them
to the plugin in `start`, over stdin, never on the command line, in the environment or in
logs.

### Binding

A **Binding** connects one connection to one agent.

```ts
interface Binding {
  connection: string
  agent: string
  conversations?: string[]             // optional: only these Conversation keys go to this agent
}
```

One connection can serve several agents (a shared bot token), and one agent can have many
connections. A Binding carries no policy. Each agent has one policy, the same for every
source; its rules are in [Who can talk to an agent](../WHO-CAN-TALK.md).

### Cursor and ack

A **cursor** is the plugin's bookmark on the platform; an **ack** tells the plugin it may
move that bookmark forward.

Intake is at-least-once: a message may arrive twice, but is never lost. Each Message has a
ledger key, `<connection>:<id>`. The gateway writes the mail first and only then sends `ack`
with the Message's `cursor`. On `ack` the plugin confirms to the platform (for Telegram,
the next `getUpdates` offset). At `start` the host passes back the last saved cursor. A
repeat is found in the ledger and written nowhere.

### Outbox item

An **Outbox item** is one action on a Conversation, written by the agent's reply tools.

```ts
interface OutboxItem {
  id: string                    // the gateway's id; the plugin can use it to skip a repeat
  connection: string
  conversation: Conversation                  // usually the Conversation the agent is answering
  op: 'send' | 'edit' | 'react' | 'typing' | 'prompt'
  text?: string
  files?: string[]              // local file paths to upload
  target?: string               // platform id of the message to edit or react to
  emoji?: string
}
```

Each `op` needs its capability: `send` needs `send`, `edit` needs `edit`, `react` needs
`react`, `typing` needs `typing`, `prompt` needs `permission-prompts`, and `files` needs
`files`.

### Status

A **Status** is the health of one connection.

```ts
interface Status {
  connection: string
  state: 'starting' | 'running' | 'degraded' | 'conflict' | 'error' | 'stopped' | 'incompatible'
  since: string
  detail?: string
  lastInbound?: string
  lastSend?: string
}
```

The plugin reports it. The host sets `stopped` when a plugin goes away and `incompatible`
when it never starts, and adds restarts, outbox depth and whether the process is alive.
`conflict` means another poller holds the same token.

## The plugin API

### Manifest

```json
{
  "name": "examplechat",
  "version": "1.2.0",
  "protocol": [1, 1],
  "run": { "command": "node", "args": ["dist/plugin.js"] },
  "capabilities": ["send", "edit", "react", "files", "threads"],
  "config": { "type": "object", "properties": { "server": { "type": "string" } } },
  "secrets": [{ "name": "token", "label": "Bot token" }]
}
```

`protocol` is the lowest and highest protocol version the plugin speaks. `config` is a
JSON Schema: the dashboard builds the connection form from it and the host checks it.
`secrets` names what the plugin needs; the values never live in the manifest or the
connection file.

### Transport: JSON lines over stdio

**One process per plugin.** The process serves every connection of that plugin: the host
sends one `start` per connection. So a token shared by several agents is still polled once.

The process reads and writes **JSON-RPC 2.0 messages, one per line, on stdin and stdout**.
Stderr is its log. MCP (Model Context Protocol) servers and language servers work the same
way, for the same reasons:

- **Any language.** Anything that reads and writes lines can be a plugin. No SDK is
  required, though we ship a small TypeScript one.
- **It crashes alone.** A plugin that leaks, hangs or dies is one process. The host
  restarts it; the daemon and the other plugins keep running.
- **It installs as a package.** A folder with a manifest and a command. Built-ins ship
  inside the release the same way.
- **Nothing listens on a port.** No local auth to get wrong; the parent owns the pipe.

Considered and set aside: in-process modules (one bad plugin can take the daemon down, and
only one language), and HTTP or WebSocket servers (ports, auth and discovery to manage for
no gain on one computer).

**Spawned or attached.** A plugin connects in one of two ways. Both speak
the same JSON lines, `hello` first.

- **Spawned** (the default): the host runs the manifest's `run` command and owns its stdin
  and stdout. The host restarts it if it dies.
- **Attached**: something else starts the plugin, for example a platform that runs its
  plugins inside its own app. The plugin connects to the gateway's local socket,
  `gateway/attach.sock`, which only the owner's user can open, and proves itself with a
  token the host keeps in an owner-only file. The host cannot restart an attached plugin.
  While it is gone its connections show `stopped` and the outbox keeps their replies until it
  connects again.

### Protocol methods

| Direction | Method | Kind | What it does |
| --- | --- | --- | --- |
| plugin → host | `hello` | request | sends its manifest; the host answers with the protocol version to use |
| host → plugin | `start` | request | `{ connection, config, secrets, cursor }`: start one Connection; answers once intake runs |
| plugin → host | `inbound` | notification | one `Message` |
| host → plugin | `ack` | notification | `{ connection, id, cursor }`: the mail is written; the plugin may confirm to the platform |
| host → plugin | `fetch` | request | `{ connection, ref, path }`: write an accepted Message's file to `path` |
| host → plugin | `send` | request | one `OutboxItem`; answers `{ platformId? }` or an error with `retryable` |
| plugin → host | `status` | notification | one `Status` |
| plugin → host | `log` | notification | `{ level, text, connection? }`; the host cuts known secrets from it |
| host → plugin | `stop` | request | `{ connection }`: finish sends in flight, stop intake; answers when nothing new will come |

Lines are capped at 1 MB; files move by path, never inline. Every request has a timeout
(`send` 60 s, `start` 30 s). A plugin that misses three in a row is restarted.

### Versioning

The protocol version is one integer, starting at `1`. Within a version, changes only add:
new optional fields and new methods, which a side that does not know them ignores (an
unknown request gets "method not found"). A breaking change raises the version. The host
supports the current and the previous version for at least one release cycle. A plugin
with no version in common is not started and shows `incompatible`.

### Lifecycle

```
seeyourai gateway plugin install <folder-or-package>   # checks the manifest
seeyourai gateway connection add examplechat --name examplechat-team   # config form + secrets
seeyourai gateway bind examplechat-team helperbot      # this connection serves this agent
seeyourai gateway start|stop examplechat-team          # one connection
seeyourai gateway plugin update examplechat            # stop, swap, start; the outbox waits
seeyourai gateway plugin remove examplechat            # only once no connection uses it
```

The dashboard does the same through `/api/gateway`.

## The gateway core

The core lives in the existing daemon. The daemon already runs all the time as an OS
service on every computer, and already takes in mail and web chat. The core has six jobs,
and none of them names a source. Every folder in this doc is under the seeyourai home
folder; `inbox/` and `seen/` are the agent's `mail/<agent>/` folders.

| Job | Guarantee |
| --- | --- |
| Plugin host | a plugin that fails takes down only itself |
| Policy | a refused message is never written, so it never reaches or wakes the agent |
| Ledger | the mail is written before the `ack`; a message is written once |
| Outbox | a reply is kept until it is sent or reported as failed |
| Wake | an agent with mail waiting is woken |
| Status | every connection's health is visible and errors are alerted |

- **Plugin host.** Starts each spawned plugin in its own folder with a clean environment
  (no daemon secrets). Restarts it with backoff: wait 1 s, then double, up to 5 min.
  Where the OS allows, caps memory and open files, and marks a plugin `degraded` when it
  uses too much CPU. Kills a plugin that does not answer `stop` in time.
- **Policy.** For each `inbound`, finds the Bindings for its connection (and Conversation) and
  applies each bound agent's policy to the Message's Sender and Conversation. The rules are in
  [Who can talk to an agent](../WHO-CAN-TALK.md) and are not repeated here. A refused
  Message leaves one log line with no text. If the policy calls for pairing and the
  connection has `pairing`, the gateway's pairing reply goes out through the outbox, so
  pairing works while the agent sleeps. Today's per-source settings (Telegram's
  `access.json`, Buzz's owner key, dashboard sign-in) become inputs to this one policy,
  not checks of their own.
- **Ledger.** Takes an allowed Message through five steps, always in this order:
  1. `fetch` its files into `gateway/files/<agent>/`;
  2. write the mail (a temp file, renamed into `inbox/`);
  3. add its key to `gateway/ledger/<connection>.jsonl`;
  4. save its cursor in `gateway/cursors/<connection>`;
  5. send `ack`.

  A crash before step 2 loses nothing: the platform sends the message again. A crash
  between steps 2 and 5 replays it; the ledger, or the mail id (made from the key) in
  `inbox/` or `seen/`, finds it, and nothing is written twice. The ledger keeps 7 days of
  keys.
- **Outbox.** Lives in `gateway/outbox/<agent>/`. An item is claimed by moving it into
  `sending/`, sent with `send`, and moved to `sent/` with its `platformId` (later edits
  and reactions need it). A `retryable` error waits and tries again; after 5 tries the
  item moves to `failed/` and the operator is alerted. On start, items left in `sending/`
  are sent again: a rare double reply beats a lost one, and the item id lets a plugin skip
  the repeat. An agent may send only to a Conversation it has received from, or one its policy
  allows.
- **Wake.** One rule; see [The one wake rule](#the-one-wake-rule).
- **Status.** `GET /api/gateway`, `seeyourai gateway status` and the Computers page show
  plugins, connections, bindings, each Status, outbox depth and the last error. Viewers can
  read; the owner can also start, stop and bind. A change to `error` or `conflict` alerts
  the operator once per streak.

Adding a source touches none of this. A new plugin brings its manifest and process; the
owner adds an connection and binds it; the core treats it like every other.

## The built-ins, as plugins

The built-in plugins ship with the release and speak the same public protocol. A
third-party plugin of the same shape could replace any of them.

| Plugin | Transport | `Sender.proof` | Capabilities |
| --- | --- | --- | --- |
| Telegram | spawned | `platform` | all, including `pairing` and `permission-prompts` |
| Web chat | spawned | `session` | send, edit, react, files, typing, permission-prompts |
| Scheduler | spawned | `platform` | send |
| Buzz | attached | `signed` | send, react, files, threads |

- **Telegram** (`plugins/telegram`) reuses today's `channels/telegram/bot-api.ts`, which
  has no dependencies. It long-polls `getUpdates` and returns the next offset as the
  Message `cursor`. A 409 Conflict becomes the `conflict` status. Since one process per
  computer polls each token once, the token lock goes away.
- **Web chat** (`plugins/web`) reads new owner lines from the daemon's local chat API and
  posts replies to it. The dashboard keeps writing the thread file, which stays the
  history it shows.
- **Scheduler** (`plugins/scheduler`) owns the minute tick. A due run is a Message whose
  Conversation is that run. The agent's `reply` to that Conversation marks the run done, which replaces
  today's `schedule_done` tool.
- **Buzz** (`plugins/buzz`) is one more chat source. Its plugin runs inside the platform's
  own plugin host, so it uses the attached transport. Senders are public keys.

## The agent side

**One delivery path: mail.** `server:mail` already brings mail into the session in every
delivery mode (channel push, typed into the terminal, or a hook), so every harness and
local model gets every source with no new code. A gateway mail is an ordinary
`MailRecord` (`channels/mail/mail.ts`) with one optional `source` block:
`{ plugin, connection, conversation, sender, key, files, attrs? }` (`attrs` are the Message's tag attributes).
Mail without it is peer mail, as today. A reader honours the block only when the record also
carries the marker `gateway: true`, which one writer (`writeGatewayMail`) sets; a hand-written
file with a `source` block but no marker renders as plain peer mail. Remote ingest strips both,
so mail from another computer can never claim to be a local source. Processes running as the same
user are inside the trust boundary (they could already write any inbox file), so the marker guards
against remote mail and accidents, not local malice.
A gateway mail sets mail's existing `conversation_id` to a hash of
`<connection>:<Conversation.key>`, so for gateway mail both mean the same Telegram chat or
web thread. Peer mail keeps its own random `conversation_id`, unchanged.
It renders with the tag and attributes agents see now:

```
<channel source="telegram" chat_id="…" message_id="…" user="…" ts="…">text</channel>
```

`source` is the plugin name; the other attributes are the Conversation and Message `attrs`,
passed through. Prompts and skills that read them keep working. Attribute names must be plain
identifiers (`[A-Za-z_][A-Za-z0-9_]*`), and `source` and `ts` are reserved (the renderer sets them).
Only the typed/inject form matches today's tags byte for byte, and no delivery path uses it yet. On
the channel push and hook paths the tag is named after the mail server (`source="mail"`), and the
fields a reply threads on are not carried yet. The step that first writes gateway mail handles both.

**Generic reply tools** in `server:mail`. Each call writes one Outbox item:

| Tool | Outbox `op` |
| --- | --- |
| `reply({ to, text, files? })` | `send` |
| `edit({ to, text })` | `edit` |
| `react({ to, emoji })` | `react` |
| `typing({ to })` | `typing` |

`to` is an inbound mail id (the gateway looks up its Conversation) or a Conversation from an earlier
mail. A tool is listed only when at least one of the agent's bound connections has the
capability; a call on an connection without it gets a clear error.

**Permission prompts** go out as `prompt` items to the owner's Conversations, on connections that
have `permission-prompts`. The answer comes back to `server:mail` as a file in the
agent's folder, never as mail, so nobody can answer one by sending a message.

The session-side source servers go away: `server:telegram`, `server:scheduler` and
`server:buzz`. `server:web` keeps only its own tools (canvas, ask).

## Today, by source

This is the code the gateway replaces. Each source takes messages in, holds them and wakes
the agent in its own way:

| Source | Who takes a message in | Where it waits | How it wakes a sleeping agent |
| --- | --- | --- | --- |
| Telegram | the **session's** channel server (`channels/telegram/telegram.ts`) | nowhere; Telegram holds it | a daemon sleep watch (`src/lib/channels/telegram-sleep-watch.ts`, `src/commands/telegram-sleep-service.ts`, a 3 s timer in `src/commands/daemon.ts`) that shares `channels/telegram/poller-lock.ts` |
| Buzz | Buzz's plugin host runs `src/commands/buzz-bridge.ts` | `buzz/agents/<agent>/inbox/`, or the web chat | none; it falls back to web chat |
| Web chat | the daemon's chat route (`src/commands/chat.ts`) | `channels/<agent>/web/threads/*.jsonl` | the newest web line (`newestWebInMs` in `src/commands/idle-sleep.ts`) |
| Scheduler | the minute tick (`src/commands/schedule-channel.ts`) | `scheduler/<agent>/inbox/` | waiting schedules |
| Mail | `send_mail` and peer intake | `mail/<agent>/inbox/` | `inboxCount` |

Every channel server also has its own copy of the delivery checks (`goingToSleep` and
`whenClientReady` in `channels/delivery-gate.ts`), and `wakeReasonOf`
(`src/lib/bot/sleep-state.ts`) combines four separate wake checks. Telegram is the odd
one out: its intake lives in the session, so it stops when the session sleeps.

## The one wake rule

> **An asleep agent wakes when its mail inbox is not empty, or when someone asks it to.**

Every outside message is mail, written only after the policy allowed it, so a file in the
inbox is always a real reason to wake. `wakeReasonOf` shrinks to the wake request and
`inboxCount`. These go: the Telegram sleep watch with its service and timer,
`newestWebInMs` and the waiting-schedules check in the wake path, and Buzz's fallback
to web chat. An agent with mail waiting does not go to sleep. Waking by hand is unchanged.

## Compatibility with existing installs

Existing installs already hold months of chat threads, mail, schedules and channel
settings. The gateway must not break them:

- **Nothing on disk is rewritten.** Thread files, mail folders, `access.json`, schedules
  and the chatapp settings stay where they are and keep their format. The gateway reads
  them as they are. New data goes in new folders (`gateway/…`).
- **Formats only grow.** `source` is an optional block on mail, and `conversation_id` keeps
  its meaning for peer mail. An older release ignores what it does not know.
- **Every step can be switched off.** Each source moves behind its own setting (for
  Telegram, `TELEGRAM_INTAKE=gateway`), and switching it off goes back to today's path with
  the same data.
- **Old tool names keep working** for a release as aliases (see the risks below).
- **If a breaking change ever turns out to be needed,** its release notes carry a short
  upgrade prompt the owner can paste to their agent, saying what to change and how to check
  it worked.

## Migration: small, reversible PRs

Each PR comes with its tests, written against a fake plugin, a fake Bot API and a
temporary home. Each can be undone by a setting or a revert. The order is primitives and
protocol, then the host, then each built-in as a plugin.

1. **Primitives and mail envelope.** The types above, `source` on `MailRecord`, and its
   rendering. Nothing writes it yet. *Tests:* each source renders byte for byte as today.
2. **Protocol.** The JSON-RPC and manifest schemas, versioning, the attach socket, a small
   TypeScript plugin SDK, and a **conformance kit** any plugin can run. *Tests:* a fake
   plugin passes; bad manifests, oversized lines and version gaps are refused.
3. **Host.** Spawn and supervise, limits, policy, ledger, cursors, outbox and
   `/api/gateway`, run with only the fake plugin. *Tests:* a replay writes nothing, a
   crash between write and `ack` makes no repeat, `sending/` is retried, a crashing plugin
   is restarted while the daemon keeps running.
4. **Reply tools** in `server:mail`, plus the old tool names as aliases (risk 6).
   *Tests:* each tool writes the right Outbox item; a missing capability is a clear error.
5. **Telegram plugin, behind a flag.** Per agent, `TELEGRAM_INTAKE=gateway` (the default
   stays `session`); outbound first, then inbound. *Tests:* an allowed DM makes one mail,
   a stranger makes none and gets the pairing reply, groups need the mention, a restart
   makes no repeat, a 409 shows `conflict`, an idle connection makes about 120 calls an hour.
   One quiet agent first, then all of them.
6. **Telegram through the gateway by default.** Remove `server:telegram`, the sleep watch,
   its service and its timer. *Tests:* the wake tests pass with no sleep watch.
7. **Scheduler plugin.** Remove `server:scheduler`. *Tests:* a due run makes one mail; a
   `reply` to the run marks it done.
8. **Web chat plugin.** *Tests:* a dashboard line makes one mail; the added delay is
   measured (risk 3).
9. **Buzz plugin**, attached. Remove `server:buzz` and the web-chat
   fallback. *Tests:* an attached plugin that drops and reconnects loses no reply.
10. **Wake rule cleanup.** `wakeReasonOf` keeps only the request and `inboxCount`.
    *Tests:* each source wakes a sleeping agent through mail alone.

**Why Telegram goes first:** it is the only source whose intake lives in the session, so
moving it removes the most code and risk, and its platform offset tests the ledger early.

## Risks and open questions

Each has a recommended answer.

1. **When the daemon is down, nothing comes in.** *Recommended:* accept it. Telegram holds
   messages for 24 h; web chat, scheduler and mail are on disk; the OS service restarts
   the daemon. Keep no fallback poller in the session after PR 6: two pollers is the bug
   this removes.
2. **One process per plugin costs memory**: three spawned Node processes on every
   computer. *Recommended:* measure it in PR 3. If it is too much, a built-in written in
   TypeScript may run in a worker thread that speaks the same JSON lines.
3. **Web chat through a plugin adds a hop.** *Recommended:* accept it unless PR 8 measures
   more than 50 ms added; if it does, use the same worker-thread option.
4. **Permission prompts start inside the session**, since only the session's channel sees
   them. *Recommended:* `server:mail` turns each into a `prompt` item and reads the answer
   from a file (see [The agent side](#the-agent-side)).
5. **The mail loop guard was built for agent-to-agent mail.** *Recommended:* gateway mail
   skips the per-pair and per-thread limits, keeps the global one, and adds a per-Conversation
   limit.
6. **Tool names change** (Telegram's `reply` becomes mail's `reply`). *Recommended:* for
   one release the old names stay as thin aliases that write the same Outbox items.
7. **Attachments take disk.** *Recommended:* fetch only after the policy allows, cap each
   at 20 MB, and prune after 30 days.

## Third-party plugins later

Not part of this build, but the protocol needs no change for it. An outside plugin would
also need:

- **Trust.** A signed package, the publisher shown at install, and the owner's explicit OK.
- **Permissions in the manifest.** The network hosts it may reach and the secrets it gets;
  the host refuses anything undeclared.
- **A sandbox.** The same OS sandbox jobs run in: no home folder, no other plugin's files,
  network limited to the declared hosts.

Plugins written for another framework could come in through an **adapter plugin**. For
example, OpenClaw-style channel plugins could run inside a small adapter process that
turns their inbound callback into `inbound` and their send call into `send`. The gateway
sees one more plugin.
