# Workers: another of your computers runs jobs for this one

*Experimental.*

A **worker instance** is another computer of yours, on the same tailnet, that runs one-off jobs for this
one. The computer your agents live on is the **primary instance**. An agent on the primary instance hands a job to a
worker instance ("build this branch and run the tests"). The worker runs it and sends the output back, and
the agent reads it.

- The worker **dials out** to the primary and asks for work. Nothing on the worker has to be
  reachable from anywhere.
- It runs **one job at a time**. Each job is a fresh one-off `claude -p` in its own empty folder,
  `<home>/jobs/<id>`, which is deleted when the job ends.
- The worker instance can also run its own declared agents, whose sessions and memory are
  separate from jobs.

## Before you start

- Both computers run seeyourai and are signed in to Tailscale as **you**. Computers that are
  someone else's or tagged can't become worker instances.
- **Sign-in must be required on the primary instance** (`seeyourai auth require on`). With sign-in off,
  every computer on your tailnet already has full access to the primary instance, so a worker would too.
  Add worker refuses until sign-in is on.
- Enrolling a worker instance grants the primary instance management control over it (querying
  system/agent info, running `seeyourai update`, restarting its dashboard service, and starting or
  stopping agents declared on it).
- The worker has Claude Code installed and logged in. A job runs on **the worker's own Claude
  login**, not on an API key.
- On Linux, Claude Code's sandbox needs `bubblewrap`. Without a sandbox a job fails at the start
  and doesn't run unsandboxed.

## Enrol a worker

Always start from the **primary instance**: you say who the worker will be, and it gets one
**join link**.

- **Dashboard**: open **Computers**, press **Add worker**, type the worker's name (say
  `demo-linux`). You get the join link with a Copy button, and the same as a terminal command.
  This works from any device signed in as the owner with **Full** access; a No Terminal or Chat
  only device, a bot, or this computer's own programs are refused by the server.
- **Terminal** (the owner at the primary's terminal): `seeyourai worker invite demo-linux`
  (`--address HOST` to name the address workers should use instead of this computer's tailnet IPv4).

![Add worker: one join link to copy](media/machines-add-worker-phone.webp)

A join link works **once**, for **one hour**. Until it is used it is listed under the workers
with **Revoke** (or `seeyourai worker revoke <name>`).

On the **worker instance**, either paste the link into its dashboard's **setup page** (Or make
this computer a worker) as the owner, or run:

```sh
seeyourai worker join 'seeyourai://join?primary=https%3A%2F%2F100.64.0.1%3A4303&pin=sha256-…&token=syaj_…&name=demo-linux'
seeyourai worker status                                # joined primary, running/paused, current job
seeyourai worker stop | start                          # pause or resume taking jobs without leaving
seeyourai worker run                                   # foreground loop, for debugging
```

### How the worker and the primary trust each other

- The primary serves worker traffic on its own **worker port** (4303, `SEEYOURAI_WORKER_PORT`),
  over **HTTPS with its own self-signed certificate** (`<home>/auth/worker-tls/`, made once,
  kept). The port serves `/api/worker/*` and nothing else; the dashboard's ports refuse those routes.
  It is **closed until needed**: it opens when sign-in is required and a worker or an open invite
  exists (at dashboard start), or when the owner makes the first invite from the dashboard. It
  listens on this computer's tailnet address only (`SEEYOURAI_WORKER_HOST` overrides), and only
  for the default dashboard port or when `SEEYOURAI_WORKER_PORT` is set. `worker invite` in a
  terminal makes no invite unless the running dashboard already answers there with the pinned certificate.
- The join link carries the primary's https address, the **SHA-256 of the certificate's public
  key** (the pin), the one-time token and the name. The worker refuses plain http, and refuses a
  certificate whose key does not match the pin, before it sends the token. After that it trusts
  that one certificate and nothing else.
- At join the worker makes its **own Ed25519 key pair**; the primary keeps the public key. Every
  later call carries the worker's token **and** its signature over the method, path, time, a
  one-time nonce and the body. A call that is unsigned, more than five minutes off, or replayed
  is refused (the replay memory is kept in the dashboard's memory, so after a restart calls
  stamped before it started are refused too). Tailscale must still say the call comes from the machine that joined.
- Both sides log: the primary's dashboard log (`WORKER INVITE`, `WORKER JOINED`, `WORKER JOIN
  REFUSED`, `WORKER REFUSED … signature`), the worker's `<home>/worker/manage.log` (joined, join refused).

`join` saves the primary's address, pin, certificate, token and the worker's private key in
`<home>/worker/primary.json` (readable only by you) and hands the worker loop to this computer's
dashboard service, so it survives daemon restarts and reboots (until `worker stop` or `worker
leave`). The token is good **only** for the worker's own routes (`/api/worker/*`), only with the
worker's signature, and only from that computer.

A worker enrolled before join links (plain http, no key) is no longer accepted: revoke it and add it again.

## Hand it a job

On the primary (an agent does the same from its session):

```sh
seeyourai job run --on demo-linux "run the test suite in ./app and report failures"
seeyourai job run --on demo-linux --repo https://github.com/org/repo.git --ref main "run tests"
seeyourai job run --on demo-linux --harness grok --model grok-3 "summarize changes"
seeyourai job run --on demo-linux --card SYA-12 --detach     # the job is the card; prints its id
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
- On the primary instance, `job` sends requests to the local dashboard service, which assigns jobs
  when a worker instance polls.
- A job stops after 30 minutes unless you give `--timeout` (2 hours at most).

**From a card** (`--card`): the job's brief is the card's title, description and acceptance
criteria. As the job runs, the primary adds **notes** to that card: "Started on demo-linux", what
the job says it is doing (joined into one note at most once a minute), any links it produced
(a pull request, say), and one closing note. Every note is signed by the job. The closing note
**proposes** the card is done. Only the agent or you move the card. A job never changes a card's
status or assignee, and the worker never touches the board.

## Jobs on this computer, no worker needed

The primary can also run jobs itself. It is **off until you turn it on**, and only the owner can: a signed-in
dashboard session, or `seeyourai worker local` / `seeyourai job run --on this-computer` at a terminal where you sign
in. A bot, a limited ("No Terminal") device, the network alone and another computer are all refused, because a job
here is a shell on this computer, and a repo checkout uses your own git credentials. It runs claude (or a local
Ollama model) the way a worker does: its own folder per job, `--safe-mode`, short environment, timeout, cancel,
events, repo checkout and run record. **Codex, Grok and Antigravity jobs do not run here** (they have no sandbox
of ours; use a worker computer). The computer is named `this-computer` (or `local`, `this`) and shows as "this
computer" in runs; those three names cannot be enrolled as workers.

```sh
seeyourai worker local on [--max 2]     # up to 2 jobs at once (default 1, at most 4)
seeyourai worker local                  # status
seeyourai worker local off
seeyourai job run --on this-computer "run the test suite in ./app"
```

The same switch and cap are on the Machines page, under "Jobs on this computer".

![Jobs on this computer](media/machines-local-jobs-phone.webp)

A job there runs as the same user as the dashboard service, so its only walls are the job's own limits
(below). Its folder is under `<home>/local-jobs/` (one per slot), apart from the job store, and it cannot read
the job store or another running job's folder. Turning it off stops the runner, ends the job running now, and fails jobs still waiting.

## What an agent sends with a job (the agent package)

A job asked for by an agent (`--bot`, or from a card) goes with a small package of that agent: one `.tar.gz`
of its instructions (`AGENTS.md`, with the files it imports written in, inside its own folder only; any other
`@path` is made inert), its own skills, the card (title, description, acceptance, the last 10 notes, links) and
the memory notes the rules below pick. The job record keeps the package's SHA-256; the worker fetches the package
over its pinned connection with the job's key, checks the hash, and unpacks it into a **read-only folder outside the
job's own** (`<jobs>/.package/<job id>/`, files 0400, folders 0500, and denied for writing by the job's permissions and
sandbox). The job's own folder starts empty. When the job ends both are deleted, and the record keeps only the hash,
shown on the run as "Package: 7 files, 12 KB, 3fa9c1d2e4b5". A package is good for 3 hours from when it is built. A worker
clears any folder an earlier run left behind when it starts. A worker too old to read packages is not handed the job:
it ends with a message to update it.

Which notes go in is decided by rules, not a model: a note with `package: always` in its front matter, a note the
card links as `[[slug]]`, and notes named with `--memory slug,slug` (`shared:slug` for the shared tier; not the
`MEMORY` index). Never a restart handoff, never a note marked `private: true`, never a link (`CLAUDE.md` may be a link
to `AGENTS.md` beside it) or a file outside the agent's folder.
Limits: 1 MB in all, and 200 KB or 40 notes of memory. Over a limit, or a file that looks like a secret
(token patterns), and the job does not start: the error names the part or the file, never the secret.

```
seeyourai job package helperbot --card HELP-7 --memory tomato-plan   # list what would be sent; nothing is sent
seeyourai job run --on demo-linux --bot helperbot --card HELP-7 --memory tomato-plan
```

How it loads: the job runs exactly as any other (safe mode, no settings source: nothing in its own folder counts as
settings, hooks, agents or instructions, so it cannot change how it is loaded), plus the agent's instructions as extra
system prompt from the read-only file. The agent's skills are listed there by name and description with the path of
each; the job Reads one when it needs it. They are written instructions, not Claude Code skills: no Skill tool, and a
`!command` in one is only text. A job with a `--repo`, or run by another tool than Claude Code or Ollama, goes without a
package, as before.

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
- load `CLAUDE.md` or skills of the worker or its agents, or any plugins, hooks or MCP servers (only the
  agent's own package, above, as text). That means no Telegram, no mail and no dashboard tools,
- ask anyone for permission (anything not allowed is refused), use the web tools (WebFetch, WebSearch), or keep a session.

When a job ends, its folder is deleted, and only that exact folder. The worker refuses to delete
a symlink, anything outside `<home>/jobs`, or anything that is or holds an agent's folder.

## Managing worker instances

Because enrolling a worker instance places it under the primary instance's management, the primary
instance can inspect and manage it over the same outbound worker channel (the worker dials out; no
arbitrary shell or file transfer is allowed):

```sh
seeyourai worker info demo-linux                 # version, OS, CPU/RAM/disk, harnesses, agents, uptime
seeyourai worker update demo-linux               # run worker's own `seeyourai update` (owner at terminal)
seeyourai worker restart demo-linux              # restart the worker's dashboard service (owner at terminal)
seeyourai worker agent demo-linux stop helperbot # stop an agent on the worker (owner at terminal)
seeyourai worker agent demo-linux start helperbot
```

- All management commands require a signed-in owner session. The CLI signs in from the owner's
  terminal using a dashboard PIN, password, or recovery code. With passkeys, use the dashboard's
  **Computers** page. Agent sessions cannot run management commands or change worker enrollment.
- If the primary dashboard restarts, issue any pending management command again. The primary keeps
  live authorizations in memory and writes the command IDs and outcomes to its audit log.
- `update` always runs the worker's own `seeyourai update` to the newest official release with its
  existing release checks. The primary instance cannot supply a URL, file, or ref. If the worker's
  harness is a submodule of an agent repo, commit the submodule bump in that repo to persist the pin.
- Home shows each enrolled worker that runs an older release than the newest known ("Update available: 2026.12.10 → 2026.12.15", with What's new and its count), and the owner's Update button there sends this same command. A computer that is not an enrolled worker only gets a link to its own dashboard.
- Every management action is logged on both sides (`<home>/worker-commands/audit.log` on the primary
  instance, `<home>/worker/manage.log` on the worker instance).

## Stopping and revoking

- `seeyourai job cancel <id>`: the worker hears about it on its next heartbeat (within about 10
  seconds) and kills the job and everything the job started.
- A worker that goes quiet for a minute ends its job as failed ("worker lost").
- **Revoke** on the primary: `seeyourai worker revoke demo-linux`. The worker's next call is
  refused and it stops. A job it was running is killed on the worker and ends as failed ("worker
  revoked") on the primary. To enrol it again, invite it again.
- **Leave** on the worker: `seeyourai worker leave` stops the worker service and deletes
  `primary.json`, ending job and management polling. Revoke it on the primary instance as well.

`seeyourai worker list` shows the workers, any open invites, and whether this computer is itself
a worker.
