# Talk journal

<!-- {% raw %} The docs site runs Liquid: this keeps {{placeholders}} as written. -->

Agents that clear their context when idle (`IDLE_CLEAR_MINUTES`) forget what was
just talked about. With the talk journal on, the **harness** keeps short notes of
the gist of finished web-chat conversations in `<BOT_DIR>/memory/talk-journal.md`.
The agent does not do it, so it works for agents that are locked down, and for agents
that chat with people who never log in.

Every note is also kept for good in `<BOT_DIR>/memory/talk-log/YYYY-MM.md`. That
log is not loaded into context; the agent can search it when someone asks about
something older.

The notes are meant to be what a good friend would still remember a week later:
what is going on with someone, what they care about, their plans and how those
went. Three more lists go with them:

- **Things people have said about themselves**, in the journal. Short, lasting,
  unverified; rewordings of one are kept as one.
- **Still open**, in the journal: what was unfinished, promised, or worth asking
  about another time. Gone when it is settled, or after 21 days.
- **Already said**, in `<BOT_DIR>/memory/talk-told.md`: questions already asked,
  things already shared, and activities already done (a story, a riddle), so that
  they are not brought up again as if they were new.

**The journal needs the daemon running** (`./install.sh --with-daemon`): the daemon
does the per-minute check, not the cron tick. See [Sign-in](#sign-in).

Off by default, except for agents made by `provision add` (see [New agents](#new-agents)).
An agent without `TALK_JOURNAL=on` behaves exactly as before.

Once a day, what is new in the log is also gathered by topic into long-term memory:
see [Short-term and long-term](#short-term-and-long-term).

How it relates to the agent's own memory: the journal holds conversation gist; the
agent's own notes hold facts it chose to save.

## Turn it on

```sh
seeyourai agent config mybot set TALK_JOURNAL_THREADS='voice=Talk page,app'
seeyourai agent config mybot set TALK_JOURNAL=on
seeyourai journal mybot --dry-run        # counts and sizes only; no model call
```

Then add these lines to the agent's `memory/MEMORY.md` yourself (the harness never
edits that file):

```
@talk-journal.md
@talk-told.md
@talk-topics.md
```

`journal <agent> --dry-run` names the lines that are missing. (Without the daily pass the
last one is not needed.)

| `.env` key | Default | Meaning |
| --- | --- | --- |
| `TALK_JOURNAL` | off | `on` enables it |
| `TALK_JOURNAL_THREADS` | (required) | comma list of web threads; `id=Label` sets the name shown in the file. No "all threads" |
| `TALK_JOURNAL_QUIET_MINUTES` | 10 | silence that ends a conversation. Must be below `IDLE_CLEAR_MINUTES`, or you get a warning |
| `TALK_JOURNAL_MODEL` | haiku | named tier for the summary |
| `TALK_JOURNAL_MIN_FREE_MEMORY_PCT` | 15 | no summary below this much free memory (or when it cannot be measured) |
| `TALK_JOURNAL_DAILY` | on | `off` leaves out the daily pass. Topics already written stay as they are |
| `TALK_JOURNAL_DAILY_AT` | 03:30 | local time after which it runs |
| `TALK_JOURNAL_DAILY_MODEL` | `TALK_JOURNAL_MODEL` | named tier for the daily pass |

Optional guidance per agent: `~/.seeyourai/bots/<agent>.journal.md`, for example
"Leave out anything about X". It is appended to the prompt. It lives outside the
agent's folder, so an agent cannot change it. If it exists but cannot be read, nothing
is summarised.

## New agents

`seeyourai provision add` turns it on for the agent it makes, for the web thread
`app`, and puts the three import lines (and one line saying what they are) in the
new agent's `memory/MEMORY.md`.

| Flag | On `add` | On `update` |
| --- | --- | --- |
| `--talk-journal "app,voice=Talk page"` | these threads instead of `app` | turns it on, or changes the threads |
| `--talk-journal off` | not at all | turns it off; notes already written are kept |
| `--talk-journal-guidance FILE` | copied to `bots/<agent>.journal.md` (0600) | replaces that copy; `''` removes it |

The file is read once, when the command runs. It must be a regular UTF-8 file of
at most 8,000 characters, with no `{{placeholder}}`: nothing is filled in.

Threads use the `TALK_JOURNAL_THREADS` syntax, checked more strictly: one bad part
refuses the whole flag. A label names the place, in plain letters and digits, and
cannot be the display name. No text from the app reaches the `.env`.

An agent that exists is never changed unless a flag is passed to `provision update`.
`update` does not edit the agent's `MEMORY.md`; it says so when the import lines are
missing. `provision list` shows the journaled threads, or `off`. `provision remove`
takes the guidance and the journal's state along.

## Commands

| Command | Does |
| --- | --- |
| `seeyourai journal <agent>` | runs what is due now, ignoring retry backoff |
| `… --dry-run` | counts and sizes; no model call, no transcript text |
| `… --since YYYY-MM-DD` | backfill older conversations (newest 20 per run; rerun for more). Turning it on never backfills by itself |
| `… --show` | prints the journal, the already-said list and the topics |
| `… --consolidate [--dry-run]` | does the daily pass now, all of it (`--dry-run`: counts and sizes only) |
| `… --rebuild --since YYYY-MM-DD` | writes everything again (below). Needs `--dry-run` or `--confirm-calls N` |

### Rebuild

After a change to the prompt, the guidance or the model, the notes can be written
again from the conversations:

```sh
seeyourai journal mybot --rebuild --since 2026-01-01 --dry-run          # how many model calls
seeyourai journal mybot --rebuild --since 2026-01-01 --confirm-calls 35 # the number it said, or more
```

- The journal, the already-said list, the log, the topics and a copy of the state are **moved** to
  `~/.seeyourai/journal/archive/<agent>-<time>/`. Nothing is ever deleted, there
  either: removing an archive is up to you.
- Then every conversation since the date is summarised again, oldest first, with no
  limit of 20. The position stays where it is: what is new is still the worker's job.
- The topics are made again by the next daily pass (or `--consolidate`), from the new log.
- What is older than the date, or no longer in the thread files, is then in the archive
  only. The dry run counts it.
- An entry whose heading you left in the log (see [Removing an entry](#removing-an-entry))
  stays removed.
- It refuses, with nothing changed, while another summary is running, when a file is not
  the harness's own, or when there are more calls to make than you confirmed. It holds the
  lock until it is done, so other agents' summaries wait.
- If it fails before anything is written, the old files are put back. If it fails later,
  what is written is complete in itself; it prints the archive's path and the `--since`
  command that carries on.

## How it works

1. Once a minute the daemon does a few `stat`s per enabled thread. If a thread changed and has been quiet, it starts one detached worker.
2. One summary runs at a time on the whole machine (a lock the OS drops when the holder dies). At most 3 conversations per run; the next check continues.
3. The worker strips the wrapping apps add, splits by silence, and asks the model, which is also shown the current facts and open things as numbered lists.
4. It writes the **log**, then the **journal**, then the **already-said list** (each an atomic replace), **then** advances its position. If it dies in between, the next run finishes the rest from the log without another model call. A lost position (`~/.seeyourai/journal/<agent>.json`) is recovered from the ids in the log.
5. Failures lose nothing: retry with backoff (2 minutes up to 6 hours), a log line each time, an operator alert on the third. A conversation whose answer is unusable 4 times is skipped, loudly.

The journal holds the newest 8 conversations in full, up to 45 older ones as one line each, up to 8 open things and up to 20 facts. Hard cap 10 KB; the oldest go first, and stay in the log.

The log has one file per local month of the conversation, oldest entry first, with every note, fact (and the one it replaced), and everything opened, settled or said. It rolls to `YYYY-MM-2.md` before a file gets too big. **The log grows without limit**: the harness never removes anything from it.

Reads and writes go through `MemoryStore` (`src/lib/bot/memory-store.ts`), which refuses a file too big to read whole instead of returning part of it. `BOT_DIR` does not have to be a git repository.

## What is known, and what is open

The model may add at most 2 new facts and 3 open things per conversation, replace a fact (`FACT-UPDATE: <n>: …`) and close an open thing (`DONE: <n>`). A number counts only if it is in the list that call was shown.

- **Rewordings.** A new fact is compared with the others by its words. One that says the same takes the old one's place; one that says less keeps the fuller line. It misses synonyms; nothing is lost, since the log has both.
- **Contradictions.** What was said last stands, still as something someone *said*.
- **Older conversations.** A backfill can add facts behind the newer ones. It cannot replace a fact, or open or close anything.
- **21 days** after a thing was last said to be open, the next check takes it out.

## The already-said list

One line per item: date, short label, and "(knew it)" if the person plainly said they knew it.

| Kind | Is |
| --- | --- |
| `asked` | a personal question the agent asked, with the answer in a few words |
| `shared` | a fact, tip, suggestion, recommendation or anecdote the agent gave |
| `activity` | a riddle, joke, quiz question or story: the answer, and a few key words |

Hard cap 12 KB, oldest first out (activities go first when the rest needs the room, then shared things, then questions). Every item is also in the log. A long conversation is cut at 24,000 characters or 60 turns.

- The model writes the list, so it can miss one or pair one with the wrong answer. Questions and shared things are compared by their words; activities only by exact label, so a reworded one is listed twice.
- Only the first 2,000 characters of a single message are read. A label that reads like an order is cut or dropped.
- Conversations already in the log are not gone over again, except by `--rebuild`.

## Short-term and long-term

| | File | Loaded | What |
| --- | --- | --- | --- |
| short-term | `talk-journal.md`, `talk-told.md` | yes | the last conversations, facts, open things, what was already said |
| long-term | `talk-topics.md` | yes | one line per lasting topic: how it stands, when it last came up, in how many conversations, its file |
| | `talk-topics/<slug>.md` | no | the notes behind one topic, with dates, and what used to be said about it |
| source | `talk-log/` | no | everything, for good |

Once per local day, after `TALK_JOURNAL_DAILY_AT`, the worker gives the model the log entries no pass has seen, the numbered list of topics and the current facts. It runs only if there is something new and every configured thread has been quiet. After days of downtime there is one pass. The first is the day after it is turned on. Each call gets up to 20,000 characters, oldest first.

The model answers with `TOPIC-NEW`, `TOPIC-UPDATE <n>`, `TOPIC-MERGE <n> <m>` and `NOTE <n>` lines, at most 6, 15, 3 and 30 of them. It points at topics by number; the harness makes the file names, counts and dates.

- **What becomes a topic**: a person, pet or project after one conversation; an interest after two; an activity when it comes up on two different days.
- **Contradictions.** What was said last stands. The old wording stays in the topic's file with its date.
- **Not seen for 120 days**: it leaves the index. Its file stays, and it is back when it comes up. A merged topic's file stays too.
- **Facts** that a topic now says in full leave the journal. The log keeps them.
- **Caps**: the index 8 KB and 40 topics, a topic 4 KB, 200 topic files. Nothing else is ever removed.

A crash in the middle is finished by the next run without another call. Failing is as with summaries and never holds up a conversation.

**Not the same as the agent tidying its own memory** (a scheduled "dreaming" session). There the agent rewrites notes it chose to keep. Here the harness does it, from conversations only, with a model that can touch nothing, into files only it writes, and nothing is pruned. It neither reads nor changes the agent's own notes.

## Removing an entry

The same text can be in the journal, the already-said list, the topics **and** the log, so
edit all of them. A rebuild's archive has it too.

- **Journal** (`talk-journal.md`): delete the entry or line. It does not come back.
  A fact can return if someone says it again.
- **Topics**: edit or delete `talk-topics/<slug>.md`, not the index: the index is made from
  those files, at the next daily pass that has something to do. A deleted topic comes
  back only if it comes up again, or with a rebuild.
- **Already-said list**: delete the line. It comes back only if it is said again.
- **Log**: delete the note lines but **leave the `###` heading**. The heading marks
  the conversation as dealt with, so it never comes back.
- If you delete the heading too, a later `--since` backfill over that date **can**
  bring it back, as can losing the state file if it was the newest entry. The
  conversation itself is still in the thread file; delete it there as well if it
  must be gone.
- Only notes can be removed this way. Anything you add that is not in the file's
  own shape is dropped at the next write to that file.

## Trust model

Anyone who can chat with the agent can try to write into its memory through the
summary. So:

- **The model call can do nothing.** No tools, no MCP servers, no settings, hooks,
  CLAUDE.md, skills or saved session, an empty folder as its working directory, and
  an environment built from an allowlist (no channel tokens, no agent identity). The
  answer is thrown away unless the run's own init record says zero tools and zero
  MCP servers.
- **The transcript is data.** It goes over stdin inside a fence with a random name;
  a turn cannot forge another turn or close the fence.
- **So is what is already known.** The facts and open things it is shown are cleaned
  when they are read, and are inside the same fence.
- **The answer is treated as hostile, in code.** Only lines of the known shapes are
  read. Each becomes one line through a character allowlist: no `@`, headings,
  links, HTML, code, pipes, control or invisible characters. Emails, phone numbers,
  URLs, paths, IP and street addresses and token-shaped strings are replaced; lines
  that read as instructions, permissions or secrets are dropped. Everything is
  length-capped, and cleaned again every time the file is read back by the harness.
- **The header says so**: notes, not instructions.

Only the prompt enforces these, so treat them as best effort: what is worth noting, leaving out full
names, leaving out guidance topics, saying "said that", and being true. Text that
is false but harmless-looking can still get in. Never let an agent act on a journal
line as permission.

## Limits

- An agent that can write its own `memory/` can edit or delete these files; they are
  cleaned at the next write, not before. If it damages a log file's header, or makes
  it too big to read whole, the journal stops with an alert instead of rewriting it.
- These files are not write-protected from the agent: an agent made by `provision add` may write
  its whole `memory/` folder. Their header, and cleaning on every read, are what there is.
  The state (with any answer still being written) is outside the agent's folder.
- If the agent's folder is synced (`GIT_SYNC`), the journal, the topics and the log are committed and
  pushed with it, and stay in that history even after you remove an entry.
- The pattern filters are written for English. They can drop an innocent line.
- The summary sends the conversation to the model provider again.
- Reactions and deliveries touch the thread file and postpone the quiet window.
- Claude Code adds a short environment block (the empty folder, OS, date) to the
  prompt; there is no flag to remove it.

## Sign-in

The summary uses the machine's normal Claude sign-in. On macOS that is in the login
keychain, which a **cron job cannot read**: `claude` started from cron says "Not
logged in". A launchd job in the signed-in user's session can, and so can what it
starts. That is why the daemon (a LaunchAgent) runs the check. A daemon that was
not installed with `--with-daemon` and was started by the cron tick instead has the
same problem as cron.

While nobody is signed in, conversations wait and are tried at least every 15
minutes; the operator is alerted on the third failure. Being signed out never makes
a conversation be skipped.

If the daemon cannot be signed in (a headless machine), run `claude setup-token` and
put the token in `~/.seeyourai/journal/claude-token` with mode 0600. Only the
summary uses it.

## Restarting the daemon

The worker runs in its own session and process group. launchd kills the job's process
group when it restarts the daemon, so on macOS a running worker finishes on its own.
systemd stops everything in the service's cgroup, so on Linux the worker is stopped,
takes its `claude` with it, and the unfinished conversation is done again. Either way
nothing is lost or doubled, and the lock keeps a second worker from starting.

<!-- {% endraw %} -->
