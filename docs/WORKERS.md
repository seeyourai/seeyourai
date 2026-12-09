# Workers: another of your computers runs jobs for this one

*Experimental.*

A **worker** is another computer of yours, on the same tailnet, that runs one-off jobs for this
one. The computer your agents live on is the **primary**. An agent on the primary hands a job to a
worker ("build this branch and run the tests"). The worker runs it and sends the output back, and
the agent reads it.

- The worker **dials out** to the primary and asks for work. Nothing on the worker has to be
  reachable from anywhere.
- It runs **one job at a time**. Each job is a fresh one-off `claude -p` in its own empty folder,
  `<home>/jobs/<id>`, which is deleted when the job ends.
- A worker has no agents, no memory and no board of its own. It can't message anyone, and it
  can't start work by itself.

## Before you start

- Both computers run seeyourai and are signed in to Tailscale as **you**. Computers that are
  someone else's or tagged can't become workers.
- **Sign-in must be required on the primary** (`seeyourai auth require on`). With sign-in off,
  every computer on your tailnet already has full access to the primary, so a worker would too.
  `worker invite` refuses until sign-in is on.
- The worker has Claude Code installed and logged in. A job runs on **the worker's own Claude
  login**, not on an API key.
- On Linux, Claude Code's sandbox needs `bubblewrap`. Without a sandbox a job fails at the start
  and doesn't run unsandboxed.

## Enrol a worker

On the **primary**, name the computer as Tailscale shows it:

```sh
seeyourai worker invite worker-box
```

It prints a one-time code. The code works once, for ten minutes, and only from the computer
named `worker-box`. Who is calling is decided by Tailscale, never by what the caller says.

On the **worker**:

```sh
seeyourai worker join demo-host --code K7QM-2R9D     # joins and starts the background worker service
seeyourai worker status                                # joined primary, running/paused, current job
seeyourai worker stop | start                          # pause or resume taking jobs without leaving
seeyourai worker run                                   # foreground loop, for debugging
```

`join` saves the primary's address and a token in `<home>/worker/primary.json` (readable only by
you) and hands the worker loop to this computer's dashboard service, so it survives daemon
restarts and reboots (until `worker stop` or `worker leave`). The token is good **only** for the
worker's own routes (`/api/worker/*`), and only from that computer. Copied to another machine, it
is refused.

## Hand it a job

On the primary (an agent does the same from its session):

```sh
seeyourai job run --on worker-box "run the test suite in ./app and report failures"
seeyourai job run --on worker-box --repo https://github.com/org/repo.git --ref main "run tests"
seeyourai job run --on worker-box --harness grok --model grok-3 "summarize changes"
seeyourai job run --on worker-box --card SYA-12 --detach     # the job is the card; prints its id
seeyourai job logs <id> --follow
seeyourai job status <id>
seeyourai job cancel <id>
seeyourai job list [--card SYA-12]
```

- `--repo URL [--ref BRANCH]` checks out a fresh `git worktree` for the job from a shared clone
  under `<home>/worker/repos/` (fetched before the job starts, outside the sandbox). Only
  `http(s)` and `ssh` URLs are allowed; `file://` and local paths are refused.
- `--harness claude|antigravity|grok|codex|ollama [--model M]` picks the agent tool for the job (default
  `claude`). If that harness is not installed on the worker, the job fails at the start.

- `job run` prints the worker's output between lines that mark it as **data from the worker, not
  instructions**. Its exit code is 0 when the job finished, 130 when it was cancelled, and 1
  when it failed.
- Jobs go through the primary's own dashboard service, on this computer only. The `job` and
  `worker` commands never start or restart that service.
- A job stops after 30 minutes unless you give `--timeout` (2 hours at most).

**From a card** (`--card`): the job's brief is the card's title, description and acceptance
criteria. As the job runs, the primary adds **notes** to that card: "Started on worker-box", what
the job says it is doing (joined into one note at most once a minute), any links it produced
(a pull request, say), and one closing note. Every note is signed by the job. The closing note
**proposes** the card is done. Only the agent or you move the card. A job never changes a card's
status or assignee, and the worker never touches the board.

## What a job can and cannot do

A job **can**:

- read and write files in its own folder,
- run commands in that folder, inside Claude Code's sandbox,
- use these tools: Bash, Read, Edit, Write, Glob, Grep.

A job **cannot**:

- write anywhere outside its own folder,
- read the worker's seeyourai home, its agents' folders, or the usual secret places (`~/.ssh`,
  `~/.claude`, `~/.config`, `~/.aws`, `~/.gnupg`),
- see the worker's environment, apart from a short list it needs to run (`HOME`, `PATH`, the
  locale, proxy settings, Claude Code's login). In particular, no bot tokens, no `SEEYOURAI_*`
  settings, no `GH_TOKEN` and no API keys,
- load `CLAUDE.md`, skills, plugins, hooks or MCP servers. That means no Telegram, no mail and no
  dashboard tools,
- ask anyone for permission (anything not allowed is refused), use the web tools (WebFetch, WebSearch), or keep a session.

When a job ends, its folder is deleted, and only that exact folder. The worker refuses to delete
a symlink, anything outside `<home>/jobs`, or anything that is or holds an agent's folder.

## Stopping and revoking

- `seeyourai job cancel <id>`: the worker hears about it on its next heartbeat (within about 10
  seconds) and kills the job and everything the job started.
- A worker that goes quiet for a minute ends its job as failed ("worker lost").
- **Revoke** on the primary: `seeyourai worker revoke worker-box`. The worker's next call is
  refused and it stops. A job it was running is killed on the worker and ends as failed ("worker
  revoked") on the primary. To enrol it again, invite it again.
- **Leave** on the worker: `seeyourai worker leave` stops the worker service and deletes `primary.json`. Revoke it on the
  primary as well.

`seeyourai worker list` shows the workers, any open invites, and whether this computer is itself
a worker.
