# Chat search everywhere

Goal: one fast search across all chat history: every thread of an agent, and every agent on this
computer. It should also work for an agent on another computer. Design only; nothing here is built yet.
The owner picks an option in section 4.

All names are examples (`helperbot`, `demo-host`).

## 0. How it works today

**In-chat search (one thread).**
- Server: `GET /api/chat/<bot>/threads/<tid>/search?q=&limit=` (`src/commands/chat-routes.ts:312`)
  calls `searchThread` (`src/commands/chat.ts:362`). It reads the live file and then each monthly
  archive, newest first, in 256 KB pieces (`chat.ts:338`, `searchFile` at `chat.ts:400`). It stops when
  50 hits are found (`SEARCH_LIMIT`, `src/lib/channels/chat-search.ts:13`). Deletes and edits found on
  the way are applied, so a deleted message is never a hit and an edited one matches its new words.
- Matching rules (`chat-search.ts`): plain words, trimmed, lower case, matched as a substring. Queries
  shorter than 2 characters are not sent (`worthSearching`, `:36`). A file marker matches only the
  file's given name, never its stored path (`searchableText`).
- Page: `src/ui/useChatSearch.ts` debounces typing and steps through hits. A 404 sets status
  `unavailable` (`:34`), and `ChatSearchBar.tsx:16` then says "Search is not available for this agent
  yet." The thread jumps to a hit with the same "bring a message into view" path a quote uses
  (`ChatThread.tsx:232`).
- Access: the member policy lets a member search their own threads only
  (`src/lib/access/member-policy.ts:46`, plus `threadOk` in `chat-routes.ts:305`).

**History tab (one agent, everything).**
- `GET /api/bot/<bot>/history?before=&limit=&q=` (`src/commands/history-routes.ts:4`) reads the
  agent's web threads, its Claude Code transcripts (or the Telegram log for agents on other
  harnesses), newest first, under a 32 MB budget for each request (`PAGE_BUDGET_BYTES`,
  `src/lib/bot/full-history-read.ts:29`). When the budget runs out, the answer says `partial`.
- It needs Full access (`requireFull`, `history-routes.ts:46`). An agent on another computer is
  refused: "open its history on that computer" (`:52`). The search box is `BotHistory.tsx:89`.

**Remote agents.** The chat proxy already has a `search` op (`src/lib/channels/remote-chat-proxy.ts:137`,
`:268`). It cleans the peer's hits to the hit shape (`cleanHits`, `:116`). The peer's route exists too.
A live check between two computers of the same owner returned real hits, so remote one-thread
search works today. "Search is not available for this agent yet" appears when the other computer runs a
release older than the search route and answers 404. One loose end: the routes another computer may
call with the narrower host credential (`CHAT` in `src/lib/access/host-credential.ts:153`) do not list
`GET …/threads/<tid>/search`. The live call got through some other way, which was not traced. Confirm
which path it takes before adding the route to `CHAT`.

**The history index.** `<home>/index/history.db` (`src/lib/channels/history-index.ts`) is SQLite. It
stores where each message line starts and which lines change a message, and no message text: even an
edit's row keeps no text (`:396`). It is a copy that can always be rebuilt (`seeyourai index rebuild`).
A missing, stale or damaged index only makes a read slower (`:8-18`). Backups skip it
(`src/lib/system/backup.ts:33`). The design it comes from, `docs/design/history-at-scale.md`,
lives on its design branch and is not on main.

**Archives.** `thread-roll.ts` moves a thread's live file into `<id>.archive/YYYY-MM.jsonl` once a
month. Any reader lists them with `listSegmentsSync` (`src/lib/core/segments.ts:40`). An archive never
changes after it is written.

**What sits in chat threads.** Web chat, plus messages from outside apps (chatapp and other
connected apps) that are written into a thread with a `source`. Telegram and mail are not in chat
threads; only the History tab reads them.

## 1. What we want

- One search box that searches every thread of an agent. On the Home or Messenger page, the same
  box searches every agent on this computer.
- Results are grouped by agent and thread, newest first. Each shows a snippet with the match marked,
  and a tap opens the thread at that message.
- The time to answer should not keep growing as history grows.
- The files stay the truth. A missing or broken index means a slower answer, never a wrong one.
- Each person sees exactly what they may read today, and nothing more.

## 2. Options

### (A) Scan the files, across all threads, under a budget

Run `searchThread`'s reader over every visible thread, newest thread first. Stop at 50 hits or
a budget (say 64 MB read, or 2 s), and answer `partial: true` plus a cursor to continue.

- **Cost:** small. The reader, the matching rules and the edit/delete handling already exist. You add a
  loop over threads, a budget, and a route.
- **Speed:** grows with history. A rare word in old history is slow, or found only after
  "search older". Several agents together cost the sum.
- **Privacy:** no new copy of anything. Nothing changes on disk.
- **Failure:** honest. A budget hit says "searched back to <date>; search older". A thread that
  cannot be read is skipped and named.

### (B) An FTS5 table in the existing history index

Add `messages_fts(agent, channel, conv, id, ts, body)` to `history.db`, using the `trigram` tokenizer
so a match is a substring, as it is today. The index's own catch-up already reads every message line
(`catchUpNow`, `history-index.ts:355`), so it fills the table as it goes.

- **Text is copied locally.** `history.db` would now hold message text. It already stays on this
  computer, is skipped by backups and is never sent anywhere. That has to stay true and be tested (a
  backup test that fails if `index/` is ever included). Deleting the file deletes the copy, and the
  next rebuild makes it again.
- **What goes in:** `searchableText(text)`: words plus file **names**, never stored paths, and nothing
  from the attachment itself.
- **Deleted messages:** a delete line removes the row. Rebuild reads deletes first (archives
  first, as now), so a deleted message is never put back.
- **Edited messages:** the row's body is replaced with the edited words. The old words stay only in the
  thread file, as they do today.
- **Secrets:** the index holds the same text as the thread file, no more. Masking secrets in the index
  (`lib/core/mask-secrets.ts`) would make search miss what the reader can see in the thread. I
  suggest leaving it unmasked and keeping the database local (open question 3).
- **Answers are checked against the files.** The index only says where to look. A hit's snippet is
  cut from the file's line at its stored offset, and the edit/delete state comes from the thread's
  reader. If they disagree, the file wins and the hit is dropped. The part of a file the index has
  not read yet (after `indexed_to`) is scanned as in (A). So a fresh message is found before the
  index catches up.
- **Cost:** medium. A schema bump (`INDEX_SCHEMA_VERSION` 2 → 3) triggers one rebuild on each
  computer. Disk grows by about the size of the text plus trigrams, roughly 2-3× the message text.
- **Speed:** milliseconds, whatever the history size.
- **Failure:** no database, a damaged one, or a SQLite build without FTS5 falls back to (A) and
  says `partial` when the budget is hit. FTS5 with `trigram` works in `bun:sqlite` on macOS (checked).
  The Linux build of Bun is not checked yet (open question 4).
- **Queries of 2 characters:** `trigram` needs 3. A 2-character query uses (A).

### (C) A separate search database

The same table as (B), in `<home>/index/search.db`.

- **Why:** text and positions live in separate files. You could switch search off by deleting
  one file without slowing reads, and turning text indexing off never touches the position index.
- **Cost:** more than (B). A second catch-up loop over the same files, or one loop writing two
  databases. Two rebuild commands, or a flag. Two things to keep in step on delete and roll.
- **Privacy, failure:** as (B).

## 3. The parts every option shares

**Route.** `GET /api/chat/<bot>/search?q=&before=<cursor>` searches all visible threads of one agent.
`GET /api/chat/search?q=` searches every agent this caller may chat with on this computer. The answer
is `{ hits: [{ bot, thread, threadTitle, id, direction, ts, snippet }], cursor, more, partial }`.
The one-thread route stays as it is.

**UI.** The in-chat bar keeps "this thread" as it is, with a toggle to "all threads" (Messenger's
thread list and the chat page). The Home/Messenger header gets one search box for all agents. Results
are a list grouped by agent → thread. A tap opens the thread and uses the existing jump-to-message
(`ChatThread.tsx:232`), which already loads older pages until the message is in view. A `partial`
answer ends with "Searched back to <date>. Search older".

**Access.** This must match what each caller may read today:
- Full access: every thread of every agent on this computer, except `HIDDEN_THREADS`.
- A member: only their own agents and their own threads (`threadOk`). Filter in the query, not
  after it, so counts and `more` never show that other threads exist. Add the new routes to
  `member-policy.ts` with the same agent check.
- A Chat-only device: chat threads, the same as the one-thread search today. Transcripts, Telegram
  and mail stay History-tab only (Full access).
- Another computer's daemon: only the one-agent route, added to `host-credential.ts` `CHAT`
  next to the one-thread route. Never the all-agents route.

**Remote agents.** Search always runs on the agent's own computer. This computer sends the query
through the proxy and gets back hits: ids, times and 120-character snippets, cleaned by `cleanHits`.
No index and no thread text is copied here. A search across all agents asks each reachable computer
in parallel with a short timeout. A computer that does not answer is listed as "not searched", never
as zero hits. Older peers that answer 404 are listed as "search not available there".

**Telegram, mail.** They are not in chat threads, so this search does not include them. The History tab
keeps covering them for Full access. If a later change writes them into threads, they are covered
with no change here.

## 4. Recommendation

**(B), with (A) as its fallback and as the first step.** The reader and the rules exist. (A) gives
the feature at once, with an honest `partial` answer. (B) then makes it fast without changing any
answer: a hit is always checked against the file. Keeping the text in the one database that is
already local, skipped by backups and rebuildable means there is one catch-up loop, one rebuild
command and one rule ("`index/` never leaves this computer"). (C) costs a second loop for a separation
the owner can get by deleting `history.db`.

### Order of PRs

1. **Confirm the remote gate.** Trace how a remote search gets in. If the host-credential path
   refuses it, add `GET /api/chat/<seg>/threads/<seg>/search` to `CHAT` with a gate test. Otherwise,
   only a test.
2. **Search all threads of one agent, (A).** The `/api/chat/<bot>/search` route with a budget and
   cursor, member filtering, and the "all threads" toggle in the chat search bar with jump-to-message.
   Forwarded through the proxy, and `CHAT` updated.
3. **Search every agent on this computer.** The `/api/chat/search` route and the header box. Remote
   computers are asked in parallel and the results are merged.
4. **FTS5 in the history index, (B).** Schema 3, the trigram table, delete/edit handling, checking hits
   against the files, the fallback to (A), a backup test that `index/` stays out, and a setting to turn
   text indexing off (open question 2).

## 5. Open questions for the owner

1. Do you agree to (B): message text copied into `<home>/index/history.db`, local only, out of
   backups, rebuilt on demand? Or would you rather stop at (A)?
2. Should text indexing be on by default, or off until someone turns it on (with (A) used
   until then)?
3. Should secrets be left unmasked in the index? That way search matches what the thread shows.
   The alternative is masking them, so a search can miss them.
4. Should Linux Bun's SQLite be checked for FTS5 `trigram` before PR 4, with (A) as the
   fallback if it is missing?
5. Where does the all-agents box live: on Home, in the Messenger header, or both?
6. Should a Chat-only device get the all-agents search (over the agents it may chat with), or the
   per-agent search only?
