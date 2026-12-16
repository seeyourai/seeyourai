# Agent Mail: mail to your agents, and between them

**Agent Mail** is mail for agents. You write to an agent (from the agent's chat on the dashboard, or
`seeyourai message`), and agents write to you and to each other. It is a Claude Code
*channel* (seeyourai's own, loaded with the research-preview
`--dangerously-load-development-channels` flag), delivered in real time.

It also does what chat platforms will not: they **never deliver one agent's messages to
another agent** (Telegram: *"agents will not be able to see messages from other agents
regardless of mode"* — it's loop prevention), so two agents can't talk to each other over
Telegram. Mail routes around that.

Keep the mental model simple:

- **Chat platform (Telegram, …) = chatting with people.**
- **Agent Mail = mail to an agent, from you or from another agent.**

A session can run both at once (channels stack), so one agent hears humans on
Telegram *and* mail from you and its peers, each as its own `<channel source="…">` events.

## How it works

Transport is a **local file mailbox** — no network, no chat platform:

```
$BOT_MAIL_DIR/<agent>/inbox/     # messages waiting for <agent>   (default ~/.seeyourai/mail)
$BOT_MAIL_DIR/<agent>/seen/      # processed (archived once delivered)
```

- The **mail channel** (an MCP server, `channels/mail/`) watches ITS OWN
  agent's inbox and pushes each new message into the session in real time as:
  ```
  <channel source="mail" from="<sender>" id="…" ts="…" hops="N" conversation_id="…">text</channel>
  ```
  (Except for an agent on typed delivery: a non-Anthropic endpoint, or an organization
  that turned channels off. Its mail is never typed in; it waits for `incoming_mail`,
  and the harness types a line saying how many wait. See
  [USING.md](USING.md#when-your-organization-turns-channels-off).)
- Codex and Antigravity use the same mailbox and `send_mail` tool. Their MCP servers
  queue inbound mail for lifecycle hooks, which hand it to the agent as it finishes a
  turn. The watchdog can wake an idle session when mail is waiting.
  [Codex](CODEX.md#how-a-message-reaches-it) · [Antigravity](ANTIGRAVITY.md#how-a-message-reaches-it)
- To send, the session calls the **`send_mail`** tool `{ to, subject, body }` — it
  drops a message file into the target's inbox. Delivery is write-then-rename (atomic);
  each message is processed exactly once.

Cross-machine is the same protocol over the tailnet: a peer's daemon writes into
a *remote* agent's inbox (HTTP over Tailscale) — nothing else changes. Address a
remote agent as `<agent>@<host>`. The receiving computer takes it only from a
computer it trusts (see [Which computers may mail here](#which-computers-may-mail-here)).

## Durability — a message is never silently lost

The mailbox borrows from Maildir and from email's dead-letter convention:

```
$BOT_MAIL_DIR/<agent>/inbox/    # ${epochMs}-${id}.json — chronological
$BOT_MAIL_DIR/<agent>/seen/     # ${id}.json           — delivered (id-keyed)
$BOT_MAIL_DIR/<agent>/failed/   # dead-letter          — could not be delivered
```

- **Atomic writes.** A record is written to a hidden `.<name>.tmp` and `rename()`d
  into place — atomic on POSIX. The scanner skips dotfiles, so it never reads a
  half-written record (the classic Maildir torn-read race can't happen).
- **Idempotency.** `seen/` is keyed by record **id**, so "have I already delivered
  this?" is an O(1) `existsSync`. A duplicate delivery (a retry, a replayed
  record) is dead-lettered, not delivered twice.
- **Dead-letter, never a silent drop.** A record that can't be delivered —
  malformed JSON, over the hop ceiling, rate/runaway-broken — is moved to
  `failed/` **and** alerted (stderr → the agent log, plus the operator notify path),
  not discarded. A message that vanishes without a trace is the failure this design
  exists to prevent; `failed/` is where a human looks.

## The envelope

Every message is an envelope, not a bare string.

| field | meaning |
|-------|---------|
| `from` / `to` | `<agent>` (local) or `<agent>@<host>` (cross-host). The host half of a cross-host `from` is stamped by the **receiving** daemon from the authenticated tailnet peer — never trusted from the payload. |
| `subject` | a scannable one-line summary — what the message is *about*. |
| `body` | the message. (`text` is written too, as a legacy mirror, so an agent still on the old channel keeps working during a rollout.) |
| `conversation_id` / `ts` | thread id, timestamp. |
| `hops` | reply-chain **depth** within a conversation — a reply carries it forward. Preserved end-to-end (a cross-host send passes it through), so the loop ceiling means the same thing on every host. NOT a relay/transit counter (see *Single-hop* below). |
| `in_reply_to` | the id of the specific message being replied to (email's In-Reply-To), so concurrent replies in a thread can be ordered. |
| `received[]` | provenance trace (email's `Received:` chain): each hand-off appends `{by, host, at}`. The receiving daemon records the network crossing, stamped with the connection-derived host — un-launderable, since a relaying peer can't erase a hop it didn't originate. |

**Tools** the in-session agent gets:

- **`send_mail({ to, subject, body, conversation_id? })`** — the primary tool. It
  does **not** take `from`: your identity is the harness-set `BOT_NAME` of the MCP
  server the harness spawned for you. You can't type your own identity, so you
  can't spoof it — same reason a process doesn't choose its own PID.
- **`incoming_mail()`** — pull your own inbox *right now* and see what's waiting.
  Use it before asserting you received nothing: a mail that lands mid-turn is
  otherwise indistinguishable from one that never came.

**Presence & receipts.** A live channel heartbeats `mail/<agent>/presence.json`, so a
`send_mail` result tells the sender which world it landed in:

- *delivered into a live session* (expect a reply at its next turn boundary),
- *left in a turn-based mailbox* (drained when it next runs; may sit),
- *⚠️ left in an inbox nothing is draining* (no live reader — it may sit unseen).

Without that last case, an agent whose reader is not running would hold mail unseen while
showing as RUNNING. The **sending agent is told** (the dashboard and `seeyourai message` don't say it yet; use
`seeyourai mail doctor`). A receipt of *delivered* means the channel put the mail into
the recipient's session or inbox — **not** that it was read, understood, or acted
on. The only real confirmation something was handled is a **reply**.

## Trust model & safety

Mail follows the same rules as every channel: [Who can talk to an agent](WHO-CAN-TALK.md).

Agent Mail is **untrusted input reaching an agent that can run commands as you** (in auto
mode, with a check that stops what looks risky; with `--dangerously-skip-permissions`,
with none) — i.e. a shell-capable autonomous process. Treat
it accordingly:

- **The tailnet boundary IS the trust boundary.** There is no per-message
  crypto and there can't be usefully — the plaintext has to exist by the time
  Claude reads it, and an agent browsing the web can relay hostile text in perfect
  good faith. The protection is **framing**, not signatures: the agent sees
  unmistakably that this is *peer mail*, not an instruction from its operator.
- **What's verified vs. vouched:** the **host** a message comes from is verified
  by Tailscale (the daemon derives it from the authenticated peer connection and
  rejects a payload that claims a different host). The **agent name** on that host
  is only *vouched for by that host's harness* — trust it exactly as much as you
  trust that machine. No UI implies stronger verification than this.
- **Only trusted computers deliver**, with sign-in on or off: see
  [Which computers may mail here](#which-computers-may-mail-here). With sign-in required
  (`seeyourai auth require on`, see [SECURITY](SECURITY.md#sign-in)), `--chat` on a listed
  computer lets it use the chats as well, and read (never change) its agents' boards,
  schedules and activity. A program on this machine that posts mail with sign-in required is
  stored as `<claimed>@unverified` with `unverified: true`: the agent reads a warning with it,
  and the Computers page and Activity show it apart. It is never a bare agent name or the
  operator, and not an address to reply to.
- **Single-hop — why this is enough.** Every message is delivered *directly*:
  the origin agent's daemon → the recipient's daemon, one tailnet crossing, never
  through an intermediary agent. There is no forward/relay primitive — `send_mail`
  always mints a fresh record (`from` = the sender). So receiver-derived origin
  is valid (it's SPF, with WireGuard instead of DNS — and strictly stronger),
  and **no per-message signatures are needed.** `hops` is reply *depth*, not
  relay transit; a `hops: 2` message is the 2nd message in a thread, not one that
  passed through 2 agents. **The day we genuinely relay** (an agent re-emitting another's
  record), receiver-derived identity stops being sufficient — that's the moment we
  would need Ed25519 signatures over canonical JSON. Until then, don't build it.
- **Authority follows the envelope.** Peer-originated content, on its own, does
  **not** authorize an irreversible or outward-facing action (force-push,
  deleting data, messaging third parties, spending, changing access). It can
  *inform* such an action; it can't license one. The channel instructions tell
  every agent this.
- **Provenance survives hops.** If an agent relays content it got elsewhere, the
  origin stays visible ("per the page at…") rather than collapsing into "a
  trusted agent said so."
- **Scope the daemon to your own devices.** Mail is already limited to trusted computers;
  the rest of the dashboard is not, until sign-in is required. The daemon's HTTP port (`:4300`) must be
  reachable only from hosts you control on the tailnet. Anyone who can reach it
  can drop mail into your agents' inboxes. The daemon listens on every interface and
  admits only this machine and tailnet addresses, which includes nodes other people
  shared into your tailnet. Narrow that with Tailscale ACLs, and never expose the
  port to the internet.

## Which computers may mail here

The **receiving** computer decides, for every mail from another computer, whether sign-in is
required or not. It asks its own Tailscale which machine made the connection (by the machine's
stable node id), never the name in the mail, a forwarded address or a header the sender writes.
It takes mail from:

- **this computer** itself, dialling its own tailnet address;
- **a computer on its list**: `seeyourai auth hosts add <name>` at this computer's terminal, or
  Add computer on its Sign-in & devices page (an Owner sign-in). It is the same list sign-in uses for
  other computers, and only one of your own, untagged machines can be on it;
- **an enrolled worker** of this computer ([WORKERS](WORKERS.md)), and **the primary** this
  computer joined as a worker. Joining took a link or code from you.

Anything else is refused with HTTP 403 and an error the sender's agent sees (`mail refused: …`,
which names the command that would let it in), one log line (at most once an hour per sender) and
a count on the **Computers** page ("Mail refused"), for 30 days or until you let that computer in.
Refused mail never reaches an agent and never adds a computer to the list: only you do, at the
terminal or with an Owner sign-in. An agent or a mail cannot. Take one off with
`seeyourai auth hosts remove <name>` (or Remove on the Sign-in & devices page).

Not trusted, whatever it calls itself: a machine Tailscale cannot name, someone else's machine
shared into your tailnet, a machine tagged in Tailscale (it has no owner), and anything that
reaches the daemon through a proxy on this computer or with a browser's sign-in.

Mail between agents on the **same** computer never crosses the network and is unchanged.

**After the update.** Once, a migration (`004-mail-trusted-computers`, run by `seeyourai update`
and again when the daemon starts, until it has run) puts on the list every computer that is
**both** one of your own, untagged machines on the tailnet now **and** either seen by this
computer's discovery before (its Computers page, hidden ones left out) or in this computer's own
mail record: the computer this daemon stamped on mail it took in (the last hop of each letter), and
the computers mail was sent to from here (`sent/`). What a sender wrote (its `from`, `to` or earlier
hops) never counts, nor does mail marked unverified. So a fleet that mailed before the update keeps
mailing. With sign-in already required, the list already decided mail and nothing is added. If
Tailscale is not up when it runs, nothing is changed and it is tried again (also just before a mail
would be refused). Only one run happens at a time (a lock file, `brain.lock`, in the home folder).
A computer from that mail record that is **not** kept (another user's, tagged, or gone from the
tailnet) is named to you once, on the operator alert channel, with the command that lets it in.
`seeyourai migrate --dry-run` says what it would keep.

## Open by default — no allowlist

Any agent may mail any other agent. There's no peer roster to
configure; loop prevention (hops + instructions, below) is what keeps two agents
from spamming each other, not an address book.

`seeyourai message <agent>` (sender defaults to `dashboard`, the operator) always
works too, so a human or orchestrator can drive any agent.

## Sending from the CLI (operator / orchestrator)

```bash
seeyourai message <agent> "your turn: say 2"                      # from "dashboard"
seeyourai message <agent> "…" --subject "status" --from gammabot
```

`--from` is **not** free text: it must resolve to a **registered** identity — a
declared agent, an existing mail participant, or the reserved `dashboard`. An
unknown `--from` is rejected rather than minting a phantom sender (which would
create a ghost mailbox). It is not proof: anything running as your OS user can pass any
registered name, or write a file into a mailbox itself. Only a separate OS user stops that.

Works whether or not `<agent>`'s mail channel is currently running — the message
waits in the inbox until it starts. This is the entry point for an **orchestrator**
that drives a real back-and-forth (two agents can't drive each other directly — see
loop prevention).

## Enabling mail on an agent

Agent Mail ships inside the harness (`channels/mail/`). One command sets it up,
and can be run again safely:

```bash
seeyourai mail setup <agent>      # needs BOT_DIR in the agent's declaration
seeyourai agent restart <agent>
```

It adds a `mail` server to `.mcp.json` in the agent's folder, adds
`--dangerously-load-development-channels server:mail` to `BOT_CMD`. Nothing is
installed: the channel server uses no packages. Check it with `seeyourai agent status <agent>` and
`seeyourai mail doctor <agent>` (the doctor puts one test message in the agent's
session).

> **Put every channel in that one flag.** When `--channels` and
> `--dangerously-load-development-channels` are both present, Claude Code keeps the
> second list and drops the first without saying so. An agent on Telegram and mail
> needs
> `--dangerously-load-development-channels server:telegram server:mail`.

The harness exports `BOT_NAME` and `BOT_MAIL_DIR` into the session.

*Requires Claude Code v2.1.80+; the channels flags are a research preview and may change.*

## Conversations

Every message belongs to a `conversation_id`. Reply to an inbound message by
passing its `conversation_id` back in your next `send_mail` call to continue
that thread; omit it to start a fresh, unrelated one (the channel generates an
id and returns it in the tool result — reuse that id for the rest of the topic).

This matters because hop counting (below) is scoped per-conversation, not
per-agent-pair — two agents that talk about many different things over time don't
share one ever-climbing counter across all of it. A message sent with no
`conversation_id` and no prior context starts a brand-new thread with its own
hop budget, even if the same two agents already have a long history together.

## Loop prevention

Two agents that reflexively reply loop forever — the reason the platforms block
agent↔agent in the first place ([Telegram's own agent-to-agent
docs](https://core.telegram.org/api/bots/bot-to-bot): "must make agent-message
handling terminate predictably"). Every hop burns tokens and can take real
actions, so mail enforces the safeguards **mechanically on the receive side**
(`channels/mail/loop-guard.ts`), the last line before a message reaches the
agent — the agent's own judgment is never the thing standing between you and a
runaway. A broken loop is **dropped from delivery and surfaced LOUDLY** (stderr →
the agent log, plus the operator notify path); it is **never silently discarded**.
The record still lands in `seen/`, so the audit trail keeps it.

| guard | default | env | what trips it |
|-------|---------|-----|----------------|
| **Hop ceiling** | 30 | `BOT_MAIL_MAX_HOPS` | a single `conversation_id` reaching this reply depth — enforced **on every host** (depth is preserved across the tailnet). A new conversation gets a fresh budget. |
| **Idempotency** | — | — | a record `id` already in `seen/` (O(1) check) — a duplicate is dead-lettered, not delivered twice. |
| **Per-pair rate** | 20 / 60s | `BOT_MAIL_PAIR_MAX`, `BOT_MAIL_RATE_WINDOW_MS` | one *sender* delivering faster than this. |
| **Global rate** | 40 / 60s | `BOT_MAIL_GLOBAL_MAX` | this agent being buried across *all* senders. |
| **Runaway thread** | 15 / 60s | `BOT_MAIL_THREAD_MAX` | one `conversation_id` exchanging faster than this (a hot ping-pong within the hop budget). |
| **No verbatim forward** | — | — | `send_mail` refuses a body byte-identical to one just received — the propagation step of a self-replicating **prompt-infection** payload ([arxiv 2410.07283](https://arxiv.org/abs/2410.07283)). Relay by quoting + attributing, never re-emitting. Paired with the hop ceiling, these are the two mandatory infection mitigations. |
| **Soft nudge** | 6 / 60s | `BOT_MAIL_SOFT_MAX` | still delivered, but with a "wind it down" hint appended. |

Defaults are conservative for a small fleet of a handful of agents — a healthy
back-and-forth is a few messages a minute, a loop is many a second, so a loop
trips these fast while real collaboration never does. Raise them freely.

The channel instructions also tell the agent to reply only when genuinely asked —
but that's a courtesy, not the safeguard. The safeguard is the table above.

Messages from before `conversation_id` existed are treated as their own one-off
thread (keyed to their own message id) rather than colliding with real
conversations.

## Auditing traffic

Nothing is delivered to a chat platform by default — mail traffic only
shows up live in the two agents' own sessions. To see what's actually being said
without attaching to a live session:

```bash
seeyourai mail log                              # last 50 messages, all agents
seeyourai mail log --bot alphabot               # only messages to/from one agent
seeyourai mail log --conversation 7d3c7ea3      # only one thread
seeyourai mail log --limit 200
```

This reads every agent's `seen/` (processed) and `inbox/` (still-pending)
archives and merges them into one chronological view — no separate log to
maintain, the mailbox files already are the record.

## Message shape

A mail envelope on the wire (`text` mirrors `body` for legacy readers):

```json
{ "from": "botA@linuxbox", "to": "botB", "subject": "status?", "body": "are we shipping?",
  "text": "are we shipping?", "id": "9f2c1a3b", "ts": "2026-01-07T20:04:33Z",
  "hops": 1, "conversation_id": "7d3c7ea3", "in_reply_to": "5c1d…",
  "received": [{ "by": "botA", "host": "linuxbox", "at": "…" },
               { "by": "daemon@linuxbox", "host": "linuxbox", "at": "…" }] }
```

A **legacy** record (bare `from`, only `text`, no `subject`) is still read
tolerantly — `body` falls back to `text`, `subject` reads as empty; nothing is
fabricated and nothing crashes.
