# Dreaming: the nightly memory pass

An agent that runs for months collects notes that drift: near-duplicates, facts a newer note replaced,
index lines that point nowhere, an index that grows past what is worth loading. Once a night,
seeyourai asks each agent to tidy its own `memory/` folder. This is called **dreaming**. It is a normal
turn in the agent's own session, run with the built-in `memory-consolidation` skill.

All names below are examples (`helperbot`, `demo-host`).

## What a pass does

The agent works on its own `memory/` folder only (one fact per `*.md` file, plus the `MEMORY.md` index).
It never edits another agent's memory or a folder shared between agents.

| Mode | What it does | When |
|---|---|---|
| **nightly** | Incremental and conservative. Looks at notes created or changed in the last few days plus index problems: dedupes near-duplicates, merges clearly overlapping notes into one that cites its sources as `[[slug]]`, fixes the index (adds missing lines, drops lines whose file is gone), corrects a fact it can confirm is stale. It does not hunt for things to delete. | Every night, by default |
| **deep** | A full sweep of the whole memory. Everything nightly does, plus retiring notes that are dead. Only a `reference` or `project` note that is clearly replaced, and whose facts live nowhere else, may be retired. `user` and `feedback` notes are never dropped, only reworded or merged. | Only when asked |

The built-in nightly run is always the nightly mode. To run the deep mode, ask the agent ("deep-clean
your memory"), or make a one-time schedule:

```sh
seeyourai schedules add helperbot memory-deep --at "2030-01-01 03:00" --prompt "run the memory-consolidation skill in deep mode"
```

### The three rails

The skill checks all three before it commits. If any fails it stops, changes nothing more, and reports what
the pass wanted to do.

1. **Never drop more than 25% of the index in one pass.** It counts the `MEMORY.md` lines that link a
   note, before and after. Past a quarter, it restores the index (`git checkout -- memory/MEMORY.md`) and
   reports. It never deletes a note whose content lives nowhere else.
2. **Every index line stays under 200 characters.** An index line is a pointer, not the fact. Before a
   long line is shortened, every detail it holds is moved into the note it links, so nothing is left only
   in the index.
3. **An index file has no frontmatter.** `MEMORY.md` and the topic indexes start with plain text, never a
   `---` block, or an index is read as a fact note and its links are misjudged.

### One commit per pass

A pass that changed something ends with one commit from the agent's folder, for example
`dreaming(nightly): merged 2, reindexed 5`. A pass that changed nothing makes no commit. The memory is in
git, so anything dropped is one `git revert` away, and a bad pass is easy to spot in the log. A nightly
pass stays quiet unless something needs you.

## When it runs

In a window of two hours, 03:00 to 04:59 in the computer's time zone, one minute per agent. An agent's
minute comes from a hash of its name, so it is the same every night, and agents are taken in name order:
if a minute is taken, the next free one is used, so two agents never dream at the same minute. The
machine-wide tick (see [Schedules](SCHEDULES.md#how-it-fires)) types the prompt into the agent's live
session at that minute, the same way as any schedule. As with other schedules, nothing is typed if the
agent's session is not running.

### A quiet night is skipped

Before it types anything, the tick runs a check that ships with seeyourai (a built-in `when:` check, so it
needs no approval from you, and it starts no model, so it costs no tokens). The pass runs only if one of
these is true:

- `memory/` has a commit since the last pass, not counting the `dreaming(...)` commits the pass makes itself;
- the agent's auto-memory inbox has a note newer than the last pass;
- it is Sunday: once a week the pass runs whatever changed.

If the check cannot tell (the agent's folder is not in git, or there is no record of a last pass yet), the
pass runs. A skipped night shows on the Schedules tab as "checked, nothing had changed since the last pass,
so no model was started", the same state a `when:` check that found nothing shows, and the tick log says
`skipped: built-in-dreaming`.

## Who gets it

| Agent | Dreams by default? |
|---|---|
| Has a `memory/` folder | Yes |
| Has no `memory/` folder | No, and it is not listed |
| Is locked down (restricted) | No, unless you turn it on |

There is no schedule file for it: it is part of seeyourai. It is **skipped when an agent has its own
dreaming schedule**, so nothing runs twice. A schedule counts as one only when it is not paused, it
recurs (a `cron:` that is not one date, or a `repeat:` rule; a manual-only or one-time schedule does
not), and it asks for the pass: its name has "dreaming" or "memory consolidation", its text tells the
agent to run the memory-consolidation skill, its first sentence asks for memory consolidation or
dreaming, or its frontmatter says `dreaming: own`. A passing mention further down does not count, and
`dreaming: none` means it never does. When unsure it does not count: a second pass is harmless, a
missing one is silent. The Schedules page says so ("Skipped: this
agent's own schedule ... already consolidates its memory").

## Turning it off, or on

The order is: the agent's own setting, then the computer's default, then the built-in rule above.

- **For every agent on this computer.** In the dashboard, under **Computers → Defaults for every agent**,
  use the "Nightly memory pass (dreaming)" switch. It is kept as `DEFAULT_DREAMING` (`on` or `off`) in
  `<seeyourai home>/config`. Not set means the built-in rule.
- **For one agent.** Set `BOT_DREAMING` to `off` (or `on`, which is how a locked-down agent is opted in):

  ```sh
  seeyourai agent config helperbot set BOT_DREAMING=off
  seeyourai agent config helperbot unset BOT_DREAMING   # follow the computer's default again
  ```

- **Reading the day.** `BOT_DREAM_READ` (`on` or `off`, default `on` whenever the nightly pass is on) decides
  whether the read runs first. `seeyourai dream <agent> --read --dry-run` shows what a read would keep and saves
  nothing. Each night at the agent's dreaming minute, the read (`seeyourai dream <agent> --read`)
  runs on its own, even when no memory file changed. A line may name
  one of the agent's `memory/index-<topic>.md` topics, and its note is then listed there; with none it goes in
  `memory/index-learned.md`, or in `memory/MEMORY.md` for an agent with no topic index (the read tells the model what each topic holds, from the line of
  `memory/MEMORY.md` that mentions its index file, else from that file's first heading). With `off`, only the memory pass runs and it writes the dream marker itself.

  ```sh
  seeyourai agent config helperbot set BOT_DREAM_READ=off
  ```

An agent's own `BOT_DREAMING` wins over the computer's default. The agent's page on the Schedules tab
(the built-in entry) shows which of these applies and has the same wording.

## Where it shows

- **The Schedules page** lists the nightly pass for each agent that keeps a memory folder, as
  "Nightly memory tidy-up" (`built-in-dreaming`), with its time, next runs, and the line that says why it is on, off or skipped.
  It is read-only, because there is no file to edit.
- **Did they run?** Its runs are tracked like any schedule's (see
  [Did they run?](SCHEDULES.md#did-they-run)): ran, no reply, error, or missed. A night from before the
  pass was first switched on for an agent is never counted as missed.
- **Failures** are written to the tick log as `schedule built-in-dreaming FAILED: <reason>` (or
  `built-in dreaming failed: ...` if the check itself broke), and show as an error on the run list.
- **The result** is the git history of the agent's folder (the `dreaming(...)` commits) and, if there
  was something for you, the agent's own message.

`seeyourai dream <agent> --dry-run` shows what a night's pass would read since its last marker, counted per source (web chats, Telegram, mail, job reports, the board), with no model call; `--backfill` reads all history.

Two things come from the agent's own Claude Code session transcripts. When the agent keeps no Telegram history (no chat log, no history files), its inbound Telegram messages are read from the transcript, with the same trust as always: only a message in the owner's own private chat counts as the owner's, and a group never does; if a chat log exists, it is used and the transcript lines are skipped. And a `session` source records what the agent did: one short line per tool call (the tool, a Bash command cut to about 300 characters or a file path, ok or failed), grouped into windows of work and read once the window has been quiet for 30 minutes. Tool results and file contents are never read, and anything shaped like a token, key, `KEY=value` assignment or bearer header is masked first. Session items are never the owner's, so what comes from them is always held for review.

![The built-in nightly memory pass on the Schedules page, on, failed, skipped and off](media/schedule-builtin-phone.webp)

## Experience becomes skills

A memory note is loaded by the agent, but a helper it hands work to (a job, a sub-agent) often never sees it. And
when an agent keeps doing the same kind of task (building levels for a game, writing release notes, testing a page),
the way it does it is worth writing down once. A how-to like that belongs in a **skill**: a `SKILL.md` that says when
to use it, which any helper can load.

So at the end of each night's read, the dream looks for that, and proposes at most **one** skill. It has two signals.

**Repeated work comes first.** The dream looks at what the agent actually did lately:

- **its jobs**: every job it sent, or that carries its brain, still kept in the jobs folder (about the last 30 days).
  From each it takes the title (the brief's first line, without a card id), the start of the brief, the folders its
  commits touched (from the change summary, never the contents), and the start of what the job reported back;
- **its own session work**: the windows of work the dream already reads each night (see above: one short line per
  tool call). As it reads them, the dream keeps one line per window in its data folder
  (`dream/work-log.jsonl`, about the last 45 days): the files the window worked on and the steps. Transcripts are
  never read again for this.

A job's topic words come from its title; a session window's from the names of the files it worked on. Two pieces
of work are the same kind of task when they share a topic word and are also tied: another topic word, a word from the
start of their briefs, or a folder they both touched. Words every brief repeats do not count. It is **repeated** work
only when it happened on **three or more separate days**: three jobs sent the same afternoon are one piece of work,
and a one-off task never counts.

**Notes are the second signal.** When there is no repeated work to learn from, the dream looks at the notes:

1. **It finds a craft topic without a model.** It reads each note's file name, title and description (not the body).
   A word that three or more notes share is a candidate topic, if each of those notes is tied to at least two of the
   others: they share a second word, one links another with `[[slug]]`, they are listed in the same `index-<topic>.md`,
   or they keep being pasted into the agent's job briefs. Small, general words ("always", "agent", "the") do not count,
   and neither does a word in more than one note in ten (once there are 30 notes), such as the project's own name. Two
   notes are enough when both keep turning up in job briefs. Only notes about how to work are read: not notes about you
   (type `user`) or the state of a project (type `project`, or a name that starts with `decision-`, `direction-`,
   `vision-`, `plan-`, `project-` or `research-`).

When both signals point at work to turn into a skill, the repeated work wins, and the notes on the same work go with
it. Then, whichever it found:

1. **It skips what is already handled.** A topic one of the agent's own skills already covers (by its name or its
   description) is skipped, and so is one the dream proposed before, whether you accepted it, it still waits, or you
   declined it. A restart handoff and notes marked `private: true` are never used.
2. **It asks the model once** to write the skill: a name, a "Use when..." line, then the steps. For repeated work, the
   model is shown each time the task was done (its day, the brief and what came back, or the session's steps) and the
   related notes, and each step cites the day it comes from or the note as `[[slug]]`; the skill ends with the days it
   was made from. The words only find candidates; the model makes the last call, and if it says the examples are
   different tasks that only share a word, or the notes are facts about a subject rather than one kind of work, that
   topic is not asked about again.
3. **It proposes; you decide.** The skill waits in **Memory & learning** labelled **New skill proposed**, with its name
   and when to use it. Its reason says where it came from: for repeated work, "you did this 4 times: 12-03, 12-06,
   12-09 and 12-12" with the topic and any notes; for notes, the notes it came from. Read all of it, then **Accept**
   (it is written to the agent's `.agents/skills/<name>/SKILL.md`) or **Decline**. A proposed skill is never saved on
   its own, even with `BOT_LEARN_AUTO` on. The Activity feed and the Tasks timeline show the same "New skill proposed"
   line.

Only one skill can wait at a time: while one waits, the dream proposes no other. `seeyourai dream <agent> --read`
prints `skill proposed: <name>` when it made one. The dream keeps the list of topics it has proposed in its own data
folder (`dream/skill-proposals.json`), so a declined one stays declined after the change queue forgets it.

## brain-tidy and brain-check

Dreaming keeps the memory tidy from the inside. Two related tools check and fix the size of what an
agent reads at the start of every session:

- `seeyourai agent brain-check [agent]` measures it. Its memory findings are: the whole start-of-session
  load over 50 KB (aim for about 20 KB); a `MEMORY.md` over 200 lines or 25 KB (Claude Code reads only
  that much, or all of it if it is `@`-imported); index lines over 300 characters; index lines that
  link to a note that does not exist; notes missing from the index; and notes with no frontmatter.
  Files marked "Generated by seeyourai" are never flagged.
  It also warns when an instruction, skill or schedule names a backticked file or `seeyourai` command that is gone, and
  says which line it read (`[line 12]`). Two cases are not judged as gone: a path the same sentence or list item puts
  on another computer this install knows (or says is "on the other computer"), which this disk cannot see; and a path
  inside the seeyourai home that the same sentence says a command makes later ("the default ledger for `--record`",
  "is made by the first run"), which is shown as a note on the command line and left out of the dashboard's warnings.
  A path is also called gone only with evidence: if the agent's folder is in git and its history never had that path
  (it may belong to another repo or computer), it is shown as that same kind of note. With no git repo, a shallow
  history or a git error, the warning stays.
- The built-in **brain-tidy** skill acts on those findings. Ask an agent to "tidy your brain", or run it
  when `brain-check` warns. It shortens index lines by moving each detail into the note first, marks
  stale notes as stale, adds missing index lines and frontmatter, and makes one commit.

Dreaming merges and reindexes a little every night; `brain-tidy` is the on-demand pass when `brain-check`
warns. See [Your brain](BRAIN.md) for what lives in `memory/`.

Dreaming is also not the [talk journal](talk-journal.md), which the harness writes from conversations
and which never reads or changes an agent's own notes.

## What a night reads, and what it saves

**It ends caught up.** It reads what you wrote first, then the agent's own day, then the rest. When there is more than one night reads (`BOT_DREAM_MAX_CHUNKS`), it takes the newest of each, and what is older is skipped for good: the log says how many of which kind. A read that stops half way loses nothing: the next one reads what was not read, and nothing twice. A full review list never keeps your own words out. (`--backfill` reads all history instead, oldest first, over as many runs as it takes; run them one after the other, because a night in between skips older messages in a chat that has new ones.)

**A note is checked before it saves itself.** At the end, all the lines from your own words go once more through a model with no tools, each beside the messages it cites and the agent's closest notes. A line is dropped when a note already says it, when the messages do not say it (a question is not a wish), when something newer replaced it, or when it mattered only that day. At most 5 a night are saved. If the check fails, none is, the run says so, and the lines wait for the next run. Open work is not saved: that is what the board is for. `seeyourai dream <agent> --read` and the dream log say how many lines were dropped and why.

Lines from your own chat that pass are saved on their own and shown in **Day by day** with a **Flag** button to take one back; the other lines are held apart from the memory, and ask nothing of you:

- **From the agent's own day** (its replies where only you write, and what its own session wrote on its board): the agent keeps or drops these itself, with `seeyourai brain changes sort`. The built-in nightly prompt asks it to; an agent with a nightly schedule of its own does it only if that schedule says so. The read runs beside the prompt, so a night's notes may be sorted at a later one; a night when nothing in the memory changed has no prompt, except the weekly pass on Sunday. At most 5 wait to be sorted: a newer one takes the place of the oldest. It may keep at most 5 a day, together with the notes from its own jobs, and only short new notes.
- **From anything else** (mail, other people, other agents, jobs, its session record): the agent cannot keep these. They stand in one closed line on the Memory tab and are deleted after 14 days, or sooner when newer ones need the place. You can open the line and keep one.

What the agent kept or dropped shows in the feed on Home, with who decided and where the note came from. One it kept has **Undo** there. New rules and skills from the nightly read always wait for you. [What counts as its own day](design/dreaming-reads-the-day.md#2-the-read-the-day-step) is decided from records, never from what a text says.

`BOT_LEARN_AUTO=off` turns the automatic saving off (see [Brain](BRAIN.md#automatic-by-default-with-a-log-and-flag)).
