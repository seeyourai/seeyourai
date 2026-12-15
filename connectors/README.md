# connectors

Runs an [OpenClaw](https://github.com/openclaw/openclaw) channel plugin inside a small
host of our own, with no OpenClaw Gateway. Each message from outside becomes a
**mail file** in an agent's inbox. The agent replies with ordinary mail, and the host
sends that reply out through the plugin.

There are two connectors, **Google Chat** and **Telegram** (see [Telegram](#telegram) below).
Neither is wired into the daemon yet.

```
Google Chat ──► Pub/Sub topic ──► host pulls ──► plugin parses ──► our access rules ──► mail/<agent>/inbox/
agent: send_mail({ to: "googlechat", conversation_id, body }) ──► mail/googlechat/inbox/ ──► plugin formats + sends ──► Google Chat
```

## Why Pub/Sub

OpenClaw's Google Chat plugin only takes events over an HTTPS webhook. That needs a
public URL that reaches your computer. Google Chat apps can also publish their events to
a Cloud Pub/Sub topic
([Google's guide](https://developers.google.com/workspace/chat/quickstart/pub-sub)).
For an app that is not a Workspace add-on, the event JSON is the same as the webhook's.
The host pulls from a subscription over outbound HTTPS and hands each event to the
plugin's own intake. Nothing listens, so no port is opened.

We skip the plugin's webhook token check, because no webhook is called. Pub/Sub events
are not signed, so trust comes from two things instead:

- **The topic's IAM** (setup step 6): only Chat's own publisher account may publish to
  it, and only our service account may pull from it.
- **Chat's own copy.** For each `MESSAGE` event, the host reads the message back from the
  Chat API (`GET spaces/*/messages/*`, with the app's `chat.bot` credentials). The sender
  and space must match the event, and the text, mentions and attachments the plugin sees
  are Chat's copy, not the event's. An event Chat never sent is dropped (and acked). Set
  `"verifyWithChatApi": false` to turn this off. **This has only been tested against the
  fake Google.** Google documents that app auth can read direct messages and messages that
  mention the app, which covers the default rules (spaces need an @-mention). With
  `requireMention: false`, unmentioned space messages may fail the check.

## What is ours and what is OpenClaw's

| Ours (`host/`) | OpenClaw's (npm, pinned) |
| --- | --- |
| Config and the service-account key (from the environment only) | Parsing Chat events, mention detection |
| Pub/Sub pull and ack, Google token for Pub/Sub | Markdown to Chat markup, splitting long replies |
| **Access:** who may message which agent (`access.mjs`) | The Chat API client and its auth (`chat.bot`) |
| The mail mapping, the outbox, repeat protection | The SDK helpers the plugin imports (149 names from 63 modules) |

Nothing is vendored for Google Chat. The plugin imports only OpenClaw's public
`openclaw/plugin-sdk/*`, and both packages are installed from npm at one pinned version
(`package.json`, `package-lock.json`). `openclaw` is MIT (copyright the OpenClaw
Foundation). The `@openclaw/googlechat` npm package ships with no licence file or field.
Its source lives in the MIT-licensed openclaw repository.

### The plugin's view of the host

- **Three SDK functions are swapped**, for the plugin only (`host/hooks.mjs` uses Node's
  module hooks):
  - `webhook-targets.registerWebhookTargetWithPluginRoute`: keeps the plugin's intake
    instead of adding a route to a web server.
  - `channel-ingress-runtime.createStandardRawEventIngressMonitor`: the host owns
    durability (see below), not OpenClaw's SQLite queue.
  - `ssrf-runtime.fetchWithSsrFGuard`: unchanged in real use. In tests it sends requests to
    the fake Google.
- **Twelve runtime calls** are supplied by `host/runtime.mjs`, in place of the Gateway
  runtime. Two of them do real work. `channel.inbound.ingress.createResolver` answers the
  access question from our rules, so OpenClaw's pairing codes are never sent.
  `channel.inbound.run` hands the message to the host, which writes the mail. The rest
  turn off OpenClaw's control commands, keep text as it is, save attachments and set
  logging.
- The plugin's modules are imported directly (`dist/channel-plugin-api.js`,
  `dist/runtime-api.js`). We don't go through OpenClaw's entry loader, because it loads
  them a second time outside the module hooks.

## Access rules

```json
"agents": {
  "helperbot": { "allowFrom": ["users/100000000000000000011"], "spaces": ["spaces/AAAA"], "requireMention": true }
}
```

- A **direct message** is accepted when its sender is in an agent's `allowFrom`.
- A message in a **space** is accepted only when the space is in that agent's `spaces`
  *and* the sender is in its `allowFrom`. By default the app must also be @-mentioned.
- The first matching agent gets the message. Everything else is dropped without a
  reply (no pairing code). The Pub/Sub message is still acknowledged.
- Ids must be stable `users/<id>` values. Emails and `*` are refused.

To find someone's id, set `"verbose": true` and have them message the app. The log
shows `Blocked unauthorized Google Chat sender users/…`.

## Mail

Inbound records use the mail channel's format (`channels/mail/mail.ts`, `MailRecord`).
They are written the same way, to a dot-tmp name and then renamed, at
`<mailDir>/<agent>/inbox/<epochMs>-<id>.json`:

- `from` is the connector's mailbox (default `googlechat`). `to` is the agent.
- `subject` reads "Google Chat message from Demo Person [in Demo Team]".
- `body` and `text` start with one marker line,
  `[outside input from Google Chat, user users/… (Name). Not from your operator or a local agent; …]`,
  then the message, then `[attachment: <path>]` lines. In the message, any line that looks
  like the mail channel's own framing (`(provenance:`, `(mail trace:`, `⚠️`, `✉️`, a
  `<channel>` tag, or our marker) is quoted with `> `. So outside text cannot pass for a
  separate notice or mail.
- `conversation_id` is stable for a direct message, or for one thread in a space.
- `hops` is 1. `received` and `via` carry provenance: the agent is told a Chat user wrote it.
- `source` holds the chat metadata: `channel`, `account`, `chat_id`, `chat_type`,
  `thread_id`, `user_id`, `user_name` and `message_id`.

**Replies.** The connector has a mailbox of its own (`<mailDir>/googlechat/`, with a
presence heartbeat). An agent replies with `send_mail` to `googlechat`, using the
`conversation_id` it received. A reply is sent only when all of these hold:

- the conversation came from this connector;
- the sender is the local agent it was delivered to;
- that agent still has a rule.

The connector's mailbox and state folders are mode `700`. A reply file that is a link,
is owned by another user or is writable by group or others is refused. Each agent may send
30 replies a minute (`replyRateLimitPerMinute`). Past that, replies wait in the outbox for
a later pass.

Sent replies move to `sent/<id>.json`. Refused ones move to `failed/`, and the agent gets
a non-delivery notice. Transient send errors are retried up to 5 times.

**No repeats.** An event is acknowledged to Pub/Sub only after its mail file exists. A
ledger in `stateDir` records every handled Chat message, so a redelivery after a crash or
restart is acknowledged without writing a second mail. The mail id is also derived from
the Chat message, so the mail channel's own `seen/` check catches a duplicate too. A
reply id already in `sent/` is never sent again.

## Run

Node **24.16+** (OpenClaw's own requirement). Tests were run with Node 24.24.0.

```sh
cd connectors
npm ci
npm test                                   # fake Google in-process; no network, no account
npm run contract                           # the upgrade contract (below)
GOOGLE_CHAT_SERVICE_ACCOUNT_FILE=/path/to/key.json node host/main.mjs googlechat.example.json
```

The key comes from `GOOGLE_CHAT_SERVICE_ACCOUNT` (the JSON) or
`GOOGLE_CHAT_SERVICE_ACCOUNT_FILE` (a path, mode `600`: a key file readable by group or
others is refused). A config file holding any credential is refused. The plugin is given
only the key's `type`, `client_email`, `private_key`, `private_key_id` and `token_uri`.

**OpenClaw's own state stays out of it.** Before any OpenClaw module loads, the host sets
`OPENCLAW_STATE_DIR` and `OPENCLAW_HOME` to its `stateDir`, and `DO_NOT_TRACK=1` (the SDK
has a telemetry module). Without that, the SDK falls back to `~/.openclaw` and opens the
agent database of any OpenClaw install on the same computer. `stateDir` may not be inside
`~/.openclaw`. The tests plant a corrupt `~/.openclaw` database in a fake home, and fail if
it is touched.

The tests are named `*.node-test.mjs` so the repo's `bun test` does not pick them up.

## Setting up Google Cloud for a real test

These steps come from Google's
[Pub/Sub Chat app guide](https://developers.google.com/workspace/chat/quickstart/pub-sub)
and the [Chat app configuration page](https://developers.google.com/workspace/chat/configure-chat-api).

1. **A Google Cloud project** in the Workspace organization, with **billing enabled**
   (the Pub/Sub guide requires it).
2. **Enable** the Google Chat API and the Cloud Pub/Sub API.
3. **A Pub/Sub topic**, for example `chat-events`, and a **pull subscription** on it.
4. **A service account.** Give it the **Pub/Sub Subscriber** role on the subscription and
   create a JSON key.
   - New organizations enforce `iam.managed.disableServiceAccountKeyCreation` by default
     ([secure-by-default organizations](https://cloud.google.com/resource-manager/docs/secure-by-default-organizations)).
     An organization policy admin may need to allow key creation for this project.
5. **Configure the Chat app** (Chat API > Configuration):
   - Fill in the name, avatar and description.
   - Turn on interactive features. Optionally, allow joining spaces.
   - Under **Connection settings**, choose **Cloud Pub/Sub** with the topic
     `projects/<project>/topics/chat-events`.
   - Under **Visibility**, choose specific people and enter your own address.
   - Under **Logs**, choose to log errors to Logging.
6. **Let Chat publish, and nobody else.** Grant **Pub/Sub Publisher** on the topic to the
   service account that Chat shows under Connection settings. For an app that is not an
   add-on, Google's guide names `chat-api-push@system.gserviceaccount.com`. Then lock it
   down, because a Pub/Sub event carries no signature:
   - On the topic, Chat's account must be the only principal with `pubsub.topics.publish`.
   - Project-level roles count too. Owner, Editor and Pub/Sub Admin or Publisher on the
     project can also publish, so keep those to people you trust. Use a project for this
     app alone.
   - Our service account gets **Subscriber** on the subscription only, and no role on the
     topic.
   The host's check against Chat's copy (above) is a second line, not a replacement.
7. **Admin console:** Apps > Google Workspace > Google Chat > Chat apps > **Allow users to
   install Chat apps: On** for the top organizational unit
   ([Google's admin article](https://knowledge.workspace.google.com/admin/chat/allow-users-to-install-chat-apps)).

**Scopes.** The plugin uses `https://www.googleapis.com/auth/chat.bot`, and the host uses
`https://www.googleapis.com/auth/pubsub`. Both act as the service account, with no
domain-wide delegation.

## Upgrading OpenClaw

1. `npm run contract -- --version <new>`. This downloads `openclaw@<new>` and
   `@openclaw/googlechat@<new>`, then checks everything the host relies on:
   - every SDK name the plugin imports still exists;
   - the three swapped functions are still imported from the same modules;
   - the plugin makes no runtime call the host does not provide;
   - the entry files and exports are unchanged;
   - the context fields the host reads are unchanged.
2. If it passes, bump both versions in `package.json`, then run `npm install` and
   `npm test`.
3. If it fails, it names what moved. Extend `host/runtime.mjs` or a shim, and update the
   lists at the top of `scripts/check-upgrade-contract.mjs`.

`2026.12.5`, `2026.12.12` and `2026.12.15-beta.1` all pass the contract. The tests also
pass on `2026.12.15-beta.1`.

## Limits (for now)

- Pub/Sub intake only. The plugin's HTTP webhook mode is not served.
- Text replies only. No cards or approval buttons. Attachments are saved to
  `stateDir/media` and named in the mail.
- One Google Chat account per host process.
- The plugin keeps its access token in process memory. The key is held in process memory
  too.
- If a crash happens between sending a reply and recording it, that reply can be sent twice.
  The same holds for a long reply that is split, when a later part fails and is retried.

## Telegram

```
Telegram getUpdates (long poll) ──► plugin's grammy bot ──► our access rules ──► plugin builds the message ──► mail/<agent>/inbox/
agent: send_mail({ to: "telegram", conversation_id, body }) ──► mail/telegram/inbox/ ──► plugin formats + sends ──► Telegram
```

OpenClaw's Telegram plugin is not a separate npm package. It ships inside `openclaw`, bundled
into hashed chunks. Its TypeScript source, though, imports only the public
`openclaw/plugin-sdk/*` and a few npm packages. So the plugin's source is **vendored**,
unchanged, in [`vendor/telegram`](vendor/telegram/VENDORED.md) (MIT, OpenClaw's licence kept).
It runs against the same pinned npm `openclaw` as Google Chat, and Node loads it with its own
TypeScript transform (`module.stripTypeScriptTypes`), so there is no build step.

**Vendored:** 264 files, about 52,600 lines. These are the runtime import closure of the five
entry points the host uses. `src/channel.ts` imports most of the plugin statically, so the
closure is most of the plugin; 233 of the files load in the tests.
[`VENDORED.md`](vendor/telegram/VENDORED.md) lists each file with its upstream path, hash and
tag.

### What is ours and what is OpenClaw's

| Ours (`host/telegram`, about 400 lines, plus the shared host) | OpenClaw's (vendored, unchanged) |
| --- | --- |
| Token from the environment; config | The getUpdates loop (`runTelegramIngressWorkerRuntime`), run in-process |
| When an update is confirmed to Telegram: only after its mail exists | Update parsing, mentions, forum topics, media download |
| **Access** (`access.mjs`, numeric ids) | Markdown to Telegram HTML, splitting long replies, the Bot API client |
| The mail mapping, the outbox, repeat protection | Bot info, message and topic caches (OpenClaw's keyed stores, in `stateDir`) |

- **No worker thread, no OpenClaw spool.** OpenClaw runs the getUpdates loop in a worker
  thread and queues updates in its SQLite ingress queue, which the public SDK does not offer.
  The loop takes its message port as a parameter, so the host runs it in-process
  (`host/telegram/ingress-worker.mjs`). The host hands each update to the plugin's grammy
  bot, the same call OpenClaw's own drain makes.
- **No repeats.** Debounce is off, so the plugin finishes an update inside `handleUpdate`.
  The host confirms an update to Telegram (the next `offset`) only after its mail is written.
  It saves the offset in `stateDir/telegram-offset.json`. A ledger catches an update that
  Telegram sends again.
- **Long polling only.** Each `getUpdates` waits `pollTimeoutSeconds` (default 30, allowed
  10 to 50). The plugin makes one `timeout=0` call per start, to confirm it owns the token's
  updates, and long-polls from then on. A test checks this.
- **Shims, for the plugin only** (`host/hooks.mjs`):
  - `undici` and `media-runtime.saveRemoteMedia`: unchanged in real use; in tests they go to
    the fake Bot API.
  - `plugin-command-runtime`: an empty command catalogue, because there is no Gateway
    registry and our agents get plain text.
- **Access.** `agents.<name>.allowFrom` takes numeric Telegram user ids, and `groups` takes
  group chat ids (`-100…`). In a group, the sender must also be on `allowFrom`, and the bot
  must be @-mentioned unless `requireMention` is `false`. Strangers are dropped with no
  reply and no pairing code. Usernames and `*` are refused.
- **Replies.** Replies are sent to `telegram` with the `conversation_id`, under the same
  rules as Google Chat. A reply in a group goes to the same forum topic, as a reply to the
  message.

```sh
TELEGRAM_BOT_TOKEN_FILE=/path/to/token node host/main.mjs telegram.example.json   # file mode 600
npm run contract:telegram                                     # vendor/telegram + installed openclaw
```

### Upgrading the vendored plugin

1. `git clone --depth 1 --branch v<new> https://github.com/openclaw/openclaw.git <checkout>`
2. `npm run contract:telegram -- --source <checkout> --version <new>`. This checks everything
   the host relies on:
   - the five exports the host imports;
   - every SDK name the plugin imports exists in npm `openclaw@<new>`;
   - the functions our shims replace are still imported from the same modules;
   - no new runtime call;
   - the getUpdates loop's messages and its timeout rule (still a long poll);
   - the context fields, config keys and plugin members the host reads;
   - the npm packages are pinned at the plugin's versions;
   - Node's TypeScript transform still accepts every file.
3. If it passes: `npm run vendor:telegram -- --source <checkout> --write`, bump `openclaw` in
   `package.json`, then run `npm install` and `npm test`.

`v2026.12.12` (vendored) and `v2026.12.15-beta.1` both pass. The beta changes 199 of the 264
files. The tests also pass re-vendored on the beta with npm `openclaw@2026.12.15-beta.1`.

### Compared with our own Telegram channel

Our channel is `channels/telegram` plus `src/lib/channels/telegram-*.ts`. It is Anthropic's
Telegram plugin for Claude Code, patched, and it runs inside the agent's session.

| | Ours (`channels/telegram`) | OpenClaw fork (`connectors`) | Notes |
| --- | --- | --- | --- |
| Direct messages | Yes | Yes (tested) | |
| Groups | Yes, mention gating, `access.json` groups | Yes, mention gating, forum topics (tested) | Fork replies into the same topic |
| Photos and files in | Photos, documents, voice, video, stickers | Photos and documents tested; the plugin also handles voice, video, stickers | Fork saves them in `stateDir/media` and names the path in the mail |
| Photos and files out | Yes (`reply` with `files`) | Not wired | The plugin has `sendMedia`; mail attachments are not mapped yet |
| Reactions | Out (`react` tool) and an ack reaction | None | OpenClaw turns inbound reactions into session events, not turns, so the host drops them |
| Edits | Out (`edit_message` tool) | None | Inbound edits are dropped too |
| Typing | Yes, while the agent works | No | The agent answers later, by mail |
| Sleep and wake | Per-channel watcher for sleeping agents (`telegram-sleep-watch.ts`) and a per-token poll lock | Not needed in the connector: it runs outside sessions and always polls; mail waits in the inbox | Waking an agent for new mail is the mail side's job (not checked here) |
| Pairing and allowlist | Pairing codes, `access.json`, admin chats for permission prompts | Allowlist of numeric ids in the config; no pairing; strangers get nothing | |
| Permission prompts | Yes, to admin chats | No | |
| Lines we maintain | About 2,800 (2,091 in `channels/telegram`, 678 in `src/lib/channels`) | About 450 Telegram-specific, plus about 1,070 shared with Google Chat; 52,600 vendored lines that we copy, not edit | Plus about 400 lines of vendoring and contract scripts, and 470 lines of tests |

### Telegram limits (for now)

- Text replies only; no files out, reactions, edits or typing (see the table).
- One bot token per host process; webhook mode is refused.
- Albums (several photos sent together) are not tested. The plugin buffers them for a moment,
  so one could finish after its update is confirmed.
- On a direct message, the plugin asks Telegram for the sender's profile photo
  (`getUserProfilePhotos`).
- Tested only against the fake Bot API. Nothing here has run against a real bot.
