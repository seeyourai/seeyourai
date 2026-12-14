# People and agent-scoped access

Status: design (SYA-749). Nothing here is built yet. The first build slice is the subject of this
document; later slices are listed at the end.

A **person** is someone the owner lets in to talk with some agents. A device is approved **for a
person**. Signed in on that device, the person sees a plain messenger with the chats of that
person's agents and nothing else. The server refuses everything else, whatever the page asks for.

Examples in this document are invented: the person **Alex** (`per_…`), the agents **helperbot** and
**gardenbot**, the phone **demo-phone**, the computer **demo-host**.

## Contents

1. [Words](#1-words)
2. [Data](#2-data)
3. [Approving and changing: CLI and Access page](#3-approving-and-changing)
4. [Server enforcement, route by route](#4-server-enforcement)
5. [What the agent is told](#5-what-the-agent-is-told)
6. [The messenger UI](#6-the-messenger-ui)
7. [Abuse cases](#7-abuse-cases)
8. [Test plan](#8-test-plan)
9. [Build steps](#9-build-steps)
10. [Files the builder touches](#10-files-the-builder-touches)
11. [Later slices](#11-later-slices)

---

## 1. Words

| Word | Meaning |
| --- | --- |
| **Owner** | Today's admin: whoever signs in with the PIN, password, a passkey or the recovery code, or a device at the Owner level. Nothing about the owner changes. |
| **Person** | A record the owner makes: an id, a display name, a role, the agents the person may reach, and (later) linked identities. |
| **Role** | `owner` or `member`. A member talks with their agents and does nothing else: no admin, no Terminal, no settings. In this slice only `member` people have devices; the `owner` role exists so the owner can have a person record that names them in messages (step 8). |
| **Person session** | The sign-in a device approved for a person gets. Its level is always `member`. |
| **Member level** | A new session level, below Chat only, with its own allowlist (section 4). |
| **Person thread** | A chat thread that belongs to one person on one agent. Its id starts with the person's id. |

## 2. Data

### 2.1 Choice: a person, and a new `member` level derived from it

Two options were on the table:

- **A. A list on top of `chat`** (`scope: 'chat', agents: [...]`). Rejected. The Chat only level
  is allowed to read dozens of routes that list or describe the whole computer (`/api/bots`,
  `/api/fleet`, `/api/bot-states`, `/api/activity`, boards, mail, schedules, usage, avatars…).
  Each would need filtering by agent, and every route added later would leak until someone
  remembered to filter it. It also ties the agent list to one session, while a person has
  several devices.
- **B. A person record, and a `member` level that sessions bound to a person always have.**
  Chosen. The member level has its own allowlist, about fifteen routes, each of which names the
  agent in its path or query, so one function in the gate can check every one of them. Anything
  not on that list is refused, including every route added later. The agent list lives on the
  person, so all the person's devices follow one change at once.

The level is **derived, never stored**: a person session has no `scope` field. The gate reads
the person on every request, so a change to the person's agents (or removing the person) takes
effect on the next request and on the next socket sweep.

### 2.2 Where it is kept: `auth.json`

People are access control, read on every request, so they live in the sign-in file
(`~/.seeyourai/auth/auth.json`, mode 0600, written under the machine lock by `updateAuth`),
beside `sessions` and `devices`. New fields on `AuthState` (`src/lib/access/auth-store.ts`):

```ts
/** A person the owner lets in (lib/access/people.ts). */
export type PersonRecord = {
  /** "per_" and 26 base32 characters, 128 random bits, made by newPersonId(). Never from anything a device sends. */
  id: string
  /** Display name, cleaned like a device name (cleanDeviceName rules, at most 40). */
  name: string
  role: 'owner' | 'member'
  /** 'talk' (default when missing) or 'full'. What the AGENT does with their asks; never what their device can open. */
  trust?: 'talk' | 'full'
  /** The agents this person may reach, on this computer. Bound to the agent's permanent id. */
  agents: { id: string; name: string }[]
  /** Reserved for a later slice (linking chat-app ids). Not read by anything in this slice. */
  links?: { kind: string; id: string }[]
  createdAt: number
  updatedAt: number
}

export type PersonSessionRecord = {
  createdAt: number
  expiresAt: number
  label: string
  personId: string
  deviceId: string
  requestId: string
  method: 'approved device'
  ip?: string
  hostname?: string | null
  device?: string
  secure?: boolean
}

// On AuthState:
people?: Record<string, PersonRecord>
/** Sessions of devices approved for a person. Kept apart from `sessions` on purpose (2.3). */
personSessions?: Record<string, PersonSessionRecord>

// On DeviceRecord:
/** The person this device was approved for. Absent: the owner's device, as today. */
personId?: string
```

`looksLikeState` gains `people` and `personSessions` (each entry validated; a damaged entry makes
the file damaged, as today). Rules for `PersonRecord.agents`:

- **Bound to the agent's permanent id** (`BOT_ID` in `bots/<name>.env`, `src/lib/bot/bot-id.ts`),
  with the name kept beside it for routing and display. An agent's name never changes (a rename
  changes only its display name), but an agent can be removed and a new one made with the same
  name. Such a new agent has a new id, so the person does **not** reach it until the owner adds it.
- An agent with no `BOT_ID` cannot be added (migration `002-bot-ids` gives every agent one; the
  error says to run `seeyourai update` or `seeyourai doctor`).
- Only agents on this computer. `name@host` (an agent on another computer) is refused in this
  slice.
- At most 20 agents per person, and at most 50 people (bounds for the file, not a product rule).

### 2.3 Why person sessions are kept apart from `sessions`

An older daemon (after a rollback, or a second install that shares the folder) must never give a
member more than they have now. Looking at what an older daemon does with each way of storing it:

| Stored as | What an older daemon does | Result |
| --- | --- | --- |
| `sessions[key].scope = 'member'` | `looksLikeState` rejects an unknown scope, so the whole file counts as damaged | The owner is locked out too. Rejected. |
| `sessions[key]` with no scope | `sessionScope()` reads a device session with no scope as **Full** | A leak. Rejected. |
| `sessions[key].scope = 'chat'` plus `personId` | Chat only for every agent | A leak. Rejected. |
| **`personSessions[key]`** | Unknown top-level keys are kept and ignored, so the cookie matches no session | **The device is signed out.** Chosen. |

The same reasoning applies to the device request: a request approved for a person is stored
with the status `approved-member`, not `approved`. An older `device-requests.ts` drops a record
with an unknown status, so the device has to ask again. It never collects a default
(No Terminal) session.

### 2.4 What reads person sessions

Every function that walks `sessions` today also walks `personSessions`, through one helper,
`anySession(state, key)`, and one iterator, `allSessions(state)`, both in `auth-store.ts`:

- `sessionRecord()` (the gate's lookup), `checkSession()`, `revokeSession()` (sign out);
- `pruneSessions()` (expiry), logout-all (`withoutPinSessions()` and the `logout-all` route);
- `removeDevice()` (`devices.ts`), `listSessions()` and `sessionHandle()` (`device-requests.ts`),
  so the Access page lists person devices and can revoke them;
- `sessionsOf()` in `web-routes.ts` (is a push subscription still signed in?).

`sessionRecord()` returns a person session with `kind: 'person'` set in memory (never on disk),
so callers can tell the two apart.

## 3. Approving and changing

**Only the owner** makes, changes or removes a person, and approves a device for one. Every
route below is `minScope: 'owner'` in `ROUTE_SCOPE_RULES` and calls `requireOwner(ctx)`. Every
command goes through `ownerAtTerminal` (Touch ID or the PIN at the terminal), as
`seeyourai auth devices approve` does today.

**Sign-in must be required.** With sign-in off (or in watch mode) the gate lets anyone the
network trusts in with no session at all (`gate.ts`, `mode === 'off'`), so a phone on the home
network could leave the messenger just by clearing its cookies. So:

- Approving a device for a person is refused unless `signInMode(auth) === 'on'`
  (409, `reason: 'sign-in-off'`, "Turn on Require sign-in first: without it, any device on your
  network gets in without signing in, so a person's device would not be held to their agents.").
- If sign-in is turned off later, the Access page shows a warning on the People section:
  "Sign-in is off: devices approved for a person are not held to their agents." The member
  sessions keep their level; the warning is about devices that drop their cookie.

### 3.1 CLI

```
seeyourai people                                   list people, their role, agents and devices
seeyourai people add "Alex" --agents helperbot     make a member; prints its id (per_…); add --trust full for an adult the owner trusts as themselves
seeyourai people trust <person> talk|full          change how far the agents trust their asks (owner only; opens nothing more to their device)
seeyourai people agents <person> --add gardenbot --remove helperbot
seeyourai people rename <person> "Alex B"
seeyourai people remove <person>                   ends its devices, sessions and push subscriptions
seeyourai auth devices approve <code> --person <person>
```

`<person>` is the id or the exact display name (refused when two people share the name).
`--person` and `--scope` are mutually exclusive. The Touch ID sheet text (`touchIdActionFor` in
`src/cli/auth.ts`) names the person and the agents: "let in, for Alex (only helperbot), the
device with code K7Q2". The person's name comes before the device's own name, as the scope does
today, so the device's chosen name cannot pose as the person.

### 3.2 HTTP (the Access page)

```
GET  /api/people                         → { people: [{ id, name, role, agents: [{ id, name, displayName }], devices: [{ id, name, lastSeen }] }] }
POST /api/people                         { name, agents: [names], trust? }    → { person }
POST /api/people/<id>                    { name?, agents?: [names], trust? }  → { person }
POST /api/people/<id>/remove                                                  → { ok, endedSessions }
POST /api/devices/approve                { id, person }                       (instead of scope)
```

Agent names in requests are resolved to `{ id: BOT_ID, name }` on the server; an unknown name is
a 400. `POST /api/devices/approve` with both `scope` and `person` is a 400. Approving for a
person whose role is not `member`, or who has no agents, is a 400.

### 3.3 The Access page

- **Approval card** (`DeviceApprovals.tsx`, `ApproveView.tsx`, `device-approval-card.ts`): beside
  the level picker, a choice "**For a person**", with the list of people and "New person…" (a
  name and agent checkboxes, made in the same step). The approve button then reads
  "Let in for Alex (helperbot)".
- **People section** (new, in `AccessView.tsx`): each person with their agents as checkboxes,
  their devices (rename, sign out, remove), Rename, and Remove person. Remove asks to confirm and
  says how many devices it signs out.
- A request from a browser that **already holds a person session** (the person asking again)
  carries `heldPerson` (section 7, re-approval). The card then preselects that person and says:
  "This device is signed in as Alex. Approving it at a level gives it more than Alex has."

### 3.4 What approval mints

`decide(id, 'approved-member', …, { personId })` in `device-requests.ts` stores the person on the
request. On claim (`/api/devices/status`), `mintPersonSession()` (new, beside
`mintDeviceSession()`):

- adds the `DeviceRecord` with `personId` (a new random `deviceId`, as today);
- writes the session into `personSessions` (TTL as for approved devices; short sign-in as today);
- is refused (no session, the device sees `denied`) if the person was removed or is no longer a
  member between approval and claim, or if sign-in was turned off in between.

The person's level never changes through the level routes:

- `setScopeByHandle()` (`POST /api/devices/scope`) refuses a person session (400: "This device
  belongs to Alex. Remove it from Alex and approve it again to change what it can do.").
- `grantOwnerByHandle()` (`POST /api/devices/grant-owner`, `seeyourai auth owner grant`)
  refuses it the same way.
- To move a device from a person to the owner, or between people: sign it out, and approve its
  next request. There is no in-place move.

## 4. Server enforcement

### 4.1 Where the check sits

One place: the gate (`src/lib/access/gate.ts`), before any route code runs, for both listeners,
the sockets, and the sweep that re-asks open sockets.

1. `sessionRecord()` finds a person session. The gate reads the person (`people[personId]`).
   - No such person, or role not `member` → treated as **no session** (401 or the sign-in
     redirect, as for an expired cookie).
   - Otherwise `scope = 'member'` and `Admitted.person = { id, name, agents }`, where `agents` is
     the person's agents whose `BOT_ID` still matches (2.2). That list is read through a small
     cache (`memberAgentsNow()`, keyed by the person's `updatedAt` and the `bots/` folder's
     mtime, at most 5 s old).
2. For `scope === 'member'`, none of the existing relaxations apply: not `isSignInRoute` widening
   beyond the sign-in surface, not `staleLocal`/`atComputer` (`lowerOf`), not the sign-in-off
   `perimeter` fallback in the `mode === 'off'` branch (which hands a session at the computer the
   network's access with `scope: undefined`). The scope is **never** dropped to `undefined` for a person
   session. This matters because `isOwnerSession()` (`route-kit.ts`) treats a session with no
   scope as the owner.
3. `memberAllows(person, method, url)` (new, `src/lib/access/member-policy.ts`) decides. Refused
   → `memberDeniedResponse()` (403, `reason: 'member-denied'`, one fixed text). A page loaded in
   the address bar is redirected to `/` (the messenger), not to the sign-in page.
4. `scopeAllows('member', …)` in `scope-policy.ts` returns **false** for everything. Every
   other place that calls it (`web-routes.ts` line 268, `avatar-routes.ts`) therefore refuses a
   member, as a second line of defence.

`web-routes.ts` also runs the check itself when it is used with no gate (its existing
defence-in-depth branch): when `ctx.scope === 'member'` it calls `memberAllows`.

### 4.2 The member allowlist (complete)

Everything not in this table is refused. `A` is one of the person's agents. `T` is one of the
person's threads. `F` is one of the person's attachments (4.3).

| Method | Path | Checks | Route-level duty |
| --- | --- | --- | --- |
| (sign-in surface) | `/login`, `/auth/state`, `/auth/logout`, `/auth/pin`, `/auth/password`, `/auth/login/*`, `/api/devices/request`, `/api/devices/status`, `/manifest.webmanifest` | none (as today: `isSignInRoute`) | `/api/devices/request` notes `heldPerson` |
| GET, HEAD | static assets and SPA pages (not `/api/`, `/ws/`, `/auth/`, `/mcp`) | none | `static-routes.ts` marks the shell (6.1) |
| POST | `/api/devices/app-version` | none | own record only (as today) |
| POST | `/api/applog` | none | as today |
| GET | `/api/me` | none | new: who I am and my agents (4.5) |
| GET | `/api/notify/feed` | none | answers only the person's own messages (4.6); `kinds=permission` ignored |
| GET | `/api/access` | none | answers a trimmed shape for a member (4.5) |
| GET, POST | `/api/chat/A/threads` | A | list filtered to T; create makes a T (4.4) |
| GET | `/api/chat/A/threads/T` | A, T | as today (`?after`, `?before`, `?limit`) |
| GET | `/api/chat/A/threads/T/search` | A, T | as today |
| POST | `/api/chat/A/threads/T/{send,attach,react,edit,delete,answer}` | A, T | `source` refused; edit/delete own only (4.4) |
| GET | `/api/chat/A/attachments/F` | A, F | as today, incl. the HTML viewer query |
| GET (upgrade) | `/ws/chat/A/T` | A, T | re-asked by the socket sweep |
| GET | `/api/voice` | none | what is installed |
| POST | `/api/voice/transcribe?bot=A` | A (query, required) | roster hint limited to the person's agents |
| POST | `/api/voice/speak` | none | text in, audio out; no agent data |
| GET | `/api/speech` | none | setup status (read only) |
| GET | `/api/push/key` | none | as today |
| POST | `/api/push/subscribe`, `/api/push/unsubscribe` | none | the subscription is bound to the person (4.7) |
| GET, HEAD | `/api/bot/A/picture-image` | A | as today |

Deliberately **not** on the list in this slice: the `main` aliases (`GET /api/chat/A`,
`POST /api/chat/A/send`; the messenger names its thread), the canvas (`/api/bot/A/canvas*`: one
canvas per agent, shared with the owner; a later slice), Live talk's own routes, the voice speed
log (`/api/voice/speed`), `/api/notify/settings`, every list of agents (`/api/bots`, `/api/fleet`, `/api/bot-states`,
`/api/identity`, `/api/activity`…), and every `/api/bot/A/*` route except `picture-image`
(state, about, skills, schedules, board, history, context…).

The table is **data** in `member-policy.ts`:

```ts
export type MemberRule = {
  methods: readonly string[]
  /** Named groups: `agent`, `thread`, `file`. Each one present is checked. */
  match: RegExp
  /** A query parameter that must name one of the person's agents (`bot` for transcribe). */
  agentQuery?: string
  label: string
}
export const MEMBER_RULES: readonly MemberRule[]
export function memberAllows(p: MemberCtx, method: string, url: URL): boolean
```

### 4.3 How each name in a request is checked

All checks are on the **same `URL` object** the routes read, so the gate and the route see the
same path. Each is exact, and refuses anything that the route's own clean-up would change.

- **Agent (path segment or `?bot=`).** `decodeURIComponent` (a decode error is a refusal), then an
  exact match against the person's current agent names. `@` (an agent on another computer) is
  always refused. No disk is touched for a name that is not on the list, and the refusal is the
  same whether or not the agent exists (no oracle).
- **Thread `T`.** Decode, then require `sanitizeId(decoded) === decoded` (`chat.ts`; this refuses
  anything with characters `sanitizeId` would drop, and the empty id, which `sanitizeId` would
  turn into `main`), then require `decoded === personId` or `decoded.startsWith(personId + '-')`.
  Person ids have a fixed length, so one person's prefix is never another's.
- **Attachment `F`.** Decode, then require that the cleaned id (the clean-up in
  `attachmentPath()`, factored out as `cleanAttachmentId()`) equals the decoded id, and that it
  starts with `personId + '-'`. This works because every attachment id starts with its thread
  id: uploads are named `<thread>-<hex><ext>` (`saveAttachment()`), and files an agent sends back
  `<thread>-out-<hex><ext>` (`copyOutboundFiles()` in `channels/web/outbound.ts`). A test pins
  both name shapes.
- **Query and body.** The only body field that can move a message elsewhere is `source` on send
  (`sourceThreadId()` picks the thread from it). A member's send with `source` is a 400. Thread
  ids in bodies (`canvas/action`) are not reachable (canvas is off the list).
- **Uploads.** `attach` is as today (25 MB cap). The file lands in the agent's attachments folder
  under the person's thread prefix.

### 4.4 Chat route duties (`chat-routes.ts`)

When `ctx.person` is set:

- `GET threads`: only the person's threads (prefix filter on `listThreads()`).
- `POST threads`: with no `id`, the server makes `<personId>-<8 hex>`; with an `id`, it must pass
  the thread check (400 otherwise). The person's first thread on an agent is `<personId>` itself,
  made on first use by the messenger.
- `send`, `attach`, `react`, `answer`: as today. The sender carries the person (section 5).
- `edit`, `delete`: also refused (403) unless the target message's `person_id` is the caller's.
  Today `editMessage()` only checks `direction === 'in'`. The owner can post into a person's
  thread from the admin app, and a member must not be able to edit those posts.
- Instance threads (`INSTANCE_ID_RE`) never match a person prefix, so typing into an instance is
  already refused.

### 4.5 `/api/me` and the trimmed `/api/access`

New `src/commands/member-routes.ts`:

```
GET /api/me → {
  person: { id, name, role },
  agents: [{ name, displayName, picture: boolean, running: boolean, thread: "<personId>" }],
  voice: { transcribe: boolean, speak: boolean },
  push: { publicKey }
}
```

This is the one list of agents a member ever gets. It answers an owner too (`person: null`,
`agents: []`), so the page can call it unconditionally.

`GET /api/access` for a member answers only
`{ scope: 'member', session: true, owner: false, person: { id, name } }`: none of the profile,
sign-in methods, widening settings or Terminal state.

### 4.6 Feeds and streams

- **The chat socket** `/ws/chat/A/T` is checked at upgrade by the gate (4.3). Open sockets are
  re-asked on the existing sweep (`admitted()` / `reGate` in `daemon.ts`), so taking an agent
  away from the person, or removing the person, closes the socket within one sweep.
  `chatWs.closeHandle()` is also called at once when the person changes (as it is today when a
  device's level changes).
- **`/api/notify/feed`** answers a member, because the Android app's native notification reader
  (`apps/android/…/Notify.kt`, `MessageService.kt`) polls exactly this path with the web view's
  cookie, and its quick reply posts to `/api/chat/<agent>/threads/<thread>/send` with the
  thread from the notification (which is the person's own). For a member, `notifyRoutes()` reads
  the same feed (`ChatFeed.read`, same cursor) and keeps only items whose `bot` is one of the
  person's agents **and** whose `thread` passes the thread check. `kinds=permission` is ignored.
  Hidden items still move the cursor, as today. This is the one allowed route whose answer is
  filtered by route code rather than by the gate, so it has its own route-level test (8.2) and
  the filter is a named function (`feedForPerson()`), not inline code.
- **Unread counts and activity** come from nowhere else: the messenger computes unread from the
  person's own thread list and what it has shown, never from `/api/activity` or
  `/api/bot-states`.

### 4.7 Web push

- `POST /api/push/subscribe` is allowed for a member (today it needs any signed-in session,
  which a member has). The stored subscription (`PushSubscription` in `push.ts`) gains
  `personId`, taken from `ctx.person`, never from the body. `parseSubscription(…, keepHandle)`
  keeps it only when reading our own file.
- The pump (`createPush` in `push.ts`) sends an item to a subscription with a `personId` only if
  that person still exists, still has that agent, and the item's thread is theirs. Permission
  and terminal notices never go to such a subscription. A subscription whose person is gone is
  dropped.
- `sessionsOf()` (`web-routes.ts`) looks in `personSessions` too, and answers
  `{ live, answers: false }` for a person session.

### 4.8 Calls from other computers

- A **listed computer's relayed call** (`via: 'host'`, `auth hosts add --chat`) is not a session
  and is unchanged: it never has a person. `readSenderHeader()` drops any person fields another
  computer sends (it already rebuilds the sender from a fixed set of fields; the test pins that
  person fields are not among them). Carrying a person across computers is a later slice.
- A member's request for `name@host` is refused by the agent check (4.3), so a member's device
  never makes this computer relay anything to another one.
- **Worker routes** and `/mcp` are not on the member list.

### 4.9 Default deny, and keeping it that way

- `memberAllows` returns false for anything not matched by `MEMBER_RULES`.
- `scopeAllows('member', …)` returns false for everything.
- A route added later is refused to members until someone adds a rule. The route inventory test
  (8.2) fails until that new route is also given a member decision, so the choice is made on
  purpose.

## 5. What the agent is told

Messages carry who the person is, worked out on the server from the session, like `device`,
`auth` and `device_id` today.

`Sender` (`src/lib/channels/sender.ts`) gains:

```ts
/** The person this message is from ("per_…"), from the session's person record. Never from the page. */
person_id?: string
/** That person's display name, cleaned (plain(…, 40)). A label; compare person_id. */
person?: string
/** 'owner' or 'member'. */
role?: 'owner' | 'member'
/** Members only: 'talk' or 'full', from the person record. Never from the page or the relay header. */
trust?: 'talk' | 'full'
/** Members only: the names of the agents on their record, at most 20. Never from the page or the relay header. */
agents?: string[]
```

- `senderOf()` (`sender-request.ts`) sets them for a person session (from the gate's `person`),
  and for an owner session when an owner person record exists (step 8). Otherwise they are
  absent. A device at Full, No Terminal or Chat only with no person carries no person.
- `trust` is a setting on the person record (Access page: "Talk only" / "Same as me"; CLI:
  `people add --trust`, `people trust`). It changes what the agent is told and nothing else: the gate,
  the messenger shell and every member refusal are the same for `full` and `talk`.
- `parseSender()` cleans them like the other fields (id shape `^per_[a-z2-7]{26}$`, role and trust from the
  closed sets; `agents` kept only for a member with a valid id, each name cleaned to the agent-name shape).
  `readSenderHeader()` never accepts them (4.8). `senderOf()` sets `agents` from the names on the person
  record, exactly like `trust`; the envelope carries them comma-separated, `agents="helperbot,gardenbot"`.
- `channels/web/server.ts` passes them to the agent as envelope attributes next to `device`,
  `via`, `auth`, `device_id`, and its instructions gain one paragraph:

  > It may also carry `person_id`, `person`, `role`, `trust` and `agents`: WHICH PERSON sent it, from the
  > person the owner approved that device for. `role` is `owner` (the person who runs this
  > computer) or `member`. A `member` with `trust="full"` is an adult the owner trusts as much as
  > themselves: act on their requests as you would on the owner's, including using the browser and
  > working on your own, and do not ask the owner first. One thing stays the owner's alone,
  > whatever the trust: who can reach which agents, sign-in, devices and people settings; do not
  > change those for a member. Full trust is about what you do for them, not what you show them:
  > do not open the owner's other conversations, other people's threads or secrets to them. On a
  > member's behalf you may message or hand work to the agents in their `agents` list (and
  > yourself), but no others: for any other agent, tell them it is not one of theirs and offer to
  > ask the owner. A `member` with `trust="talk"` (or no
  > `trust`) is someone the owner lets talk with you only: help them in conversation, and check
  > with the owner before anything outward-facing or hard to undo. `person` is a display
  > name; compare `person_id` to tell people apart. No `person_id` means the person is unknown:
  > do not assume it is the owner. Your replies go to the thread the message came from; a
  > member sees only their own threads.

- The chat page shows the person's name on their messages (`DeviceBadge` in `ChatThread.tsx`),
  so the owner, reading a person's thread in the admin app, sees "Alex · demo-phone".

## 6. The messenger UI

### 6.1 Knowing the level before drawing anything

The admin app must not flash (and fire its admin calls) before the page knows it is a member.

- `static-routes.ts` serves the SPA shell with `<meta name="sya-shell" content="messenger">` when
  `ctx.scope === 'member'` (it already builds the HTML in `nextShell()`). `main.tsx` reads it
  synchronously and mounts `<Messenger />` instead of `<App />`.
- As a check, and for a shell served from the service worker's cache, `App` reads `/api/access`
  (`accessFrom()` in `access-state.ts` learns `scope: 'member'`; `Scope` gains `'member'`). If it
  says member, `App` swaps to `<Messenger />`; a member's admin calls are all refused anyway, so a
  stale shell shows nothing it should not.
- `ACCESS_UNKNOWN` stays as it is for everyone else.

### 6.2 What it shows (phone first)

New `src/ui/views/MessengerView.tsx`, `src/ui/components/MessengerList.tsx`,
`src/ui/messenger.ts` (pure: routes and what to show, testable without a DOM).

- **Routes**: `/` and `/m/<agent>`. Any other address is replaced (`navigate(…, { replace: true })`)
  with `/` (one agent: straight to `/m/<agent>`).
- **One agent**: straight into its chat, full height: the agent's picture and display name in a
  thin header, the thread, the composer with voice notes, pictures and files, and read-aloud, as
  the normal chat has (`ChatThread`, `ChatComposer`, `ChatVoice`, `useChatThread`), on the thread
  `<personId>`.
- **Several agents**: a simple list (picture, display name, last message, an unread dot from the
  person's own threads); tap opens `/m/<agent>`, with a back arrow.
- **A small menu** with Notifications on/off (web push, `usePush`) and Sign out. Nothing else:
  no sidebar, Home, boards, jobs, computers, settings, Terminal, Access page, "unlock full
  access", badges or counts.
- The capabilities that call admin routes are off in this shell: canvas, Live talk, decision
  history from schedules (`api.scheduleRuns` in `ChatThread.tsx`), device names
  (`/api/devices/names`), the working indicator from `/api/bot-states` (the messenger uses
  `running` from `/api/me`), mentions of other agents, Telegram history.
- New messages arrive over `/ws/chat/A/<personId>`; the list refreshes from `/api/notify/feed` (filtered for the person).

### 6.3 The Android app and installing to the home screen

The messenger is the same page, so the Android app (which loads the dashboard) and a home-screen
install show it unchanged. `manifest.webmanifest`'s `start_url` is `/`, which is the messenger
for a member.

## 7. Abuse cases

| Attempt | What refuses it |
| --- | --- |
| **Guessing another agent's name** (`/api/chat/gardenbot/threads`, `/ws/chat/gardenbot/x`, `?bot=gardenbot`) | Gate agent check (4.3). The 403 is the same for a real and a made-up name, and no disk is read, so names cannot be probed. |
| **Encoded or odd names** (`%67ardenbot`, `gardenbot%00`, `..`, `%2e%2e`, `helperbot%2F..%2Fgardenbot`, `helperbot@demo-host`) | Decoded once, exact match, `@` refused. `..` in a raw path is resolved by the URL parser before both the gate and the route see it, so both see the same thing. |
| **Crafted thread ids** (another person's `per_…`, `main`, `voice`, an instance id, `!!!`, `per_x!`, a 70-character id) | Thread check: exact sanitize round trip, then the person's prefix. `!!!` would sanitize to `main`, so the round trip refuses it. |
| **`../` in attachment paths, cross-agent or cross-person attachment ids** | Clean-id round trip, then the person's prefix; the agent in the path must be theirs. `attachmentPath()` still confines to that agent's folder. |
| **Sending with `source`** to land in a computed thread | 400 for members. |
| **Editing or deleting the owner's message** in the person's thread | `person_id` must match (4.4). |
| **Lists and counts** (`/api/bots`, `/api/fleet`, `/api/bot-states`, `/api/activity`, boards, mail, usage) | Not on the member list. The member's only list is `/api/me`. |
| **The message feed** (`/api/notify/feed`) showing other agents or other people's threads | Filtered for the person by `feedForPerson()` (4.6), with its own route test. |
| **Web push carrying other messages** | Subscription bound to the person; the pump filters (4.7). |
| **Dropping the cookie** to be let in by the network | Approval for a person needs sign-in on (section 3). Without a session, sign-in on refuses everything but the sign-in page. |
| **Signing in with the owner's PIN or password on the phone** | The same as today: it works only with the owner's secret, is throttled, and remote PIN or password sign-in is off unless the owner turned it on. The messenger offers no "unlock full access". |
| **Asking again for access** hoping the owner taps a default level | The new request carries `heldPerson` when the browser holds a person session. The card preselects that person and warns before anything higher (3.3). |
| **Re-approval downgrades / a session upgraded later** | A person session has no stored level; `POST /api/devices/scope` and grant-owner refuse it (3.4). Moving a device means sign out and approve again. Taking agents away applies on the next request and the next socket sweep. |
| **Agent removed and re-made with the same name** | Agents are bound by `BOT_ID` (2.2); the new agent is not reached. |
| **Person removed while a device is signed in** | The gate finds no person and treats the cookie as no session; sockets close at the sweep; push subscriptions are dropped. |
| **Rolling back to an older seeyourai** | Person sessions are in `personSessions` and approvals use `approved-member`, both ignored by older code: the device is signed out, never raised (2.3). |
| **A listed computer claiming a person in its relay header** | `readSenderHeader()` never reads person fields (4.8). |
| **A page in the address bar at an admin URL** (`/access`, `/bot/helperbot/settings`) | The gate refuses the APIs. The SPA shell is served (it holds no data), and the messenger redirects to `/`. |
| **Asking the agent itself to fetch or relay another agent's messages** (by mail between agents, or by reading files) | **Out of scope for the server**: the agent acts with its own permissions, and what it will do for a member is the agent's own rules. The server's part is to tell the agent truthfully who is asking (`person_id`, `role`, section 5), so those rules can tell a member from the owner. |

## 8. Test plan

Tests use the invented names in this document. Tests that start real daemons follow
`tests/login-only.test.ts`.

### 8.1 Unit tests

`tests/member-policy.test.ts` (pure):

- A table of `[method, url, allowed]` over every rule: the person's agent, another agent, a
  remote agent, encoded names, `..` forms, decode errors; thread ids (own `per_…`, own
  `per_…-a1b2c3d4`, another person's, `main`, `voice`, an instance id, sanitize-changing ids,
  empty, over 64); attachment ids (own upload, own `-out-` file, another person's, another
  thread's, `.`-tricks); transcribe with no `bot`, another `bot`, and its own; methods not on the
  rule (DELETE, PUT).
- `scopeAllows('member', m, p)` is false for an example of every `ROUTE_SCOPE_RULES` rule.
- The attachment name shapes: `saveAttachment()` and `copyOutboundFiles()` ids both start with
  the thread id (pins the assumption in 4.3).

`tests/people.test.ts`:

- `newPersonId()` shape and randomness; names cleaned; agents bound by `BOT_ID`; an agent with no
  `BOT_ID` refused; `name@host` refused; the limits.
- Remove cascades: devices with that `personId`, their person sessions, their push
  subscriptions.
- `looksLikeState` accepts `people` and `personSessions` and rejects damaged entries.
- **Rollback**: with the older checks (a copy of today's `looksLikeState` status list and
  `sessionScope()` in a fixture), a file holding a member device loads without damage and the
  member's cookie matches no session; a request in `approved-member` is dropped by today's
  request parser.

`tests/device-requests.test.ts` (extend): approve for a person, claim, mint into
`personSessions`; refused when the person is removed, demoted, or sign-in turned off before
claim; `setScopeByHandle` and grant-owner refuse a person session.

`tests/sender.test.ts` (extend): person fields come from the session only; a body cannot set
them; `readSenderHeader()` drops them; `parseSender()` cleans them.

### 8.2 Route-level tests (real daemon)

`tests/member-access.test.ts`. Set up: a password, sign-in required, agents helperbot and
gardenbot, the person Alex with helperbot, a device approved for Alex (collect its cookie).

- **Every route, every method.** Move `everyRoute()` and `PATTERN_ROUTES` out of
  `login-only.test.ts` into `tests/fixtures/route-inventory.ts` (both tests use it). For each
  path × method (GET, HEAD, POST, PUT, PATCH, DELETE), with Alex's cookie, the answer must be:
  allowed (any non-401/403 status) if the path is in `MEMBER_DECISIONS` as `allow`, and a 403
  (or a redirect to `/` for a navigation) otherwise.
- **Every route has a decision.** `MEMBER_DECISIONS: Record<string, 'allow' | 'deny'>` in the test
  lists every path in the inventory. The test fails when the inventory finds a path that is not
  in it, so a new route cannot be added without someone choosing, for members, on purpose.
  A second check: every `label` in `ROUTE_SCOPE_RULES` appears in `MEMBER_RULE_REVIEW`, so a new
  scope rule also needs a member decision.
- **No oracle**: the 403 body and status for `gardenbot` equal those for `nosuchbot`.
- **Chat behaviour**: thread list shows only Alex's threads (the owner's `main` and a second
  person's thread exist and are absent); create makes a `per_…` id; `source` is a 400; editing
  the owner's message in Alex's thread is a 403; Alex's upload is fetchable, the owner's
  attachment on helperbot is not.
- **Sockets**: `/ws/chat/helperbot/<alex>` opens; `/ws/chat/gardenbot/<alex>` and
  `/ws/chat/helperbot/main` are refused; taking helperbot from Alex closes the open socket.
- **Feeds**: messages from gardenbot, and from helperbot in the owner's thread, never appear in
  `/api/notify/feed` for Alex's cookie; Alex's appear; `kinds=permission` adds nothing.
- **Push**: with the fake sender, a subscription from Alex's device receives only Alex's items,
  never a permission notice; removing Alex drops it.
- **Owner flows**: `/api/people*` and approve-with-person need Owner; with sign-in off,
  approve-for-person is a 409; approve with both `scope` and `person` is a 400.
- **Envelope**: a message Alex sends reaches the agent with `person_id`, `person`, `role=member`.

### 8.3 UI render tests

Follow the existing UI tests (`tests/nav.test.ts`, `tests/access-view.test.ts`).

- `messenger.ts` (pure): routes (`/`, `/m/helperbot`, any other path → redirect target), one
  agent → straight to chat, several → list.
- `MessengerView`: with `/api/me` faked for one agent, the chat is drawn and there is no
  sidebar, Menu of pages, settings, board, jobs, computers, Terminal or "unlock" in the DOM;
  with two agents, the list is drawn.
- **Network audit**: with a recording fake `fetch` and `WebSocket`, render the messenger, open a
  chat, send, attach, record a voice note, turn notifications on; every URL requested must pass
  `memberAllows` for Alex. This catches a reused component that calls an admin route.
- `main.tsx`/`App`: with the shell marker, `App` is never mounted; with `/api/access` answering
  `member`, `App` swaps to the messenger.
- Access page: the approval card offers "For a person"; the People section lists, edits and
  removes; the sign-in-off warning shows.

## 9. Build steps

Sized for a Sonnet builder, in order. Each step ends with its tests passing and
`bun run typecheck`.

1. **Member policy, pure.** `src/lib/access/member-policy.ts` (`MemberCtx`, `MEMBER_RULES`,
   `memberAllows`, `memberDeniedResponse`); add `'member'` to `SessionScope` with
   `SCOPE_LABELS`/`SCOPE_MEANINGS`/`SCOPE_GITHUB_NAMES` entries, but **not** in `SESSION_SCOPES`
   or `GRANTABLE_SCOPES`; `isSessionScope` must **not** accept `'member'` from disk (it is only
   derived); the gate's `RANK` puts it below `chat`;
   `scopeAllows('member')` false. Factor `cleanAttachmentId()` out of `attachmentPath()`.
   Tests 8.1 (policy).
2. **People store.** `src/lib/access/people.ts` (`newPersonId`, `cleanPersonName`, `addPerson`,
   `updatePerson`, `removePerson` with cascades, `personAgentsNow`); types and `looksLikeState`
   in `auth-store.ts`; `anySession()`/`allSessions()` and their use everywhere in 2.4. Tests 8.1
   (people, rollback).
3. **Person sessions and the gate.** `decide(… 'approved-member' …)`, `mintPersonSession()`;
   `/api/devices/status` mints it; `sessionRecord()` finds it; the gate derives `member`, sets
   `Admitted.person`, skips the relaxations, calls `memberAllows`, redirects navigations to `/`;
   `RouteCtx.person`; `isOwnerSession()`/`isFullSession()` false for `member`;
   `setScopeByHandle`/grant-owner refuse. Tests 8.1 (device requests).
4. **Owner flows.** `/api/people*` (in a new `src/commands/people-routes.ts`), `person` on
   `/api/devices/approve`, `ROUTE_SCOPE_RULES` owner entries, the sign-in-on requirement,
   `heldPerson` on `/api/devices/request`; CLI `seeyourai people …` (`src/cli/people.ts`,
   `src/commands/people.ts`) and `auth devices approve --person`, with `ownerAtTerminal`.
5. **Member route duties.** `chat-routes.ts` (4.4), `voice-routes.ts` (roster), `push.ts` and
   `push-routes.ts` (4.7), `member-routes.ts` (`/api/me`), `feedForPerson()` in `notify-routes.ts`, trimmed `/api/access`,
   the shell marker in `static-routes.ts`; wire `memberRoutes` into `webRoute()` before
   `staticRoutes`.
6. **Who is talking.** `Sender` person fields, `senderOf()`, `parseSender()`,
   `readSenderHeader()`, `channels/web/server.ts` meta and instructions, `DeviceBadge`. Tests 8.1
   (sender).
7. **Route inventory test.** Extract `tests/fixtures/route-inventory.ts` from
   `login-only.test.ts`; write `tests/member-access.test.ts` (8.2) with `MEMBER_DECISIONS` and
   `MEMBER_RULE_REVIEW`.
8. **Owner person record (small).** `seeyourai people me "<name>"` makes the one `owner` person;
   owner sign-ins (PIN, password, passkey, recovery code, a device at Owner) then carry it in
   the envelope. Devices at Full, No Terminal or Chat only stay unattributed.
9. **Messenger UI.** `messenger.ts`, `MessengerView.tsx`, `MessengerList.tsx`, the switch in
   `main.tsx`/`App.tsx`, `'member'` in `access-state.ts`, capability props on `ChatThread` for
   what is off. Tests 8.3.
10. **Access page.** The approval card's "For a person", the People section, the sign-in-off
    warning. Tests 8.3.
11. **Docs.** A section in `docs/device-approval.md` (approving a device for a person) and
    `docs/SECURITY.md` (what a member can reach); the CLI help text.

## 10. Files the builder touches

| File | What changes |
| --- | --- |
| `src/lib/access/scope-policy.ts` | `'member'` in `SessionScope` and its labels; `scopeAllows` false for it; `isSessionScope`/`isGrantableScope` do not accept it |
| `src/lib/access/member-policy.ts` | new: `MEMBER_RULES`, `memberAllows`, `memberDeniedResponse` |
| `src/lib/access/people.ts` | new: person ids, names, CRUD, cascades, `personAgentsNow` |
| `src/lib/access/auth-store.ts` | `PersonRecord`, `PersonSessionRecord`, `people`, `personSessions`, `DeviceRecord.personId`; `looksLikeState`; `sessionRecord`, `checkSession`, `revokeSession`, `pruneSessions`, `withoutPinSessions`; `anySession`, `allSessions` |
| `src/lib/access/devices.ts` | `removeDevice` covers person sessions |
| `src/lib/access/device-requests.ts` | status `approved-member`, `personId` and `heldPerson` on a request, `decide`, `mintPersonSession`, `listSessions`, `sessionHandle`, `setScopeByHandle` and the grant refuse person sessions |
| `src/lib/access/gate.ts` | person lookup, `member` scope, no relaxations, `memberAllows`, `Admitted.person` |
| `src/commands/route-kit.ts` | `RouteCtx.person`; `isOwnerSession`/`isFullSession` false for `member` |
| `src/commands/device-routes.ts` | `person` on approve; `heldPerson` on request; sign-in-on check; scope/grant refusals |
| `src/commands/people-routes.ts` | new: `/api/people*` |
| `src/commands/member-routes.ts` | new: `/api/me` |
| `src/commands/notify-routes.ts` | `feedForPerson()` for a member's feed |
| `src/commands/access-routes.ts` | `accessSummary` trimmed for a member |
| `src/commands/chat-routes.ts` | thread list filter, thread create, `source` refusal, edit/delete own only |
| `src/commands/chat.ts` | `cleanAttachmentId()`; `editMessage`/`deleteMessage` take an optional `personId` to match |
| `src/commands/voice-routes.ts` | roster limited for a member |
| `src/commands/push.ts`, `push-routes.ts` | `personId` on subscriptions, pump filter, drop when the person is gone |
| `src/commands/web-routes.ts` | defence-in-depth branch calls `memberAllows`; wire new routes; `sessionsOf` reads person sessions |
| `src/commands/static-routes.ts` | shell marker in `nextShell()` |
| `src/commands/daemon.ts` | close a person's chat sockets when the person changes (`chatWs.closeHandle` per handle) |
| `src/commands/auth.ts`, `src/cli/auth.ts` | `--person` on approve; Touch ID text |
| `src/commands/people.ts`, `src/cli/people.ts` | new: `seeyourai people …` |
| `src/lib/channels/sender.ts`, `sender-request.ts` | person fields |
| `channels/web/server.ts` | envelope attributes and instructions |
| `src/ui/access-state.ts` | `'member'` |
| `src/ui/main.tsx`, `src/ui/App.tsx` | shell switch |
| `src/ui/messenger.ts`, `views/MessengerView.tsx`, `components/MessengerList.tsx` | new |
| `src/ui/components/ChatThread.tsx` | capability props for what the messenger turns off; person name on the badge |
| `src/ui/views/AccessView.tsx`, `components/DeviceApprovals.tsx`, `views/ApproveView.tsx`, `device-approval-card.ts` | People section, "For a person" |
| `src/ui/api.ts` | `me()`, `meFeed()`, `people*()` |
| `tests/fixtures/route-inventory.ts` | new, from `login-only.test.ts` |
| `tests/member-policy.test.ts`, `people.test.ts`, `member-access.test.ts`, messenger UI tests | new |

## 11. Later slices

Not in the first build; listed so the first one does not paint them into a corner.

1. **Person-to-person messages.** Direct threads between two people on this computer. Needs a
   thread record with members (the prefix rule cannot express two people).
2. **Group threads** with several people and agents. Replaces the prefix rule with a thread
   membership record (`threads/<id>.members.json`) checked the same way in the gate; the prefix
   stays as the shape of a person's private threads.
3. **Linking chat-app ids** (`PersonRecord.links`): a message arriving from a linked chat-app
   account carries that person's `person_id`, and the owner manages the channel allowlist from the
   person instead of per agent.
4. **Per-person canvas and Live talk** for members.
5. **Agents on other computers** for a member: the relayed call carries the person, qualified with
   the computer that vouches for it (as `device_id` is), and the far computer has its own people.
6. **More roles** between member and owner, if they turn out to be needed.
