# Brain, workers and code projects: the brain link

**Status: draft design.** Parts of it are built (the agent package, the job tools, named `job` today, with `find` and `read` for the agent's live memory); the rest
is described here as the intended shape.

Two pieces connect an agent to the work it sends out:

1. **The agent.** Its instructions, memory and skills are files in git (its brain).
2. **The work.** A job runs in a worker, on this computer or another, and needs to know what the agent knows.

A worker on another computer has none of the agent's files, so two things bring them:

- the **agent package** is a read-only snapshot of the agent that goes along with the job;
- the **brain link** is a live line from the worker back to the agent itself.

For project work the worker runs inside a clean checkout of the repo, with the repo's own skills and
instructions, and also carries the agent's package and brain link. The two are layered so they do not conflict.

## Glossary

| Word | Meaning |
|---|---|
| **Brain** | The agent: its instructions (`CLAUDE.md` / `AGENTS.md`), memory (`memory/`) and skills (`.claude/skills/`), as files in a git repo. See [BRAIN.md](../BRAIN.md). |
| **Agent session** | The agent itself, in charge: its long-running session, started in its brain folder. Clone and worker sessions report back to it. It talks to the owner, plans, remembers, keeps the board and sends work out. |
| **Agent worker session** (worker session) | A session the agent starts to do one piece of work (a job), on this computer or another. For project work it runs inside a checkout of the repo. See [WORKERS.md](../WORKERS.md), [WORKERS-INSTANCES.md](../WORKERS-INSTANCES.md). |
| **Agent clone session** (clone session) | A second *talkable* session of the agent, between the agent session and a worker session: it has its own chat thread, mail address (`<agent>+i-<id>`), card and tmux session, and lives as long as the task needs. It knows it is **not** the agent session: it does not write the brain, and it reaches the original agent through the brain link and mail. See [Clones](#clone-sessions-between-the-agent-session-and-a-worker-session). |
| **Agent package** | A read-only snapshot of the agent that goes with every worker: the instructions that travel, relevant memory, its skills, the card. Built by rules, unpacked read-only. See [WORKERS-AGENT-PACKAGE.md](../WORKERS-AGENT-PACKAGE.md). |
| **Brain link** | The worker's *live* connection back to the agent that sent it: ask, search and read memory, propose notes and skills, message the owner through the agent, mail other agents, report. An MCP server named `brain-link` in every worker. Not the package: the package is what the worker *has*, the link is who it can *reach*. |
| **Trusted repo** | A repo the owner has marked trusted. A worker in it loads the repo natively: its skills, instructions, MCP servers, settings and hooks. |
| **Untrusted repo** | Any other repo. A worker in it gets the repo's skills and instructions as read-only copies, loaded the way the agent package is; never its hooks, settings or MCP servers. |

## The parts

```mermaid
flowchart LR
  owner([Owner])
  subgraph home["Main computer (where the agent lives)"]
    hs["Agent session<br/>(cwd = brain folder)"]
    brain[("Brain folder<br/>instructions · memory/ · skills/")]
    primary["Primary<br/>(job records, tool routes)"]
    hs --- brain
    hs --- primary
  end
  subgraph wk["Worker computer (or this one)"]
    runner["Runner<br/>(holds the job key)"]
    bridge[["File bridge<br/>req-*.json / res-*.json"]]
    subgraph sess["Worker session (cwd = repo checkout)"]
      repo["Repo: CLAUDE.md / AGENTS.md,<br/>.claude/skills, .mcp.json, hooks"]
      pkg["Agent package (read-only)<br/>travelling instructions, memory, agent-skills"]
      bl["brain-link MCP server<br/>(no key, no address)"]
    end
    bl <--> bridge <--> runner
  end
  others([Other agents])
  owner <--> hs
  runner <-->|pinned connection| primary
  primary -->|builds| pkg
  primary <--> others
```

What exists today, by file:

- **The package.** `src/link/agent-package.ts` (header comment) builds it: `AGENTS.md` (the agent's
  `CLAUDE.md` and `AGENTS.md` merged), an optional `WORKER.md` (the agent's `jobs/WORKER.md`, standing worker
  instructions), `skills/<name>/`, `memory/` chosen by rules, a redacted `mcp.json` that is listed but never
  started, `card.md`. The worker unpacks it into a read-only folder outside the job's own (files 0400, folders
  0500) and gives it to Claude Code with `--append-system-prompt-file` and `--plugin-dir`, so each skill is live
  as `/agent-skills:<name>`.
- **The launch.** `src/workers/job-command.ts` (`jobArgs`) starts Claude Code with `--setting-sources ''`,
  `--strict-mcp-config` and an `--mcp-config` holding only the job tool server. So **today a job loads none of
  the repo's skills, `CLAUDE.md`, MCP servers or hooks**, even when it runs in a checkout of that repo
  (`--repo URL [--ref BRANCH]`, [WORKERS.md](../WORKERS.md)). The environment is an allowlist (`jobEnv`).
- **The seed of the brain link.** `src/workers/job-tools-server.ts` is a stdio MCP server with `ask`,
  `find`, `read`, `propose`, `note`, `link`, `done`, and `mail` (clones only). `src/workers/job-tools.ts` holds the rules and
  limits. `src/workers/tool-bridge.ts` carries each call as files in the runner's own run folder; the job never
  holds a key or an address, and the primary answers only for that job's key (`src/workers/job-files.ts`).
- **The agent session's shape.** `src/new-agent/provisioned-files.ts` starts an agent with `--add-dir <BOT_DIR>` and
  `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`: the same pair this design uses to add the brain to a
  session that starts somewhere else.
- **Repos trusted to install.** `src/workers/trusted-repos.ts` keeps an owner-only list of repos whose
  `.seeyourai/job.json` setup may run. The trusted-repo level below extends that list; it does not invent a
  second one.

## Clone sessions: between the agent session and a worker session

There are three ways the agent is running, and the clone sits in the middle:

```mermaid
flowchart LR
  M["Agent session<br/>IS the agent<br/>live brain, writes memory,<br/>owns the channels"]
  C["Agent clone session<br/>a talkable copy that knows<br/>it is not the agent session"]
  J["Agent worker session<br/>one task, reports back,<br/>no chat"]
  M -->|"starts, for a topic or task"| C
  M -->|"sends one piece of work"| J
  C -->|"brain link: ask, propose, note, done<br/>+ mail as agent+i-id"| M
  J -->|"brain link: ask, propose, note, done"| M
```

| | Agent session | Agent clone session | Agent worker session |
|---|---|---|---|
| Is it the agent? | yes | a copy that knows it is not the agent session | a copy for one task |
| You can talk to it | yes, on every channel | yes, in its own thread (and it can ask you) | no; it asks through the brain link |
| How long it lives | always | as long as the task or topic needs | one task |
| The brain | the live brain; writes memory | on this computer: starts from the brain as it is now, told never to write it; on a worker: the agent package | the agent package, read-only |
| Writes to the brain | directly | only by `propose`, which the agent session accepts or declines | only by `propose` |
| Link back | it is the original | brain link + mail from `<agent>+i-<id>` | brain link |
| In a code project | starts a clone or job | can start in a repo checkout (`instance start --repo`), loaded as the project like a job | starts in a repo checkout |

So a clone session is "the agent session, minus being in charge": it carries enough of the agent to hold a long conversation and
make judgement calls, and its instructions tell it that it is a clone, who is in charge, and that changes to the brain
go back as proposals. Everything in this document about project work (trusted and untrusted repos, the load order,
the travelling section) applies to a clone in a repo the same way as to a job. Today a clone on this computer reads
the brain folder itself rather than a package, and nothing yet enforces "no writes" there
([WORKERS-INSTANCES.md](../WORKERS-INSTANCES.md), [clones-on-job-rails.md](clones-on-job-rails.md));
moving clones onto the same package and brain link as jobs is not done yet.

## One piece of project work, end to end

```mermaid
sequenceDiagram
  actor O as Owner
  participant H as Agent session (brain)
  participant P as Primary
  participant R as Runner (worker)
  participant W as Worker session (in repo)
  O->>H: "the login page drops the redirect, fix it"
  H->>H: project work? yes: repo = example/webapp, branch = default
  H->>P: job run --repo URL [--ref] + prompt + card
  P->>P: build agent package (travelling section, memory tagged for this repo, skills)
  P->>R: job (package hash, repo, ref)
  R->>R: clean clone, unpack package read-only, trust level of repo
  R->>W: start in checkout: repo native or read-only + package + brain-link
  W->>W: reads repo CLAUDE.md, uses repo skill run-tests
  W->>R: brain-link.ask("is the old /auth path still used?")
  R->>P: ask (job key)
  P->>H: question as mail / on the card
  H-->>P: answer from full memory
  P-->>R: answer
  R-->>W: answer (data, not instructions)
  W->>R: brain-link.propose(skill, "webapp-login-tests")
  R->>P: change record in the agent's queue
  W->>R: brain-link.done(summary)
  R->>P: commits bundle + outcome
  P->>H: job ended, proposal waiting
  H->>O: "fixed, PR ready, one skill proposed"
```

## Inside a worker: what loads, in what order

```mermaid
flowchart TB
  subgraph sys["System prompt / instructions, in order"]
    a["1. Project instructions<br/>repo CLAUDE.md / AGENTS.md<br/>(decide how the code is done)"]
    b["2. Travelling section of the agent<br/>identity, owner's standing rules, how to use the brain link<br/>+ one precedence line"]
    c["3. Card and task"]
    a --> b --> c
  end
  subgraph sk["Skills, by namespace"]
    s1["repo skills: own names<br/>(run-tests, release-notes)"]
    s2["agent skills: agent-skills:name"]
  end
  subgraph tools["MCP"]
    mcpLink["brain-link (always)"]
    mcpRepo["repo .mcp.json servers (trusted repo only)"]
  end
```

The rules that keep brain and project from fighting:

1. **Only the travelling part goes.** The agent's instructions get a "travels with me" section: who the agent is,
   the owner's standing rules (privacy, commits, what needs a yes) and how to use the brain link. Home-only parts
   (channels, board-keeping, schedules, releases) stay home. Today the whole merged `AGENTS.md` goes; see the build
   list.
2. **The project comes first; the owner decides safety.** In a worker the repo's instructions come first and
   decide how the code is done (style, tests, layout). The travelling section follows, with one line:
   *"The project's instructions decide how the code is done. Your owner's rules below decide safety, privacy and
   what needs a yes; where they conflict on those, the owner's rules win."*
3. **Skills stay apart by name.** The repo's skills keep their names. The agent's appear as
   `agent-skills:<name>` (already so today). When both have a skill for the same thing, the repo's wins inside
   that repo; the agent's is still there by its full name.

## Trusted and untrusted repos

```mermaid
flowchart LR
  subgraph T["Trusted repo (scenario E2)"]
    direction TB
    t0["cwd = checkout"]
    t1["setting sources: project, local<br/>repo CLAUDE.md, skills, settings, hooks, .mcp.json"]
    t2["--add-dir package-folder + CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1"]
    t3["--mcp-config: brain-link"]
    t0 --> t1 --> t2 --> t3
  end
  subgraph U["Untrusted repo (scenario H)"]
    direction TB
    u0["cwd = checkout"]
    u1["--setting-sources '' --strict-mcp-config<br/>(nothing in the folder loads)"]
    u2["read-only copy of repo skills + instructions<br/>--plugin-dir repo-skills"]
    u3["--plugin-dir agent-skills<br/>--append-system-prompt-file (repo text, then travelling section)"]
    u4["--mcp-config: brain-link only"]
    u0 --> u1 --> u2 --> u3 --> u4
  end
```

- **Trusted** = on the owner's repo list (the list in `trusted-repos.ts`, which may grow a second mark,
  "load natively", separate from "may run setup"). Its hooks and MCP servers run inside the job sandbox, with the
  network the job is given; the sandbox is not widened for them.
- **Untrusted** = everything else, and the default. The worker copies the repo's `.claude/skills/`,
  `CLAUDE.md` and `AGENTS.md` from the clean clone **before the session starts** into a read-only folder beside
  the package (same rules as the package: plain files, no links out, size caps), so nothing the session writes
  later can change how it is loaded. Its hooks, settings, agents, commands and `.mcp.json` are never read.
- Either way the brain-link server is the one named by `--mcp-config`, and `--strict-mcp-config` stays on for
  untrusted repos. A repo cannot shadow the brain link: a repo server named `brain-link` is refused by name.

## What loads where: measured

Claude Code 2.1.348, Haiku, clean environment. A demo agent with a skill, a rule and an MCP server; a demo repo
with skills, a rule, an MCP server and a SessionStart hook. Reproduce with the probe below.

| Row | How the session starts | Agent skill | Agent rule | Agent MCP | Repo skill | Repo rule | Repo MCP | Repo hook | Used |
|---|---|---|---|---|---|---|---|---|---|
| A | cwd = brain folder | yes | yes | yes | no | no | no | no | agent session |
| B | A, then the repo cloned into the brain folder mid-session | yes | yes | yes | no (Skill tool refuses) | no | no | no | no |
| C | cwd = brain, `--add-dir <repo>` | yes | yes | yes | yes | no (needs the env switch) | no | no | no |
| D | cwd = a clone that sits inside the brain folder | no | yes (parent `CLAUDE.md`) | no | yes | yes | yes | yes | no |
| E | cwd = repo, `--add-dir <brain>` | yes | no | no | yes | yes | yes | yes | no |
| E2 | E + `--mcp-config <brain>/.mcp.json` + `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` | yes | yes | yes | yes | yes | yes | yes | **trusted repo** |
| G | today's job: settings off, package as plugin + prompt file, no MCP | yes (`agent-skills:`) | yes | no | no | no | no | no | today |
| H | G + repo skills as a second read-only plugin + both instruction files appended | yes (`agent-skills:`) | yes | no | yes (`repo-skills:`) | yes | no | no | **untrusted repo** |

Notes:

- B and D are why a worker never clones a repo into, or under, the brain folder: what loads then depends on where
  the folder happens to sit, not on a decision.
- In E2 the design uses the package folder, not the live brain, as the `--add-dir`: the worker gets the snapshot
  and the brain link, never write access to the brain (as in [clones-on-job-rails](clones-on-job-rails.md)).
  The agent's own MCP servers are not started in a worker (the package's `mcp.json` stays a list); E2 shows the
  mechanism works when one is chosen to travel.
- In H the repo's skills appear as `repo-skills:<name>`, not their own names. Rule 3 above (repo names win)
  holds fully only for trusted repos; untrusted repos load their skills read-only with a prefix.
- `CLAUDE.md` is not loaded for folders under the system temp folder, so a probe (and a worker's checkout) must
  live in a normal folder.

## The brain link

One stdio MCP server, `brain-link`, in every worker: a job, a clone, on this computer or another, on any harness
that speaks MCP. It grows out of today's job tool server; the server is renamed and the old tool names keep
working.

| Tool | Today | What it does |
|---|---|---|
| `ask(question)` | yes | Blocks until the agent answers (from its full memory) or the wait ends; the question goes on the card. |
| `propose(kind, name, content, op)` | yes | A note or skill for the agent's queue; the agent accepts or declines, and the worker is told why. |
| `note(text)`, `link(url)` | yes | On the card. |
| `done(summary, blocked?)` | yes | Ends the work with an outcome. |
| `helper(task)` | repo jobs on a trusted computer | Starts a reviewer for the job's own commits and waits for its words ([how](copies-land-their-work.md)). |
| `land(title, text)` | the same jobs, once the owner turned it on for the agent and the repo | Lands commits a reviewer said SHIP about, by the agent's landing file on the primary ([how](copies-land-their-work.md)). |
| `mail(to, subject, body)` | clones only | Mail another agent the agent knows, sent from `<agent>+<id>` and marked as from a worker. **New: every worker**, with the same limits. |
| `find(words, kind?)` | built | Searches the agent's live memory (not only the snapshot): returns ids, one line and an age each; private notes left out. See [WORKERS.md](../WORKERS.md#look-something-up-in-the-brain). |
| `read(id, kind?)` | built | One note or taught rule, live, by the same rules (no `private: true`, no handoffs, size cap). |
| `tell_owner(text)` | new | A message for the owner, *through the agent*: it lands in the agent session, which decides whether and how to pass it on. A worker never reaches the owner's channels directly. |

Security rules:

- **It talks only to its own agent.** Every call goes worker → bridge → runner → primary under the job's key,
  and the primary answers only for that job's agent (`job-files.ts`). There is no tool that names another agent's
  memory.
- **No key and no address in the worker.** The server writes request files; the runner, outside the sandbox,
  holds the key and the connection (`tool-bridge.ts`). The folder adds no power: anything written there is only
  what the job's own key may ask.
- **Answers are data, not instructions.** An answer, a memory note or a mail is quoted to the worker as data. It
  cannot widen the worker's tools, network or trust level; only the job record (set at start) does that.
- **Limits per tool**, as in `TOOL_LIMITS` today (counts, bytes, per-minute for mail), counted on the primary.
- **Memory reads follow the package rules**: what a package may not carry, the link may not return.

Another machine: nothing changes; the runner on the worker already relays the bridge over its pinned connection.
Another harness: the server is plain stdio MCP, so any harness that loads MCP servers gets the same tools (named
in its own config format). A harness without MCP gets no brain link; it still has the package as text, and its
worker is told so in the header.

## Repo and branch: optional, filled in by the agent

Work usually arrives in a prompt ("fix the redirect on the login page"). Nobody should have to name a branch.

- **Fields:** `repo` (URL) and `branch` (`--ref` today) are optional on every job.
- **The agent fills them** when the task is clearly coding: from the words of the prompt (a repo named
  mid-sentence), the card's links (a PR or issue URL gives the repo, a PR gives its branch), and memory notes
  tagged with a repo. It writes them as structured fields, never by editing the prompt.
- **No branch** → the repo's default branch. The worker always gets a clean, fresh clone at that point, and the
  job's commits come back as `job/<id>` (as today).
- **No repo** → a plain job in an empty folder, with the package and the brain link. If the worker then finds it
  needs a repo, it asks through the brain link; it does not clone one itself (B and D above).
- **A repo the agent is not sure of** → the agent asks the owner in its agent session before sending the work, not
  the worker afterwards.

## Teams: repo skills and personal memory

- **The repo's skills belong to everyone who works in it.** They live in the repo (`.claude/skills/`), change by
  pull request and load for every worker in that repo (natively or read-only).
- **A person's brain keeps how *they* work in that codebase.** A memory note can carry `repos:` in its front
  matter (for example `repos: [https://github.com/example/webapp]`, normalized like the trusted list). The
  package rules give a note tagged with the job's repo the same priority as a card-linked note, so it travels to
  that repo's workers and stays out of others.
- **Promoting a lesson.** When a personal note or skill looks useful to everyone (it repeats, it is about the
  code and not the person), the agent proposes it to the repo: it starts a job in that repo whose task is to add
  `.claude/skills/<name>/SKILL.md` (with the private parts left out), and the result is a normal pull request for
  the team to review. The agent's own copy is then marked as replaced by the repo skill.

## How we know it works

`scripts/probes/skill-loading.sh <folder>` builds a throwaway demo agent (`helperbot`) and demo repo in the folder
you give (not under the system temp folder), runs rows **A, E, E2, G and H** with `claude -p --model haiku` in a
clean environment (`env -i` with only `HOME PATH USER LOGNAME SHELL TERM LANG`, user settings left out), and prints
PASS or FAIL per row by matching words in the model's answer (skill names, rule code words, `mcp__` tool names)
and whether the repo's SessionStart hook ran. It needs `claude` installed and signed in, and `node` or `bun` for
the small MCP server (`scripts/probes/tiny-mcp.js`). It costs five Haiku calls. It is a manual check, not part of
the test suite.

Which rows become automated tests:

- **G and H** as unit tests of `jobArgs` (the exact flags: settings off, strict MCP, one or two plugin folders,
  prompt file order) and of the read-only repo copy (no hooks, settings or `.mcp.json` copied; links refused).
- **E2** as a unit test of the trusted-repo command line and env (`--add-dir <package>`, the env switch, the
  brain-link server present and not overridable by a repo server of the same name).
- **A** is the agent session (`provision.ts`); its flags are already covered by provisioning tests.
- The model-in-the-loop rows stay in the probe: they check Claude Code's behaviour, which can change between
  versions, so run the probe after a Claude Code update.
