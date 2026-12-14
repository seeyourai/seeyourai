# How work flows: agents, workers, jobs and sub-agents

*Workers and jobs are experimental. This page is the idea; [Workers](WORKERS.md) is the reference: how to enrol one,
every flag, every limit.*

## The pattern: one primary, many workers

You have one **primary** computer and, if you like, a few **workers**.

- The **primary** is for coordination and communication. Your agents live there: their brains, their boards, their
  chats, and the dashboard you open. It can run some work itself, but that is not its main job.
- **Workers** are your other computers. They do the heavy work: builds, test runs, long coding tasks. A worker holds
  no brain and no board. It asks the primary for work, runs it, and sends back what happened.

<!-- diagram: pattern -->
```mermaid
flowchart TB
  you(["You: phone, laptop, chat app"])
  subgraph P["Primary computer: coordination and communication"]
    direction LR
    dash["Dashboard"]
    agents["Agents, like helperbot<br/>brain, board, channels"]
    jobs[("Jobs waiting<br/>and running")]
    dash <--> agents
    agents -->|"start a job"| jobs
  end
  subgraph W1["Worker: demo-linux"]
    r1["Runs one job at a time"]
  end
  subgraph W2["Worker: demo-mac"]
    r2["Runs one job at a time"]
  end
  you <-->|"chat, Telegram, dashboard"| dash
  r1 -->|"dials out: any work for me?"| jobs
  r2 -->|"dials out: any work for me?"| jobs
```

[Open as a picture](media/diagrams/pattern.png)

The arrows from the workers point **towards** the primary on purpose: a worker always dials out. The primary never
reaches into a worker, so nothing on a worker has to be reachable from anywhere.

## Who works for whom

The same pattern, seen as a chain of who answers to whom:

1. **You.** Agents report to you, and only you grant trust.
2. **Agents**, on the primary. They are the authority over their own work: each holds its brain and its board, and
   assigns work by starting jobs.
3. **Jobs**, usually on a worker: a short-lived copy of an agent doing one piece of work for it, carrying the agent
   package.
4. **Helpers inside a session.** An agent's own session can start helpers (Claude Code calls them sub-agents). A
   Claude Code or Ollama job **cannot** today: its tools are Bash, Read, Edit, Write, Glob and Grep plus its job tools,
   and the worker stops a job that loads any other tool.

Work goes down the chain. Results come back up: a job writes notes on its card and uses `ask`, `propose` and `done`
to reach its agent, and the agent reports to you.

<!-- diagram: chain -->
```mermaid
flowchart TB
  you(["You"])
  subgraph P["Primary"]
    agent["Agent: helperbot<br/>instructions, memory, skills, schedules,<br/>MCP servers, board, channels"]
    ah["helperbot's in-session helpers"]
  end
  subgraph W["Worker: demo-linux"]
    job["Job: a short-lived copy of helperbot<br/>agent package, read-only"]
    jh["Helpers inside a job<br/>(not available to Claude Code jobs today)"]
  end
  you -->|"asks, approves, grants trust"| agent
  agent -->|"reports"| you
  agent -->|"starts helpers"| ah
  agent -->|"starts a job for a card"| job
  job -.->|"card notes; ask, propose, done"| agent
  job -.-x jh
```

[Open as a picture](media/diagrams/chain.png)

## The parts

| Part | What it is | Lives |
|---|---|---|
| **Primary** | The computer that holds your agents' brains and serves the dashboard. Sometimes called "this computer". | Always on |
| **Worker** | Another of your computers, enrolled to run jobs for the primary. It dials out to the primary and claims work. It can also run agents of its own, which are separate from its jobs. | Always on |
| **Agent** | Long-lived. It has instructions, a memory (its brain, a folder of notes), skills, schedules, its tools' MCP servers, a board of cards, and channels: web chat, mail, Telegram. It keeps going between conversations. | Days, months |
| **Job** | Short-lived. One run of an AI tool (Claude Code, Ollama, Codex, Grok Build or Antigravity) in a fresh, empty folder, with a time limit (30 minutes unless you say, 2 hours at most). When it ends, its folder is deleted. | Minutes |
| **Agent package** | A read-only snapshot of an agent that a job can carry: its instructions, its skills, the card, and the few memory notes chosen for the job. | As long as the job |
| **Card** | One piece of work on an agent's board, with a title, a description and acceptance criteria. A job is often "this card". | Until done |

The agent package is what lets a job act *as* the agent without being it. The instructions a job reads first begin
with a short header, in the agent's real names:

> You are a short-lived copy of helperbot, running a one-off job on demo-linux for helperbot on demo-host. Your files
> here are a read-only snapshot taken 2026-12-11T09:00:00.000Z.

It goes on: the package holds only the notes chosen for this job, so for anything else, ask helperbot, which decides
what to share; suggest memory changes with `propose`; finish with `done`.
On the primary itself it says "on this computer" instead of a worker's name.

## What travels to a worker

Two different things can go to a worker with a job. They answer different questions.

- **The agent package: who you are.** The agent's instructions, skills, the card, a list of its MCP servers (names only) and a few notes, unpacked into a
  folder the job can read but never write. Its brain stays on the primary; the job gets a copy of a small part of it.
  What the package does **not** carry: a running MCP server (they are listed by name, never started), its schedules, its channels, its board (only the one
  card), and any memory note not chosen for the job. Its skills are live for Claude Code jobs. A job with a repo gets the package too, outside the checkout.
- **The repo checkout: what you work on.** With `--repo URL`, the worker checks out that code repository (your app,
  not the brain) as a fresh `git worktree` for this job alone, from a clone it keeps for that URL.

<!-- diagram: what-travels -->
```mermaid
flowchart LR
  subgraph P["Primary"]
    brain["helperbot's brain<br/>(stays here)"]
    pkg["Agent package<br/>instructions, skills, card, chosen notes"]
    brain -->|"a snapshot of a small part"| pkg
  end
  git[("Code repo<br/>github.com/org/app")]
  subgraph W["Worker: demo-linux"]
    ro["Read-only folder<br/>who you are"]
    wt["Job folder: a fresh worktree<br/>what you work on"]
  end
  pkg -->|"fetched by the worker, hash checked"| ro
  git -->|"--repo: fetched by the worker"| wt
```

[Open as a picture](media/diagrams/what-travels.png)

**Today a job carries one or the other, not both.** A job with `--repo` goes without an agent package, because the
repo's own files would load as instructions too. So a job can be "a short-lived copy of helperbot" or "work in this
repo", but not yet "helperbot, working in this repo". See [open questions](#open-questions) below.

## The life of a job

### Who starts it

- **You**, at the primary's terminal (`seeyourai job run`) or from the dashboard.
- **An agent**, from its own session (`seeyourai job run`, the same command). It can start a job for a card on its
  own board only.
- **A card**: the **Run now** button on a card. Only you can press it, signed in as the owner.
- **Work the queue**: you hand an agent's board to a run that takes its cards labelled `ready`, one after another,
  within a budget, and tells you once at the end. Only you can start it.

A job can never start another job: the primary refuses a request it traces to a running job.

### Where it runs

You can name the computer (`--on demo-linux`, or a label `on:demo-linux` on the card). If you don't, and the job
comes from a card or asks for a tier, a model or a tool, the primary picks one:

1. It has to be **available**: a worker that is connected, or this computer with its jobs turned on and a slot free.
2. It has to **have the tool** (and the model, if one was named).
3. A tool whose usage meter shows **no credit left** there is skipped.
4. A **worker is preferred** over this computer; among workers, the least busy, then by name.
5. **This computer** is used only when no worker fits.

The job's record keeps why ("Best available: demo-linux, because a worker is preferred over this computer").
A job that names nothing at all (no card, no tier, model or tool) is refused until you say where.

This computer runs jobs only if you have turned that on (`seeyourai worker local on`), and only Claude Code or Ollama
jobs. Codex, Grok Build and Antigravity jobs need a worker.

### What happens

<!-- diagram: job-life -->
```mermaid
sequenceDiagram
  actor You
  participant A as Agent (helperbot)<br/>on the primary
  participant P as Primary
  participant W as Worker (demo-linux)
  You->>P: Run now on card HELP-7
  P->>P: pick a computer, build the agent package
  P->>P: move HELP-7 to In Progress
  W->>P: any work for me? (dials out)
  P-->>W: job, brief, package
  W->>W: unpack package (read-only), make an empty job folder
  W->>P: progress (signed)
  P->>P: note on HELP-7: "Started on demo-linux"
  W->>P: ask: "Which tests matter most?"
  P->>A: mail from helperbot+j-3f9a1c
  A->>P: answer: "the login tests"
  P-->>W: the answer, the job carries on
  W->>P: propose: a note for helperbot's memory
  P->>A: mail, quoted as data (nothing saved)
  W->>P: done: summary
  P->>P: closing note on HELP-7: proposes it is done
  W->>W: delete the job folder and the package
  A->>A: checks the work, moves HELP-7 to Done (or you do)
```

[Open as a picture](media/diagrams/job-life.png)

### The job tools

A Claude Code or Ollama job has a small set of tools of its own, the only extra tools it may use. Each talks to its
own primary about its own job and nothing else.

| Tool | What it does |
|---|---|
| `ask(question)` | The job is blocked. The question goes on the card and to the agent as mail. When the agent (or you) answers, the job carries on. After about 20 minutes with no answer, the question stays open on the card and the job carries on without it, or stops as blocked. A question that asks for a secret (a password, a key, a login) is never sent to the agent: only you can answer it. |
| `propose(kind, name, content)` | A skill or a note for the agent's memory. It goes to the agent as mail, quoted as data. Nothing writes it anywhere: the agent decides whether to keep it. |
| `note(text)`, `link(url)` | On the card. |
| `done(summary, blocked?)` | Ends the job, with what was done or what is missing. |

**Card notes.** While a job runs, the primary writes on its card: "Started on demo-linux", what the job says it is
doing (at most one note a minute), any links, and a closing note. When the job finished, the closing note
**proposes** the card is done ("check before moving it"). Every note is signed by the job.

Codex, Grok Build and Antigravity jobs run without the agent package and without these tools: they get a brief, run,
and send back their output.

### What a job can never do

- **Write the brain.** The agent's brain is on the primary; a job only ever gets a read-only copy of part of it.
  What it learns comes back as a proposal, and the agent decides.
- **Move cards.** A job adds notes and links to its own card, nothing else. Moving a card is the agent's or yours.
  (Run now and the queue move the card to In Progress when the job is made; that is your press, not the job.)
- **Start jobs or manage workers.**
- **Reach the agents' terminals.** Agents run in terminal sessions, and typing into one is acting as that agent, so
  the folder where those sessions are reached is closed to a job.
- **Read private folders** on the computer it runs on: the seeyourai home, the agents' folders, and the usual secret
  places (`~/.ssh`, `~/.claude`, `~/.config`, `~/.aws`, `~/.gnupg`). It sees only a short list of environment
  variables: no agent tokens, no `GH_TOKEN`, no API keys.

- **Read another job's folder**, including one that starts after it, or another Claude Code session's temp files on
  that computer.
- **Change its checkout's git hooks** or the files that point git elsewhere; in a Claude Code or Ollama job, its git
  settings (`.git/config`, `.gitmodules`) too.

These walls are built from Claude Code's sandbox and permission rules (Claude Code and Ollama jobs) and Grok Build's
sandbox profile (Grok jobs). **Codex and Antigravity jobs run with their tools' sandboxes off.** They still get the
short environment and their own empty folder to start in, but nothing stops them reading or writing elsewhere on
that worker as you. Run them on a worker that holds nothing private, or don't run them. They are never given a repo:
a `--repo` job needs a sandboxed harness (Claude Code, Grok, Ollama or the Agent SDK runner), and one asked for Codex
or Antigravity is refused.

## Three different things called "sub-agent"

"Sub-agent" gets used for three different things. They are not the same, and only the first two exist today.

<!-- diagram: sub-agents -->
```mermaid
flowchart LR
  subgraph A["1. In-session helpers: built"]
    direction TB
    a1["helperbot's session"] --> a2["helper"] & a3["helper"]
    a4["Same process, same computer.<br/>Gone when the session ends."]
  end
  subgraph B["2. Jobs on workers: built"]
    direction TB
    b1["helperbot on the primary"] -->|"job + package"| b2["short-lived copy<br/>on demo-linux"]
    b2 -.->|"ask, propose, done"| b1
    b4["Another computer. Survives a restart<br/>of the agent. Ends when the job ends."]
  end
  subgraph C["3. Talk to a sub-agent: planned"]
    direction TB
    c1["You"] <-->|"chat"| c2["a job you can talk to"]
    c2 -.->|"reports back"| c3["helperbot"]
    c4["Not built yet."]
  end
  A ~~~ B ~~~ C
```

[Open as a picture](media/diagrams/sub-agents.png)

1. **An agent's own helpers, in its session.** Claude Code (and other tools) can hand part of a task to helpers inside
   the same session: Claude Code calls them sub-agents. They run in the agent's own process, on its computer, and die
   with the session. seeyourai does not start or manage them; the dashboard only counts them. Use them for quick
   parallel work inside one conversation. A Claude Code or Ollama job has no such helpers today.
2. **Jobs on workers.** The durable, cross-computer kind, described on this page. The primary keeps the job's record,
   a worker runs it, and it talks back only through its tools. If the agent's session restarts, the job carries on.
3. **"Talk to a sub-agent"** (planned, not built): a job in a chat mode that you can talk to, which reports back to
   its agent and ends. Today a job takes a brief and runs to the end; you cannot chat with it.

**A true "clone"** (a second live copy of an agent, sharing one brain and writing to it) is **not built and not
designed**. A job is not a clone: it gets a read-only snapshot and cannot write the brain.

## Trust

<!-- diagram: trust -->
```mermaid
flowchart LR
  owner(["You, the owner,<br/>signed in"])
  subgraph P["Primary: demo-host"]
    direction TB
    api["Dashboard and mail"]
    port["Worker port: HTTPS,<br/>its own certificate,<br/>worker calls only"]
  end
  subgraph W["Worker: demo-linux"]
    wk["Worker loop,<br/>its own signing key"]
  end
  other["Another seeyourai computer,<br/>listed by you on the Sign-in & devices page"]
  owner -->|"invites a worker:<br/>a one-time code"| api
  wk -->|"joins with the code,<br/>then every call signed"| port
  other -->|"mail only<br/>(chat too, if you allow it)"| api
  P -.-x|"never reaches in"| W
```

[Open as a picture](media/diagrams/trust.png)

- **The worker dials out; the primary never reaches in.** Every call a worker makes goes to the primary's worker port,
  over HTTPS pinned to the primary's own certificate, signed with the worker's own key, and only from the computer
  that joined. Work, cancels and management commands all ride on the answers to the worker's own calls.
- **Enrolling a worker is a grant of control.** The primary may then update the worker, restart its dashboard
  service, and start or stop agents on it. It cannot run arbitrary commands there or copy files.
- **Listing a computer for mail is a separate thing.** Adding another computer to the list (on the dashboard's
  Sign-in & devices page, or `seeyourai auth hosts add demo-mac`) lets it send mail to the agents here and see which agents there
  are (and, with chat allowed, use their chats). It does not make it a worker, and enrolling a worker does not list it
  for mail.
- **You grant trust, never an agent.** Adding a worker needs your signed-in session with full access; the server
  refuses an agent, a limited device and the network alone. Listing a computer needs you too: on the Sign-in & devices page, an
  Owner session with sign-in required and a sign-in in the last few minutes; at the terminal, `auth hosts add` asks
  for your PIN or password and refuses inside an agent's session or without a real terminal. Run now, the queue, jobs
  on this computer, and jobs billed to an API key are yours to start too.

## Open questions

Real gaps in what is built today, so the pattern above is clear about where it stops:

- **Package or repo, not both.** A job cannot yet be "helperbot, working in this repo": a `--repo` job goes without
  the agent package, and so without knowing whose job it is.
- **How finished code gets back.** A job has no Git or GitHub credentials (no `GH_TOKEN`, no SSH agent), and its folder
  is deleted when it ends. What comes back is its output, notes and links. How a worker's change becomes a branch or
  a pull request is not settled.
- **Codex and Antigravity jobs are unsandboxed**, so they take no `--repo`, and like Grok Build jobs they carry no agent
  package and have no job tools, so they cannot `ask` or `propose`.
- **Jobs at once per worker are the owner's setting** (Auto by memory, CPU and free disk, or a fixed number, up to 10). A
  worker with a free slot starts a job at once; a job waits only when every slot is taken.
- **No helpers inside a job.** A Claude Code or Ollama job has six tools and its job tools, so it cannot split its own
  work across helpers the way an agent's session can.
- **No chat with a running job** (the planned "talk to a sub-agent"), and no clone.
