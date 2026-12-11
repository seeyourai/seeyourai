# One brain, many instances

An agent can work in several places at once: helpers inside its own session, one-off jobs on a worker, and longer-lived copies you can talk to. This page is the one picture of how that work is split up, how the results come back, and how every copy shares one brain without stepping on the others.

> **Today and coming next.** Each part below is marked **Works today**, **In review** (built on a branch, not merged yet) or **Coming next** (being built, or only designed). The [status table](#what-exists-today-and-what-is-coming) at the end is the honest list.

## The words

| Word | Meaning |
|---|---|
| **Agent** | One of your long-lived assistants: a name, instructions, memory, skills, schedules and a board. |
| **Brain** | Everything an agent knows and is, kept as plain files in a git repository. Some agents also share a **shared tier** of notes and skills. |
| **Primary** | The agent's one main session, on the computer that runs seeyourai. Only the primary changes the brain. |
| **Copy** | Anything else that does the agent's work: a sub-agent, a job, or a live instance. The kinds are in the [table below](#the-kinds-of-copies). |
| **Worker** | Another of your computers, enrolled to run jobs for this one. See [Workers](WORKERS.md). |
| **Snapshot** | What a copy can see of the brain: the brain as it was when the copy started. |
| **Change** | One proposed edit to one part of the brain: one note, or one skill. |
| **Queue** | The list of changes waiting for the primary, in the order they arrived. |

## How work fans out

```mermaid
flowchart TB
  You(("You"))
  P["helperbot, the primary"]
  S["Sub-agents<br/>inside its session"]
  J["Jobs<br/>on a worker"]
  L["Live instances<br/>(coming next)"]
  R["Back to the primary<br/>results, questions,<br/>notes, reports"]
  Q[("Change queue<br/>(in review)")]
  D{"The primary<br/>accepts or declines"}
  Brain[("helperbot's brain<br/>files in git")]
  You -->|"asks"| P
  P --> S & J & L
  You -.->|"talks to"| L
  S & J & L --> R
  J & L -->|"propose a note or skill"| Q
  Q -->|"one at a time"| D
  D -->|"writes one file"| Brain
```

- You talk to the primary. The primary splits the work and reads every result.
- **Sub-agents** run inside the primary's own session and hand their result straight back.
- **Jobs** run on a worker (or on this computer) from a snapshot, and report back when they end.
- **Live instances** stay up so you can talk to them while they work.
- No copy writes the brain. What a copy wants kept goes through the **change queue**, and only the primary writes it.

## The kinds of copies

| | Sub-agent | Job | Live instance | True clone |
|---|---|---|---|---|
| **Status** | Works today | Works today | Coming next | Not designed yet |
| **Lifetime** | One task, inside one turn | One task, then the job ends | Until you or the agent end it | Long-lived |
| **Where it runs** | Inside the primary's session | A [worker](WORKERS.md), or this computer | This computer, in its own terminal session | Anywhere |
| **Can you talk to it?** | No. It reports to the primary | No. It can **ask** the primary and wait for the answer | Yes: its own thread, its pane, or its mail address | Yes |
| **What it can write** | What the primary's session allows | Its own empty job folder. Never the brain | Its work folders. Never the brain | The brain, through a brain API |
| **Who starts it** | The primary, during a task | The agent or you: `seeyourai job run` | The agent or you: `seeyourai instance start` | Not decided |

### Sub-agent (works today)

A helper the primary starts inside its own session, for a search, a test run, a check, or a piece of a build. It sees what the session sees, does one task and returns its result to the primary. It has no link to the brain of its own. This is a feature of the agent's tool (for example, Claude Code's sub-agents), and seeyourai adds nothing to it.

### Job (works today)

A scrubbed copy run as a one-off: `seeyourai job run --on demo-linux "run the tests and report failures"`. It starts in a fresh, empty folder with a small **agent package** (instructions, skills, the card, chosen notes). It cannot read the worker's private places, and its folder is deleted when it ends. While it runs it has five job tools: `ask` (blocks until the agent or you answer), `propose` (a note or skill), `note` and `link` (on its card), and `done` (the report). The details are in [Workers](WORKERS.md#questions-proposals-and-the-end-the-job-tools).

### Live instance (coming next)

A second running session of the same agent, started for one task, that you can **talk to while it works**. It is being built now and is not on `main`. In its first step:

- Each gets an id `i-<hex>`, a mail address `<agent>+i-<hex>`, a dashboard thread of the same name, a card on the agent's board, and its own terminal session you can attach to.
- It starts in the agent's folder with the agent's model and permission flags, but **without** its channels: a copy never reads the agent's Telegram or mail.
- It is told it is a copy and must not write the brain. It uses the same tools as a job: `ask`, `propose`, `note`, `link`, `done`.
- You can type to it in its pane or from the agent's page, or mail it. The agent's page lists its live instances, with an End button.
- **Not a sandbox yet.** "Do not write the brain" is an instruction it is given, not a wall. Use it for work you would trust the agent itself with.

### True clone (not designed yet)

A copy that shares one **live** brain with the primary: it reads the newest state, writes through a brain API, and hears when something changes. Nothing of this is designed yet. Until it is, every copy works from a snapshot.

## Workers

A worker is another of your computers, enrolled to run jobs for this one: `seeyourai worker invite` on the primary, `seeyourai worker join` on the worker. It dials out to the primary and asks for work, so nothing on it has to be reachable. **Works today.**

- **The primary manages its workers.** From the primary you can see a worker's version and hardware, update it, restart it, and stop or start agents on it (`seeyourai worker info | update | restart | agent`).
- **`main` is the one truth.** The brain's `main`, and a project's `main`, change only through the primary. A copy never pushes to `main`. When work needs to come back as code, it comes back as a **branch**, and the primary checks it and merges it.
- **Today** a job has no git credentials of its own, and its folder is deleted when it ends. What comes back is its output, its notes and its links. A job that pushes its work to a branch is **coming next**.

The whole reference is in [Workers](WORKERS.md).

## The rule: only the primary writes the brain

A copy reads its snapshot. It never writes a brain file. When it has something worth keeping, it does one of four things:

| Verb | What it is | Where it goes |
|---|---|---|
| **ask** | A question it cannot go on without | To the agent as mail, and on the card. The copy waits for the answer |
| **propose** | One note or one skill for the brain | Today: to the agent as mail. In review: a change in the queue |
| **note** | Progress worth seeing | On its card |
| **report** | What it did, when it ends (`done`) | On its card and to the agent |

If you have used git, you already know this shape:

| Git | Here |
|---|---|
| `main` | the brain |
| maintainer | the primary |
| fork | starting a copy |
| pull request | a change |
| merge | the primary accepts, and one file is written |
| merge conflict | a stale change |
| merge queue | the queue |
| outside contributor | someone or something that is not a copy, such as a chat message |

## The change queue (in review)

> **In review.** The change queue is built on a branch and is not merged yet. Today a job's `propose` reaches the agent as mail, quoted as data, and the agent decides what to do with it.

When a job proposes, the proposal becomes a **change record** with an id `c-<hex>`. It is kept in the agent's data folder, not in the brain. It holds:

- the kind (`note` or `skill`), a name, the content, and an op: `add`, `replace`, or `archive` (skills only);
- `base`: the brain's git commit when the job started, or `unknown`;
- the source, `job:<id>`, and the worker it ran on. **These come from the job's own record, never from the text it sent**, because text can claim to be anyone;
- a state: `queued`, `accepted`, `declined` or `stale`.

Up to 50 changes wait per agent. The agent (or you) works through them:

```sh
seeyourai brain changes list [--agent helperbot] [--state queued]
seeyourai brain changes show c-1a2b3c4d
seeyourai brain changes accept c-1a2b3c4d [--force]
seeyourai brain changes decline c-1a2b3c4d --reason "we already have this note"
```

```mermaid
sequenceDiagram
  participant J as Job
  participant Q as Queue
  participant P as Primary
  participant F as Brain files
  participant S as Sync
  J->>Q: propose a note, with the brain commit it started from
  Q->>P: next in line
  P->>P: has that file changed since then?
  alt unchanged, and accepted
    P->>F: write one file, source stamped
    S->>F: commit and push
  else declined
    P-->>J: declined, with a reason
  else stale, the file moved
    P->>P: accept refused as stale
    P-->>J: declined, with a reason, so it can try again
  end
```

1. **Accept** writes exactly one file. The path is built from the kind and the name, never from a path in the content: a note goes to `memory/<name>.md`, a skill to `.agents/skills/<name>/SKILL.md`. The front matter is rewritten and stamped with the source (`source: job:<id>` for a note, `origin: instance` and `from: job:<id>` for a skill).
2. **Archive** moves a skill to `.agents/skills-archived/<name>`. Nothing is deleted.
3. **Accept does not commit.** The brain's own [sync](SYNC.md) commits and pushes it like any other edit.
4. **Stale.** If the file changed in git since `base`, or has edits not yet committed, accept refuses with `stale: changed since <base>`. Only you, signed in at a terminal, can `--force` it.
5. **Decline** needs a reason. A job still running gets it with the result of its next tool call. A job that has ended gets it on its card.
6. A job that tries these commands is refused. They are for the agent and for you.

## Memory

- **The primary is the only writer.** Copies read memory from their snapshot, and propose notes through the queue.
- **Where a note came from is stamped by the server**, from its records: the job id and the worker. Never from the note's text. *(In review, with the queue.)*
- **Claude Code's own notes** arrive in a separate memory inbox for each agent, outside the brain. The daemon announces each one, and the agent reads it as untrusted data, then folds it into the brain, drops it, or asks you. *(Works today; see [Using seeyourai](USING.md).)*
- **Nightly tidy.** A scheduled session in which the primary reads its own notes, merges duplicates, corrects stale facts and drops dead ones. Git is the undo. It runs as an ordinary [schedule](SCHEDULES.md) with a memory-tidy skill you give the agent. *(Works today as a schedule you set up. No such skill ships with seeyourai yet.)*
- **Notes from untrusted sources are kept but not loaded.** A note learned from a chat, mail or a web page would be stored and shown to the primary, but not loaded into the agent's context until you or the primary promote it. *(Coming next.)*

## Skills that write, tidy and clean themselves

A skill is a note to the agent's future self about how to do a kind of job. The goal is a set of skills that grows from real work and does not rot.

**Where skills come from (works today).** An agent loads skills from six places: built-in, its own brain, a shared tier, your user folder, skills synced from your account, and plugins. `seeyourai skills list --bot helperbot` shows which skill came from where.

**Which skills get used (in review).** For a Claude Code agent, the dashboard counts skill use from the agent's transcripts every 10 minutes, with no model and nothing per turn. A `Skill` tool call counts, and so does reading a skill's `SKILL.md`. Counts are kept by day in the agent's data folder, because transcripts are deleted after about 30 days. Each skill then shows when it was last used and how often in the last 30 days. Codex, Grok and Antigravity agents are not counted yet.

**Archive, restore, tidy (in review).** Only the agent's **own** skills, real folders in its `.agents/skills`, can be moved. Built-in, library, shared, user, synced and plugin skills are refused.

```sh
seeyourai skills archive --bot helperbot <skill>   # move it to .agents/skills-archived
seeyourai skills restore --bot helperbot <skill>   # move it back
seeyourai skills tidy --bot helperbot --dry-run    # list its own skills unused for 30 days
seeyourai skills tidy --bot helperbot              # archive them
```

- Unused for 30 days means **archived, never deleted**. Putting it back is one command.
- `tidy` skips a skill written less than 30 days ago, and says "not enough data yet" until the counts cover 30 days.
- In this first step `tidy` is a command you run. Running it every night is coming next.

**The agent writes its own skills (coming next).** In a nightly pass, the agent may write up to **3 new skills** from work it keeps repeating, marked `origin: self`. Each is at most **8 KB**, and an agent keeps at most **30** self-written skills. It fixes a skill that went wrong in the same session. Every write gets a secret scan. You see each change the next morning and can undo it.

**Copies propose skills (in review).** A copy never writes a skill. It proposes one through the [change queue](#the-change-queue-in-review), as `add`, `replace` or `archive`, and the primary decides.

**Shared and library skills** change only with the owner's OK. Built-in and plugin skills are never touched.

## Safety limits

- **One path per change, built by the server.** A change names a kind and a name (lowercase letters, digits and dashes, at most 64), never a path. A link, or anything that is not a plain folder on the way, is refused.
- **Size caps.** A change holds at most 32 KB of text, and at most 50 changes wait per agent.
- **Secret scan.** A change, or a decline reason, that looks like it holds a key, token or password is refused.
- **Never reachable through this route:** `.env` files, the launch command, settings, hooks, permissions, or another agent's folder.
- **Source from records, not text.** Every accepted change carries the job and worker it came from, so you can find everything that came from one source.

## How to use it today

These commands are on `main` now.

```sh
# Enroll another of your computers as a worker
seeyourai worker invite demo-linux          # on this computer: a one-time join link
seeyourai worker join '<link>'              # on the worker
seeyourai worker list

# Or let this computer run jobs itself
seeyourai worker local on

# Run a job, follow it, answer its questions
seeyourai job run --on demo-linux "run the test suite in ./app and report failures"
seeyourai job run --on demo-linux --card HB-12 --detach
seeyourai job package helperbot --card HB-12     # what the job would be sent
seeyourai job logs <id> --follow
seeyourai job answer <id> "use the test database"
seeyourai job list

# Work the ready cards overnight, within a budget
seeyourai queue work --bot helperbot --window overnight --max-jobs 10

# Manage a worker from the primary
seeyourai worker info demo-linux
seeyourai worker update demo-linux

# See where each skill comes from
seeyourai skills list --bot helperbot
```

## What exists today, and what is coming

| Part | Status |
|---|---|
| Sub-agents inside a session | Works today |
| Jobs on this computer and on [workers](WORKERS.md) | Works today |
| The primary managing its workers | Works today |
| `ask`, `propose`, `note`, `link`, `done` from a job | Works today |
| Memory inbox for Claude Code's own notes | Works today |
| Skills listed by source | Works today |
| Brain backup and sync | Works today |
| Nightly memory tidy, as a schedule you set up | Works today |
| Change queue: records, accept, decline with a reason, stale, source stamped | In review |
| Skill use counted from transcripts | In review |
| `skills archive`, `restore`, `tidy` | In review |
| Live instances you can talk to, each with its own thread and card | Coming next |
| Jobs that push their work to a branch for the primary to merge | Coming next |
| Tidy of unused skills every night | Coming next |
| Agents writing up to 3 new skills a night | Coming next |
| Quarantine for notes from untrusted sources | Coming next |
| A true clone sharing a live brain through a brain API | Not designed yet |
