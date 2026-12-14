# History at scale

Status: design (SYA-455). No code yet. Slices are at the end, smallest first.

Every agent's history only grows: web chat threads, mail, Telegram logs, the usage ledger, job
events, and the Claude Code transcripts we read for usage. Today some readers load a whole file to
answer a question about its last few lines. That costs memory and time in proportion to the
agent's age, and the daemon has about 0.5 GB to work in.

This design has three rules:

1. **No whole-file read on a hot path.** A read starts at the end of the file and goes back in
   chunks, or continues from a saved byte offset. A request costs what it shows, not the
   history behind it.
2. **Files stay the truth. SQLite is only an index.** The index lives beside the files on each
   computer. You can delete it at any time and it gets rebuilt from the files. Nothing is written
   only to the index. Moving an agent means copying its files, never the index.
3. **Our own message files are split by month.** The live file keeps the path it has today, and
   each finished month moves behind it into an archive folder. Old paths still work, and an
   older binary still sees the current month.

Claude Code transcripts are not our files. We never split, move or change them. We only read
them from an offset and index them.

## 1. Survey: where a whole file is read today

Some of the work is done already. These readers do **not** read whole files, and the design
builds on them:

| Reader | How it reads | Where |
|---|---|---|
| Chat page (dashboard scroll-back) | From the end, doubling until the anchor id is in view | `readThreadPage`, `src/commands/chat.ts:218` |
| Live chat socket | From the end, doubling | `readThreadTail`, `src/commands/chat.ts:254`, used by `chat-ws.ts:158`, `daemon.ts:355` |
| Thread search | Backwards in 256 KB chunks | `searchThread`, `src/commands/chat.ts:308` |
| Newest message per thread (`GET /api/bots`) | Last 16 KB, up to 256 KB | `lastChat`, `src/commands/chat.ts:393` |
| Phone/home feed | Byte offset per file, tail backfill | `src/commands/chat-feed.ts:232`, `:391` |
| Usage, telemetry, schedule history (Claude Code transcripts) | Byte offset per file, chunked, LRU in memory | `TranscriptCache`, `src/lib/claude/transcript-cache.ts`, used by `usage.ts:226`, `telemetry.ts:215`, `schedule-history.ts:295` |
| Full history page (SYA-609) | Binary search by time, then backwards in chunks, 32 MB budget | `src/lib/bot/full-history-read.ts` |
| Logs, auth checks, model, idle checks | Fixed tail | `readTail` / `readTailBytes`, `src/lib/claude/transcript.ts:114` |

These still read the **whole file**. Sizes are bounds taken from the code (limits and comments),
not measured on a real install. Each row gives a typical size first, then the worst case.

| # | Reader | File | When | Typical / worst | Where |
|---|---|---|---|---|---|
| A1 | `readThread` (the base of most rows below) | web thread `<thread>.jsonl` | see callers | a few MB / unbounded (about 70 MB a year for a busy agent, estimated at 200 messages a day of 1 KB) | `src/commands/chat.ts:186` |
| A2 | Chat GET with no `before`/`limit`, and `GET /chat` | web thread | every old client poll | as A1 | `src/commands/chat-routes.ts:294`, `:299` |
| A3 | Long-poll `waitForReply` | web thread, **re-read every 400 ms** for up to 60 s | each phone or app message | as A1, multiplied by the poll count | `src/commands/chat.ts:685` |
| A4 | App API messages (with and without `after`) | app thread | every app poll | as A1 | `src/commands/app-api.ts:438`, `:443` |
| A5 | Reaction, edit, delete, answer card: look up one id, then read the thread **again** after a reaction | web thread | every tap | 2× A1 | `src/commands/chat.ts:533`, `:538`, `:557`, `:582`, `:614` |
| A6 | `appendMessage` with a `replyTo`: check that the id exists | web thread | every reply-to message | as A1 | `src/commands/chat.ts:502` |
| A7 | `listThreads` when a file changed (cache misses on every append) | every changed thread | every chat open | sum of the changed threads | `src/commands/chat.ts:465` |
| A8 | Activity feed: last 60 messages per thread, read through whole files | every thread of every agent | each Activity load | sum of all threads | `src/commands/activity.ts:101` |
| A9 | Clone's recent chat (last 20 messages or 30 min) | one thread | each clone start | as A1 | `src/commands/recent-chat-read.ts:13` |
| A10 | Talk journal rows | one thread | each journal run | as A1 | `src/commands/talk-journal.ts:195` |
| A11 | Is this id in `main`? (auth notice, plan notice) | `main` thread | each check | as A1 | `src/commands/auth-health-check.ts:199`, `src/commands/plan-notice-send.ts:19` |
| A12 | Switch check canary | `switch-check` thread | each switch check | small / unbounded | `src/commands/harness-switch-watch.ts:252` |
| A13 | CLI `chat` read | one thread | by hand | as A1 | `src/cli/chat-cli.ts:30` |
| A14 | Peer proxy reads: an HTTP GET with no `before`/`limit`, so the peer runs A2 | remote thread | each remote read | as A1, on the peer | `src/lib/channels/remote-chat-proxy.ts:185`, `:258`, `:323`, `:611` |
| B1 | Web channel inbound watcher: the cursor is a **line count**, so each change re-reads the whole file | every thread of the agent | **every new message** | as A1, on every message | `channels/web/server.ts:434`, `:516`, `:585` |
| B2 | Web channel `react` and `reply_to` check | one thread | each agent tool call | as A1 | `channels/web/server.ts:370`, `:404` |
| C1 | Clone reply Stop hook: last turn of the Claude Code transcript | **Claude Code transcript** | **every clone turn end** | tens of MB / about 1 GB | `src/commands/job-tools-server.ts:124`, `src/lib/jobs/clone-reply.ts:36` |
| C2 | SDK harness transcript (last 200 entries) | `sdk-transcript.jsonl` | each SDK view poll | up to 2 MB (rotates) | `src/lib/harness/sdk-transcript.ts:44` |
| D1 | Usage ledger `readUsageLines`, called 6 times (dedupe on every write, per-card views, reports) | board `usage` ledger | every usage write and card view | grows with every turn and job / unbounded | `src/lib/bot/board-usage.ts:65`, callers `:109`, `:118`, `:184`, `:191`, `board-usage-turns.ts:228`, `:256`, `board-usage-report.ts:269` |
| D2 | Plan meter samples | `plan-meter` file | each meter write and wire read | 60 days of samples | `src/lib/claude/plan-meter.ts:63` |
| D3 | Board feed trim | board feed | when past 800 KB | 800 KB / 800 KB (trimmed to 2000 lines) | `src/lib/bot/board-feed.ts:258` |
| E1 | Mail snapshot: **every** JSON file in every agent's `seen/` and `inbox/` | mail folders | each Mail tab load, Activity load, mail graph | one file per message, never pruned / unbounded file count | `src/commands/mail.ts:468`, callers `mail-routes.ts:143`, `:168`, `activity.ts:77`, `mailgraph.ts:35` |
| F1 | Job events `allEvents`: whole events file, then slice from the cursor | `<job>.events.jsonl` | each job log or watch poll | capped at 1 MB per job (`MAX_JOB_EVENT_BYTES`); a long-lived clone compacts | `src/lib/jobs/job-files.ts:275`, `:633`, `:753` |
| F2 | Job inbox | `<job>.inbox` | each steer read | small, trimmed | `src/lib/jobs/job-files.ts:178` |
| G1 | Repo history import (one-time, when history moves into the repo) | every web thread, twice | once | sum of threads | `src/lib/bot/history.ts:431`, `:433` |
| G2 | Legacy single conversation migration | `conversation.jsonl` | once, only when rename fails | old file | `src/commands/chat.ts:149` |

What we cannot tell from the code: real sizes on real installs. Slice 0 adds a size report so
the numbers in the doc can be replaced with measured ones.

Two more costs come from file size, not from reads:

- **Repo history (`HISTORY_TO_REPO=on`, docs/SYNC.md).** Autosync commits `history/web/<thread>.jsonl`
  after every message. Git stores a new blob of the whole file for each commit, and only pack
  compression saves us. A 70 MB thread makes each commit cost 70 MB before packing. Splitting by
  month limits this to the current month.
- **Cold start.** `TranscriptCache` is only in memory. After every daemon restart or update, the
  first usage or telemetry call reads every transcript from byte 0.

## 2. Design

### 2.1 Reading from the end, with cursors

The pieces we need are already in the repo: `readTailBytes`, the backwards chunk loop in
`searchThread`, and `TranscriptCache`'s offset-and-fold. The design uses them everywhere.

**An opaque cursor, not an id search.** `readThreadPage(before=<id>)` reads from the end until the
id is in view. Going back N pages therefore costs N × (distance from the end), which is quadratic
for a long scroll. A page answer will also return `cursor`: an opaque string encoding
`{ seg, off, id }`, meaning "the segment, the byte offset where the oldest message on this page
starts, and its id". The next page reads backwards from `off` in `seg`. It checks that the line at
`off` still has id `id`. If it does not (the file was replaced or rebuilt), it falls back to the
`before=<id>` search. `before=<id>` stays supported for existing clients (web, Android). Clients
send `cursor` when they have one.

**Reactions, edits and deletes come later in the file than their message.** Today a page read
gets them by reading everything from the page to the end. With a cursor it would not see them.
So each thread gets an **overlay**: a small fold that holds only the change lines (`kind`
reaction, edit, delete) by target id, plus a map of message id → `{ seg, off }`. The overlay is
built with `TranscriptCache`. Its `keep()` byte test passes only lines that contain `"kind"`
or an `"id"`, and `clipStrings` keeps message text out of memory. The first build streams the
thread once, in chunks. After that, each read only takes in the bytes appended since. A page is
`read backwards from the cursor` + `apply overlay` + `apply receipts`. Its cost is one chunk plus
whatever was appended.

Cost: one id → offset entry is about 40 bytes, so 100 000 messages take about 4 MB. The LRU caps the
total, as it does for usage. A thread the LRU dropped is rebuilt on the next read. That is a
streamed read, not a whole-file string, and once the SQLite index exists (2.3) it is a query.

**Looking up one id** (reaction, edit, delete, answer card, `replyTo` check, "is this id in
`main`?") becomes: overlay `id → offset`, read that one line, apply its overlay entry. Today these
read the whole file once or twice.

**Thread list.** `listThreads` gets its title from the first message (read the first 16 KB of
the oldest segment), `lastTs` from `lastChat`'s tail, and `count` from the overlay. With archives
(2.2), each archive's meta file supplies its count.

**Inbound cursor in the web channel (B1).** `processed[thread]` changes from a line count to
`{ seg, ino, off }`, a byte offset like `chat-feed.ts` uses. A changed file costs only its new
bytes. The state file is migrated once: for a thread with a line count `n`, read once to find
the byte offset of line `n`, then save that offset. An inode change means the live file rolled
(2.2). The watcher finishes the rest of the newest archive from its old offset, then reads the
new live file from 0, so no line is skipped and none is sent twice.

**Long-poll (A3).** `waitForReply` stats the file and reads only the bytes appended since its
last look. It does not re-read the thread every 400 ms.

**Other files.**
- C1 clone reply: read the transcript backwards in chunks until the last typed user message.
  The turn is the bytes after it. This is a bounded `readTail` that keeps growing (like
  `lastChat`), capped at a few MB. If the cap is hit, send the text gathered so far and note
  that it was cut.
- C2 SDK transcript: `readTail` with growth until `limit` entries are found.
- D1 usage ledger: an in-memory set of keys and per-card totals, kept by offset (a
  `TranscriptCache` fold). The dedupe check on write becomes a set lookup.
- D2 plan meter: monthly files (2.2), so a prune deletes old months and a read takes only the
  months in its window.
- E1 mail: mail file names start with epoch ms, so list the names, sort them, and read only the
  newest `limit`. `limit: 0` callers (activity, mail graph, migration 004) get a time window
  instead. The `seen/` folder is split into months (2.2).
- F1 job events: low priority, since the file is capped at 1 MB. `job.eventBytes` and `eventBase`
  already exist, so `events?from=n` can read from a remembered byte offset instead of the whole file.

### 2.2 Monthly segments for our own message files

Scope: web threads (`threads/<id>.jsonl`, or `history/web/<id>.jsonl` in the repo), repo history for
mail and Telegram (`history/mail/*.jsonl`, `history/telegram/*.jsonl`), the usage ledger, the plan
meter and mail `seen/` folders. Not in scope: the board feed (already trimmed), job files (one
job, compacted), the Telegram channel log (capped at 2 MB), and Claude Code transcripts (not ours).

**Layout.** The live file keeps today's path. Finished months move behind it:

```
threads/
  main.jsonl                     live: this month (and, the first time, everything before)
  main.archive/
    2026-11.jsonl                immutable; all lines up to the end of that month
    2026-11.meta.json            { messages, firstTs, lastTs, title, bytes, sha256 }
    2026-12.jsonl
    2026-12.meta.json
```

- A segment named `YYYY-MM` holds lines written up to the end of that month (UTC), after the
  previous segment. Readers depend only on the **order** of segments, never on a line's date.
  This is why the first roll can move a large legacy file whole: it becomes one archive with
  every month in it. Nothing is rewritten or split.
- **Archives never change.** Reactions, edits and deletes for an archived message are appended to
  the live file, and the overlay applies them wherever their target is. Immutable archives can be
  cached, hashed and indexed once.
- `main.archive/` does not end in `.jsonl`, so today's readers ignore it. These are `listThreads`,
  the web channel's `threadFiles()`, and the chat feed.

**Rolling.** On the first append of a new month (UTC), under the thread's write lock (the repo lock
when history is in the repo), the writer:

1. Writes `<month>.meta.json` for the live file, using the overlay's counts.
2. Renames the live file to `<id>.archive/<previous month>.jsonl`.
3. Appends the new line to a fresh live file.

A rename on the same volume is atomic. If the process crashes between steps 2 and 3, the next
append creates the live file. If it crashes before step 2, the meta file is ignored until its
`.jsonl` exists. Readers that hold a byte offset see a new inode and continue as described in 2.1.
For the repo, git records a rename plus a small live file, and each later autosync commit stores
only the current month.

**Readers.** A thread is `archives in name order` + `live`. Backward reads go into the previous
segment when they reach the start of one. Search does the same. The full history reader
(`full-history-read.ts`) adds each archive as a source. Its time bounds come from the meta file
and cost no read.

**Older binaries and the separate web channel process.** An older binary reads only the live
file. It keeps working, with full history for the current month. Nothing is lost, because the
archives stay on disk for a newer binary to read. The order is: every reader learns segments in
release N, and rolling turns on in release N+1. Going back one release is then always safe.
`channels/web/server.ts` re-implements the layout, so it changes in the same slices
(see the comment at the top of `src/commands/chat.ts`).

**Other files.**
- Usage ledger: rolls the same way, to `usage.archive/YYYY-MM.jsonl`. Per-card views read the
  months a card was open.
- Plan meter: `plan-meter.archive/YYYY-MM.jsonl`. Pruning deletes archives older than the 60-day
  retention.
- Mail: new files go to `seen/YYYY-MM/`, by the epoch in the file name. Existing files in `seen/`
  stay where they are and are read as the oldest month. `inbox/` does not change, because it is
  drained.
- Repo import (G1) copies archives as they are, and only merges the live file.

### 2.3 SQLite as a rebuildable index

**Where.** One database per computer, at `<home>/index/history.db`, opened with `bun:sqlite`
(built in; `src/lib/system/machine-lock.ts` and `backup.ts` already use it). WAL mode. The daemon
is the only writer. It is never in an agent's brain repo, never synced, never in an agent
package, and it is left out of backups as regenerable (`REGENERABLE_DIRS` in `backup.ts`).

**What it holds: offsets and folded facts, not text.**

```sql
meta(key TEXT PRIMARY KEY, value TEXT)              -- schema_version, built_at
sources(path TEXT PRIMARY KEY, kind TEXT, agent TEXT, conv TEXT,
        ino INTEGER, indexed_to INTEGER, head_sha TEXT, mark_sha TEXT, immutable INTEGER)
messages(agent TEXT, channel TEXT, conv TEXT, id TEXT, ts TEXT, direction TEXT,
         path TEXT, off INTEGER, len INTEGER, deleted INTEGER, edited TEXT,
         reactions TEXT, reply_to TEXT, person_id TEXT,
         PRIMARY KEY (agent, channel, conv, id))
threads(agent TEXT, channel TEXT, conv TEXT, title TEXT, first_ts TEXT, last_ts TEXT, count INTEGER,
        PRIMARY KEY (agent, channel, conv))
transcript_folds(path TEXT, fold TEXT, offset INTEGER, state BLOB, PRIMARY KEY (path, fold))
usage_lines(agent TEXT, key TEXT PRIMARY KEY, card TEXT, at TEXT, cost_usd REAL, path TEXT, off INTEGER)
mail(agent TEXT, file TEXT PRIMARY KEY, ts INTEGER, from_addr TEXT, to_addr TEXT, state TEXT)
```

Message text stays in the files. The index adds no new copy of anything private, stays small,
and losing it loses nothing. Full-text search (FTS5) could come later as its own opt-in slice.

**Catching up.** Each source records how far it has been indexed (`indexed_to`), plus a hash of
its first 4 KB (`head_sha`) and of the 4 KB before `indexed_to` (`mark_sha`). This is the same
check `TranscriptCache` uses. When a reader asks:

1. `stat` the file. If the inode, head or mark changed, or the file shrank, drop the source's rows
   and index it again from 0 in the background. Meanwhile, the reader uses the file path (2.1).
2. If the file grew, index the new bytes first, within a budget (for example 4 MB per request).
   Past the budget, answer from the files and let the background catch up.
3. Then answer from the index.

**The one rule.** An index that has not caught up never answers "it does not exist" to a request
that changes something. A reaction to an id the index lacks either catches up first or checks the
file. Lists and counts may be a moment behind. Writes may not.

**Rebuild and check.** `seeyourai index rebuild` deletes the database and indexes every source in
the background. Archives go first, because they are immutable, and they are indexed once. A
`schema_version` mismatch at open does the same. `seeyourai index check` compares counts and a
sample of `id → offset` against the files and reports any difference. Every reader still works
with no index, only more slowly, and the tests prove it (see slices).

**What it buys:**
- After a restart, the thread list, overlays, usage totals and transcript fold states are queries.
  Today they are full streams. `TranscriptCache` gains a persistent second level: on a miss, it
  loads `{ offset, state }` from `transcript_folds` and continues from there.
- Activity and mail views become one query across agents instead of a walk over folders.
- Jumping to a time across a whole history is a range query on `ts`.

## 3. Slices

Each slice can ship alone, with its own tests, and needs nothing that comes later. Each read test
uses an injected fs (like `TranscriptFs`) that **counts bytes read**. It builds a synthetic file of
tens of MB, writes nothing to disk that the test does not clean up, and asserts that a request
reads less than a fixed budget, as well as checking that the answer is right.

**Slice 0: measure (small).** Add a size report to `seeyourai doctor` (or `info`): the largest web
threads, usage ledger, mail `seen/` counts and transcript folders for each agent. It reports only
counts and sizes, never names or text in public output. Gives real numbers for the survey. Tests:
the report on a fixture home.

**Slice 1: web chat threads, tail reads and cursor paging (the first slice).**
- Add the overlay (2.1) on top of `TranscriptCache`, with `id → offset` and change lines.
- Add `readThreadPage` → `{ messages, hasMore, cursor }`, which reads backwards from the cursor. `before=<id>`
  still works and uses the overlay offset when it has one.
- Move every read-only caller off `readThread` to `readThreadTail`, the page reader or the
  overlay: A2 (default GET answers the newest 500 from the tail, the same shape as today), A3
  (long-poll from an offset), A4, A8, A9, A10, A11, A12, A13 (A14 follows from A2).
- The web UI and the Android client send `cursor` when they have it.
- Tests: page through a 50 MB thread end to start and check that every message appears once, in
  order, with its reactions, edits and deletes, which may lie far later in the file; check bytes
  read per page is at most chunk plus appended bytes; check an old-style `before=` request gives
  the same page; check a stale cursor falls back.

**Slice 2: chat writes and the thread list.** A5, A6 and A7 use the overlay: a one-line lookup
before a reaction, edit, delete, answer or reply-to, and `count` in `listThreads`. Tests: a
reaction on the first message of a 50 MB thread reads less than 1 MB after the overlay is warm;
409, 403 and 404 behave the same as today.

**Slice 3: the web channel process.** B1 uses a byte-offset inbound cursor, with the one-time
migration from line counts. B2 does id checks by reading backwards from the end, with
`searchThread`'s chunk loop. Tests: no message is redelivered or skipped across the state
migration; each new message costs only its own bytes; inject mode keeps its at-least-once order.

**Slice 4: the other whole reads.** C1 (clone reply, the worst single read: up to about 1 GB on
every clone turn end; this could go first if clones are busy), C2, D1, E1 (newest `limit` by file
name, plus a time window for `limit: 0` callers), F1 (event offsets). Tests: one per reader, using
the byte-counting fs.

**Slice 5: segment readers (release N).** Every reader of the files in 2.2 learns
`archive/ + live`: thread reads and pages, search, `lastChat`, `listThreads`, the chat feed, the
web channel, full history, repo import, the usage ledger, the plan meter, and mail `seen/YYYY-MM/`.
No rolling yet. Tests: fixture threads that already have archives give the same answers as the
same lines in one file.

**Slice 6: rolling (release N+1).** The writer rolls on the first append of a new month, under
the lock, with a meta file. On first run, a large legacy file becomes one archive. Tests: a roll
in the middle of a stream of appends loses and repeats nothing (inbound cursor, chat feed,
overlay); a crash between each step recovers; the repo history case commits a rename plus a
small live file; an old binary that reads only the live file still answers for the current month.

**Slice 7: the index, chat first.** Add `history.db` with `sources`, `messages` and `threads`. The
overlay and thread list read from it when it has caught up, and fall back otherwise. Add
`index rebuild` and `index check`, and leave the database out of backups. Tests: delete the
database in the middle of use and every answer stays the same; a replaced file (new inode, same
size) is detected and indexed again; the write rule (no false 404).

**Slice 8: transcript folds and usage in the index.** `transcript_folds` gives `TranscriptCache` a
second level. `usage_lines` and `mail` are added. Tests: a restart with a warm index reads no
transcript bytes for a usage call; a corrupt fold state is dropped and recomputed.

**Later, opt-in:** FTS5 search across all threads, and a time-range jump in the dashboard.

## Open questions

- Month boundary in UTC or the computer's time zone? This design says UTC: it is the same on
  every computer, and readers depend only on order anyway.
- Should rolling be on by default for repo history (`HISTORY_TO_REPO=on`) before it is on for local
  threads? The git blob cost makes it most valuable there.
- C1 might deserve to go before slice 1, because its worst case is the largest of all.
