# Workers: another of your computers runs jobs for this one

*Experimental.*

## Quickstart

From nothing to a finished job and its commits, in a few commands. You need a second computer on your tailnet, or none: `seeyourai worker local on` lets this one run jobs, and `--on this-computer` replaces the worker's name below. Sign-in must be required first (`seeyourai auth require on`).

```sh
seeyourai worker invite demo-linux      # on this computer: prints a short code, good once for 1 hour
seeyourai worker join                   # on the worker: type this computer's address and the code
seeyourai worker list                   #   demo-linux  connected · no job · v2026.12.80 · harnesses: claude · since 2026-12-12 09:00
seeyourai job run --on demo-linux --repo https://github.com/example/repo.git --detach "add a CONTRIBUTING.md"
# j-abc123                              <- the job id (with --on left out, a line "sent to demo-linux: ..." comes first)
seeyourai job status j-abc123           # j-abc123  running  on demo-linux ...   (job list shows them all)
seeyourai job answer j-abc123 "yes, use main"   # only if status shows "blocked": the job asks a question and waits
seeyourai job fetch j-abc123            # run inside a checkout of the same repo (or --into DIR)
# job/j-abc123  3f9c2a1b7d04
# 1 commit fetched. Review them (git log job/j-abc123), then push with your own credentials, e.g. git push origin job/j-abc123
```

- Leave out `--detach` and `job run` follows the job, printing its output until it ends. Its exit code is 0 done, 1 failed, 130 cancelled.
- Leave out `--on` and the router picks a connected worker, else this computer.
- `--repo` takes a hosted repo you can read (https or ssh). It refuses `file://` and local paths, so to try it, use any repo you can read.
- `job fetch` puts the job's commits on a new branch `job/<id>` in your checkout; main and your current branch are untouched. A job without `--repo` has no commits to fetch.
- In the dashboard: **Runs**, then tap the run. It shows the output, any open question to answer, and the `job fetch` command for its commits.

Further reading: [How work flows](HOW-WORK-FLOWS.md) is the idea and the pictures. The rest of this page is the reference.

A **worker** is another computer of yours, on the same tailnet, that runs one-off jobs for this
one. The computer your agents live on is the **primary**. An agent on the primary hands a job to a
worker ("build this branch and run the tests"). The worker runs it and sends the output back, and
the agent reads it.

- The worker **dials out** to the primary and asks for work. Nothing on the worker has to be
  reachable from anywhere.
- It runs **one job at a time**. Each job is a fresh one-off `claude -p` in its own empty folder,
  `<home>/jobs/<id>`, which is deleted when the job ends.
- The worker can also run its own declared agents, whose sessions and memory are
  separate from jobs.

## Before you start

- Both computers run seeyourai and are signed in to Tailscale as **you**. Computers that are
  someone else's or tagged can't become workers.
- **Sign-in must be required on the primary** (`seeyourai auth require on`). With sign-in off,
  every computer on your tailnet already has full access to the primary, so a worker would too.
  Add worker refuses until sign-in is on.
- Enrolling a worker grants the primary management control over it (querying
  system/agent info, running `seeyourai update`, restarting its dashboard service, and starting or
  stopping agents declared on it).
- The worker has Claude Code installed and logged in. A job runs on **the worker's own Claude
  login**, not on an API key.
- On Linux, Claude Code's sandbox needs `bubblewrap`. Without a sandbox a job fails at the start
  and doesn't run unsandboxed.

## Enrol a worker

Always start from the **primary**: you say who the worker will be, and it gets a
**short code** (and, for scripts, a long join link).

- **Dashboard**: open **Computers**, press **Add worker**, type the worker's name (say
  `demo-linux`). If sign-in is not required yet, the dialog explains why it must be and offers
  **Require sign-in** (after you sign in with a PIN, password or passkey; if none is set up it shows
  `seeyourai auth pin` for this computer's terminal, since a PIN is never set from a browser). You
  then get a short code like `K7P-4QX` to type at the worker's own keyboard, and a live "Waiting for the
  worker" that turns into its card when it joins. If seeyourai is already on the worker, run
  `seeyourai worker join` there; if not, run the install command the dialog shows (it holds no secret):
  `curl -fsSL https://github.com/seeyourai/seeyourai/releases/latest/download/install.sh | bash -s -- --worker`
  (the dialog pins it to this computer's own version). Either way it asks for the primary's
  address and the code. A worker has no camera, so there is no QR.
  This works from any device signed in as the owner with **Full** access; a No Terminal or Chat
  only device, an agent, or this computer's own programs are refused by the server.
- **Terminal** (the owner at the primary's terminal): `seeyourai worker invite demo-linux`
  (`--address HOST` to name the address workers should use instead of this computer's tailnet IPv4).

![Add worker: the short code to type on the worker](media/machines-add-worker-phone.webp)
![Add worker asks to require sign-in first](media/machines-add-worker-require-phone.webp)

A code or join link works **once**, for **one hour**, and five wrong codes withdraw the invite. Until it is used it is listed under the workers
with **Revoke** (or `seeyourai worker revoke <name>`).

On the **worker**, type the code (`seeyourai worker join`, or
`seeyourai worker join <primary> <code>`). A code cannot carry the primary's certificate, so the
worker first shows the certificate **fingerprint** it sees (like `1A2B3-C4D5E`); the dialog shows the
same one, and you confirm they match (or pass `--fingerprint`) before the code is sent. Or paste the long link into its dashboard's **setup page** (Or make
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
leave`). When a run of the loop ends in an error (Tailscale not ready yet just after a reboot, the
primary unreachable), it tries again after 5 seconds, doubling up to 5 minutes; `worker status`
then says `reconnecting` and why. A refusal from the primary that is not a revocation (Tailscale
could not vouch for the worker just then, a stale signature) is waited out the same way. The token is good **only** for the worker's own routes (`/api/worker/*`), only with the
worker's signature, and only from that computer.

A worker enrolled before join links (plain http, no key) is no longer accepted: revoke it and add it again.

## Hand it a job

Say what the work is and the framework routes it. Leave out `--on` and the router picks a connected worker, otherwise this computer. All the verbs:

```sh
seeyourai job run "run the test suite in ./app and report failures"
# sent to demo-linux: it is the least busy, has Claude Code.
```

```sh
seeyourai job run [--on W] [--repo URL] "PROMPT"   # start one (--detach prints the id and returns)
seeyourai job say ID "TEXT"      # steer a running job
seeyourai job answer ID "TEXT"   # answer the question a blocked job asks
seeyourai job package AGENT      # list what a job would be sent of an agent, without sending it
seeyourai job logs ID [--follow] # its events and result
seeyourai job status ID          # state, who it runs on, questions, commits
seeyourai job list               # recent jobs, newest first
seeyourai job cancel ID          # stop it
seeyourai job fetch ID           # bring a --repo job's commits back as branch job/ID
```

Nothing else is required. The primary picks a connected worker with a free slot and the tool the job needs
(Claude Code unless you say), the least busy first; it picks this computer only when no worker can take the job,
and it prints and records why. Every choice is optional and independent, and what you leave out is chosen for you:

| Say | To choose | Left out |
|---|---|---|
| `--on demo-linux` | the computer (forced) | the router picks |
| `--tier small` | the model level | the tool's default |
| `--model M`, `--harness grok` | an exact model, the tool | Claude Code |
| `--bot helperbot` | whose brain (agent package) goes along | the agent you are |
| `--card SYA-12` | the card the results come back on | none |

`seeyourai job status <id>` lists which of these you gave and which were defaulted. A job that is not given a
computer and has to run on this one is the owner's to start; an agent's request then comes back with that reason.

An agent can also start a copy of itself on a worker: `seeyourai instance start --task "..." [--on demo-linux]`
(left out, it routes the same way). It may start a copy of itself only, never another agent's, and never from inside
a job or a copy; the per-agent limit on running copies still applies.

**Steering.** Only the agent that started a job or copy, or the owner, may steer, answer or cancel it; anyone else
is refused with the reason. Who started it is kept apart from whose brain it carries (`--bot`): an agent that starts a
job with another agent's brain is still the one who steers it. The owner steers signed in (at the dashboard, or at the terminal when no agent identity is set); the dashboard is named as what it is (a signed-in device, or the network with sign-in off), and saying or answering needs a Full device. A job whose turn is over says so rather than taking a message, and one still waiting for its worker says it is queued, not delivered.

```sh
seeyourai job say <id> "use the other branch"   # a copy reads it at its next turn, marked as from the agent (or the owner)
seeyourai job cancel <id>
```

`job say` takes a job id or a copy's id (`i-…`). A Claude Code job on a worker that reads its inbox takes the message as
its next turn, labelled as from the agent that started it (or the owner); a job still waiting for its worker keeps it
until it starts. A job that cannot take one (this computer's own jobs, other tools, the Agent SDK runner, a worker that
is too old) says why, and a question a job is blocked on is answered instead; cancel and run again with the new words.
Nothing is accepted for a job that has ended. When `--card` is given, the
job's progress, links and a closing note with the first lines of its result are written on that card.

With more control, on the primary (an agent does the same from its session):

```sh
seeyourai job run --on demo-linux "run the test suite in ./app and report failures"
seeyourai job run --on demo-linux --repo https://github.com/org/repo.git --ref main "run tests"
seeyourai job run --on demo-linux --harness grok --model grok-3 "summarize changes"
seeyourai job run --on demo-linux --card SYA-12 --detach     # the job is the card; prints its id
seeyourai job logs <id> --follow
seeyourai job status <id>
seeyourai job answer <id> "<answer>" [--question q1]
seeyourai job cancel <id>
seeyourai job list [--card SYA-12]
```

- `--repo URL [--ref BRANCH]` gives the job its own clone, made from a shared clone
  under `<home>/worker/repos/` (fetched before the job starts, outside the sandbox). The job's
  clone is self-contained (the objects are copied, nothing points back into the worker's private
  folders), so `git log`, `git diff`, `git checkout origin/<branch>` (every branch of the repo is
  fetched, so a pull request branch works) and `git commit` all run inside the job. Its `origin`
  is the real repo URL, but the job has no credentials and no network by default, so it cannot
  fetch or push on its own; anything it needs from the remote is fetched before it starts. Only
  `http(s)` and `ssh` URLs are allowed; `file://` and local paths are refused.
  **Its commits come back.** The checkout is deleted when the job ends, so the worker (outside the sandbox) first
  packs what the job added on top of the commit it was given (its HEAD; other branches it made are not sent) into a `git bundle`, after checking that the job left no link, redirect or program-naming config in its `.git`, and running git inside a sandbox (it reads only what the job could read, writes only the job's folder and one output folder, has no network; with no sandbox available the commits are not packed) and sends
  it to the primary with the result (at most 50 MB: a bigger change is not sent, and the result says so). The primary
  checks that the bundle holds only this job's own branches and keeps it with the job for two weeks. `job status <id>`
  then says "N commits ready: seeyourai job fetch <id>". Run that in your own checkout of the repo (or add
  `--into <dir>`, the top folder of a checkout): it writes the commits as branch `job/<id>` with hooks off,
  and never touches your current branch or `main`. Review the branch and push it with your own credentials, as you
  would your own work. The dashboard's owner session can do the same with `POST /api/jobs/<id>/fetch {into}`.
  The setup steps show in `job logs` ("Fetching git@github.com:org/app.git (first time: a full
  clone)", "Fetched in 48 s", "Checked out main at abc1234"), and the job keeps its heartbeat
  through them, so a slow first clone is not reported as a disconnected worker. The fetch uses the
  worker's own git credentials (its ssh key or credential helper), non-interactively: git never
  prompts, and ssh runs in batch mode, so an unknown host key or a key with a passphrase fails at
  once with git's error as the reason. Add the host to the worker's `known_hosts` first. Each
  clone or fetch has its own 15-minute limit, apart from the job's. Every job gets a fresh
  clone, so dependencies are not cached between jobs.
- `--allow-host HOST` (repeatable, for example `--allow-host github.com --allow-host pypi.org`) lets
  the job's sandbox reach those hosts, and only those. The default is no network at all. A host is a
  plain name with a dot (no address, wildcard, port or path), at most 20, and never a name that
  reaches this computer or its private network (`localhost`, `.local`, `.internal`, `.home.arpa`,
  `.ts.net`, wildcard-DNS services such as `nip.io`). Before the job starts, the worker resolves each
  host and refuses the job if any address of it is loopback, private, link-local, shared (100.64/10),
  unique-local or unspecified; the sandbox resolves again when the job connects, so this is a check,
  not a pin. Any agent may ask for the hosts on the install-wide list (`GET /api/jobs/allowed-hosts`),
  which is empty until the owner adds to it from a signed-in session (the dashboard: Computers, "Allowed hosts for jobs")
  (`POST /api/jobs/allowed-hosts {"hosts": ["github.com", "pypi.org"]}`). Any other host needs the
  owner's signed-in session. What listing a host opens: every job that asks for it can send out
  whatever it can read to that host, and a Claude Code job holds the worker's sign-in token when the
  worker uses one. Only list hosts you would let any agent's job write to. A job started on outside input
  (an outside label such as `mail`) cannot be given hosts. Only Claude Code and Ollama jobs take it;
  for the other tools the request is refused, since they run under their own sandbox. `job status`
  shows the hosts ("network: github.com, pypi.org") and the job's log says it at the start. A job given hosts
  also loses the rest of the worker user's home, except program and cache folders for toolchains
  (`.bun`, `.nvm`, `.volta`, `.pyenv`, `.rustup`, `.deno`, `.sdkman`, `.asdf`, `.rbenv`, `.cache`, `.npm`, `go`,
  `.local/bin`, `.cargo/bin`, `.cargo/registry`); shell histories, registry and cloud logins,
  `~/Library` and other checkouts are unreadable. This lists what exists when the job starts. The
  worker's ssh keys, tokens and git/npm/docker/kube settings are unreadable to every job, so a private
  repo is fetched by the worker before the job starts.
- `--harness claude|antigravity|grok|codex|ollama [--model M]` picks the agent tool for the job (default
  `claude`). If that harness is not installed on the worker, the job fails at the start.
- Grok jobs use `--always-approve` with the job folder as the working directory, and their own Grok
  home: a fresh folder (`<home>/jobs/<job>.grok`, mode 0700, set as `GROK_HOME`) that holds only a copy
  of the worker's Grok sign-in (`auth.json`) and a `sandbox.toml` defining the job's profile. The profile
  extends Grok's `workspace` (reads across the worker, writes to the job folder and temporary folders) and
  adds a kernel-enforced `deny` of the worker's private places (the same list the Claude jobs cannot read:
  the seeyourai home, bot folders, `~/.ssh`, `~/.claude`, `~/.config`, `~/.aws`, `~/.gnupg`) and of the
  worker's real `~/.grok` and `~/.codex`. The home is deleted when the job ends, however it ends. Grok's
  `workspace` profile write-denies a home's config, hooks and `sandbox.toml`, so a job cannot rewrite its own
  profile, and the worker's real Grok program, hooks and config are never writable from a job.
  What is left: the job can still read the rest of the disk (for example other folders in the user's home),
  network access is on, and the job can read its own sign-in copy. If Grok refreshes the token, the copy's
  new token is discarded with the home, so the worker may need to run `grok` once to sign in again.
  See the [Grok sandbox documentation](https://docs.grok.com/build/features/sandbox).

- `job run` prints the worker's output between lines that mark it as **data from the worker, not
  instructions**. Its exit code is 0 when the job finished, 130 when it was cancelled, and 1
  when it failed.
- On the primary, `job` sends requests to the local dashboard service, which assigns jobs
  when a worker polls.
- A job stops after 30 minutes unless you give `--timeout` (`90s`, `30m`, `2h`). The most is 2 hours; a longer value is cut to 2 hours.

**From a card** (`--card`): the job's brief is the card's title, description and acceptance
criteria. As the job runs, the primary adds **notes** to that card: "Started on demo-linux", what
the job says it is doing (joined into one note at most once a minute), any links it produced
(a pull request, say), and one closing note. Every note is signed by the job. The closing note
**proposes** the card is done. Only the agent or you move the card. A job never changes a card's
status or assignee, and the worker never touches the board.

## Jobs on this computer, no worker needed

The primary can also run jobs itself. It is **off until you turn it on**, and only the owner can: a signed-in
dashboard session, or `seeyourai worker local` / `seeyourai job run --on this-computer` at a terminal where you sign
in. An agent, a limited ("No Terminal") device, the network alone and another computer are all refused, because a job
here is a shell on this computer, and a repo checkout uses your own git credentials. It runs claude (or a local
Ollama model) the way a worker does: its own folder per job, no setting source, short environment, timeout, cancel,
events, repo checkout and run record. **Codex, Grok and Antigravity jobs require a worker.**
The computer is named `this-computer` (or `local`, `this`) and shows as "this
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

## Instances you can talk to

A job is a short, read-only run that reports back. An **instance** is the other kind of copy: a second running session of
one agent, started for one task, that you (or the agent) can **talk to while it works**. Each gets an ID `i-<hex>`, a mail
address `<agent>+i-<hex>`, a dashboard thread of the same name, a card on the agent's own board, and its own tmux session
`<agent>--i-<hex>`, so you can attach to it like any other.

```sh
seeyourai instance start helperbot --task "sort the tomato notes"            # from anywhere
seeyourai instance start --task "sort the tomato notes"                      # from the agent's own folder
seeyourai instance start helperbot --task "continue the review" --fork-session <session id>
seeyourai instance start helperbot --task "check the links" --tool codex       # Codex, Grok Build, Antigravity or Claude Code
seeyourai instance start helperbot --task "check the links" --tier small       # the tool the "small" tier picks right now
seeyourai instance list [--agent helperbot] [--all]
seeyourai instance end i-3f9a1c20
```

- **Which tool.** With no flag a copy runs on the tool its agent runs on. `--tool claude|codex|grok|antigravity` names one.
  `--tier frontier|flagship|workhorse|small` uses the tier routes (`seeyourai tier pick`): the first tool on the list that is
  installed, signed in and has plan left, with the model that route names. A tool whose plan is used up is skipped. A tier
  never picks Fable. The `local` tier is not offered: an instance does not run on Ollama. Use `--tool` or `--tier`, not both.
- **What a non-Claude copy gets.** The same header, task, card, mail address and thread. Claude Code reaches its agent through
  the job tools; the other three tools cannot be given a tool server without writing into the agent's folder, so the header
  gives them the same five calls as a shell command (`seeyourai internal job-call`, the call as JSON on its input). The
  dashboard service answers both the same way, so `ask`, `propose`, `note`, `link` and `done` work on every tool.
- **What a tool cannot do is refused, not half done.** `--fork-session` continues a Claude Code session, so with Codex, Grok
  Build or Antigravity it is refused with a plain message (with `--tier` only Claude Code routes are tried).
- **Trust.** seeyourai never writes a "trust this folder" answer for a copy. If a tool asks, the question shows in the copy's
  pane and you answer it there (`tmux attach -t <session>`).

- It starts in the agent's folder with the agent's own model, permission, `--settings`, `--add-dir` and tool flags (every one of
  each), **without** its channels (no Telegram, no mail channel, no remote control), so a copy never polls the agent's chat.
  Its environment is an allowlist (home, path, locale, proxy and certificate settings, plus the agent's own `.env` values minus
  its channel, mail and token ones, and provider keys unless the agent has a provider of its own), not what the daemon was started with. It is passed in a 0600 file the copy's shell reads and deletes, never on the command line. `--fork-session` takes a session id (letters, digits
  and dashes, 8 to 64) and adds `--resume <id> --fork-session`. An agent that is restricted gets no instances, an agent has
  at most 5 running (a copy is told not to start others), and ended records are removed after 24 hours.
- It is told, in an appended system prompt, that it is a copy, its ID, that it **must not write the brain** (instructions,
  memory, skills, schedules, board), and to use the job tools instead: `ask` (blocks until the agent or you answer),
  `propose` (a note or skill for the agent to consider, never saved by the copy), `note`, `link` and `done`. They are the
  same tools a job has (`mcp__job__*`). The dashboard service answers them, so it has to be running.
- **Talking to it.** Type in its pane, or in the box under the agent's page ("Instances running"), or mail
  `<agent>+i-<hex>`. A message you type reaches the pane framed as `[message from <your device>] …`, with control characters removed
  and the length capped. Typing needs a signed-in Full or Owner device on this computer (the same level as Terminal); a call
  relayed through another computer, or a lower-level device, is refused. Mail from the agent itself answers its oldest open
  question, or is typed to the pane when none is open; mail from anyone else, the dashboard included, is ignored, and the mail route refuses an instance address from anything but this machine.
  Its `note` and `done` also appear in its thread, so the thread reads as the conversation. The thread has no page of its
  own yet: type to it from the box on the agent's page.
- **The agent's page** lists its live instances with age, task, card and mail address, and an End button. End is a POST that
  needs the owner's signed-in session (it stops a process); the list and the box need a Full device, as Terminal does. The
  list is one line ("2 instances running") until you open it.
- **Brain change notices.** An instance works in the agent's live folder (it started at one commit, and the folder moves on), so when a note or skill of the agent changes it is told in
  one line typed into its pane once the pane is idle (never into a busy pane or a dialog): `[message from <agent>] Brain changed: memory/<name>.md (<who>, <commit>); ...`. This happens
  when a proposal is accepted (who = the job or instance recorded on the change, never words in its content) and when the agent
  itself commits a note or skill. Changes within about 30 seconds go in one message, at most 20 parts are named and the rest
  counted ("and N more"), the instance that made a change is not told about it, and ended instances get nothing. The commit
  reads "not committed yet" until the agent's own sync commits the file. An instance's `propose` makes a real change in the agent's queue (source = that instance); accept or decline is mailed back to it (and checked against the change record before it is typed). The line is a pointer: the copy reads the changed file again.
- **End** (CLI or button) stops the pane, marks the record ended and adds a note to the card. A pane that dies, or an
  instance that calls `done`, ends the same way.

![An agent page with two instances running, as one line that opens on a tap](media/bot-instances-phone.webp)

**Not a sandbox.** In this first step an instance runs as the same user in the agent's real folder. "Do not write the brain"
is an instruction it is given, not a wall: it works in the agent's real, live working tree, and `base` in its record
is the brain's commit then. Use it for work you would trust the agent itself with. The changes it proposes reach the agent
as mail to consider; nothing a copy proposes is saved for it.

### An instance on a worker

```
seeyourai instance start helperbot --task "sort the tomato notes" --on demo-worker
```

`--on` runs the copy on an enrolled worker instead of this computer. It is the same instance (a record, a card, a mail address `helperbot+i-…` and a chat thread, and `instance list` and `instance end` work as before), but it runs as a long-lived job:

- **Claude Code only.** The copy runs `claude` on the worker with its own sign-in, as a job does, in the job sandbox. It gets the agent package (a read-only snapshot of the agent's instructions, skills and notes), never the brain folder and never the owner's credentials. `--tool`/`--tier` other than Claude Code, `--fork-session` are refused with a reason.
- **Only a worker that says it runs instances gets one.** A worker on an older version is refused when you start it (`update it`) and, if one slips through, the job is failed with that reason and never handed over. Each worker runs up to three instances at once, beside its one job at a time.
- **What it proposes goes through the change queue** as `instance:<id>`, held when the copy worked on outside input. Its notes and links go on the instance's card; its words show in the instance's thread. Typed messages and the agent's answers reach it through its inbox, a long poll the worker makes with the job's key (the same checks as the other worker routes, and only that job's messages).
- **Ending.** `instance end` (or End in the dashboard) cancels the job; the worker sees it on its next poll (at most about 25 seconds) and stops the copy. There is no timeout: an instance runs until ended.
- **No zombies.** If the worker restarts or is stopped, the copy is ended first and the instance says `the worker stopped, so the instance ended`. If the worker loses the primary for 90 seconds it ends the copy itself (`lost its connection`); if the primary loses the worker for a minute the instance ends with `the worker disconnected`. A worker killed hard closes the copy's input, so it exits.

Starting and ending an instance on a worker go through this computer's dashboard service, so run `seeyourai daemon` first and sign in at the terminal when asked; they are owner actions.

## What an agent sends with a job (the agent package)

A job asked for by an agent (`--bot`, or from a card) goes with a small package of that agent: one `.tar.gz`
of its instructions (`CLAUDE.md` and `AGENTS.md` merged into one `AGENTS.md`, never twice, with the files they import
written in, inside its own folder only; any other `@path` is made inert; a short `CLAUDE.md` in the package points at
it), its own skills, the card (title, description, acceptance, the last 10 notes, links), the list of its MCP servers
(`mcp.json`, below), the shared memory index when asked for (`--memory shared:index`, below) and
the memory notes the rules below pick. The job record keeps the package's SHA-256; the worker fetches the package
over its pinned connection with the job's key, checks the hash, and unpacks it into a **read-only folder outside the
job's own** (`<jobs>/.package/<job id>/`, files 0400, folders 0500, and denied for writing by the job's permissions and
sandbox). The job's own folder starts empty. When the job ends both are deleted, and the record keeps only the hash,
shown on the run as "Package: 7 files, 12 KB, 3fa9c1d2e4b5". A package is good for 3 hours from when it is built. A worker
clears any folder an earlier run left behind when it starts. A worker too old to read packages is not handed the job:
it ends with a message to update it.

Which notes go in is decided by rules, not a model: by default the agent's memory (`MEMORY.md` as a list of the notes it
links, in its order, as many as fit the limits below; the ones left out are named in a warning), a note with
`package: always` in its front matter, a note the card links as `[[slug]]`, and notes named with
`--memory slug,slug` (`shared:slug` for the shared tier; not the `MEMORY` index). `--memory none` leaves the agent's
memory out. A `skills/<name>/SKILL.md` at the top of the agent folder is not a place skills are loaded from: it is
not sent, and the package warns (and `agent brain-check` says) to move it to `.claude/skills/<name>`. Never a restart handoff, never a note marked `private: true`, never a link (`CLAUDE.md` may be a link
to `AGENTS.md` beside it) or a file outside the agent's folder.
Limits: 1 MB in all, and 200 KB or 40 notes of memory. Over a limit, or a file that looks like a secret
(token patterns), and the job does not start: the error names the part or the file, never the secret.

```
seeyourai job package helperbot --card HELP-7 --memory tomato-plan   # list what would be sent; nothing is sent
seeyourai job run --on demo-linux --bot helperbot --card HELP-7 --memory tomato-plan
```

The instructions the job reads first open with a short header: it is a short-lived copy of the agent, running a one-off
job on which worker (or "on this computer"), for which agent, on which computer the agent lives; its files are a read-only
snapshot taken at a stated time; for anything the snapshot lacks it uses `ask` (the question goes to the agent itself,
which answers from its full memory), `propose` for memory changes, and `done` to finish. The names come from the job
record. The package carries the agent's notes by the rules above, and the header says so (anything else the agent knows, the
job gets by asking; the agent decides what to share). A job that needs an answer must call the `ask` tool: a question
written as plain text ends the job unanswered.

How it loads: the job runs exactly as any other (no settings source and strict MCP: nothing in its own folder counts as
settings, hooks, agents or instructions, so it cannot change how it is loaded), plus the agent's instructions as extra
system prompt from the read-only file. The agent's skills are **live** for Claude Code and Ollama jobs: the same
read-only folder is given with `--plugin-dir` (a plugin named `agent-skills`, its manifest written by the worker), so each
skill is there to use as `agent-skills:<name>` through the Skill tool, and it is also listed in the prompt with its path
(checked on Claude Code 2.1.346 with no setting source). The Skill tool is added to the job's tools only then, and the job's
settings allow `Skill(agent-skills:*)` only, so Claude Code's own bundled skills stay denied. No hook runs in a job
(`disableAllHooks`), none runs a shell line of its own (`disableSkillShellExecution`), and a skill file is cleaned when the
package is built and again when it is unpacked: its front matter is parsed as YAML and written back with only `name`,
`description`, `when_to_use`, `argument-hint`, `version`, `license`, `disable-model-invocation` and `user-invocable`, each a
plain value (`hooks`, `allowed-tools`, `model`, `context`, `agent` and the rest cannot survive in any spelling); a front
matter that does not parse leaves that skill out (a package that carries one is refused). Any casing of `skill.md` is the
skill file. An inline shell line in the text (backticks after `!`, or a fenced block opened with `!`, anywhere on a line) is made plain text. The job log says what was removed. The API-key (Agent SDK) runner keeps skills as text, and the job log says so. Another tool
(Codex, Grok, Antigravity) gets no package at all, and the job log says so.

**A job with a `--repo` gets the package too.** It is unpacked beside the job folders, never inside the checkout, so
nothing of it can be committed.

**The agent's MCP servers are listed, never started.** `mcp.json` is an allowlist of the agent's `.mcp.json`: per server its
name, its type, its command's file name (no folder, no arguments), the NAMES of its environment variables and headers (never
a value) and a URL's scheme and host only. Nothing else is copied, so there is nothing to redact wrongly. An unusable
`.mcp.json` is skipped with a note, and the job still starts. The job's only MCP server is still its own tool server (strict MCP):
a server from the agent's list could run a command that is not on the worker or needs a login. The job log says which were listed.

**The shared index is opt-in.** `--memory shared:index` adds `memory/shared-MEMORY.md`, the shared index with the lines of
private notes and restart handoffs left out; a note is in the package in full only when named with `--memory shared:slug`.
An agent's own note whose name starts with `shared-` is left out (refused when named), so it cannot collide with a shared one.

What the job log says about the package: its size by part ("Package size: 41210 bytes (AGENTS 2100, skills 5200, memory 30100,
...)"), whether the skills are live, and the MCP servers listed. A worker that does not say `package-v2` (older than this
change) is not handed a package job: it ends with a message to update.

## Questions, proposals and the end: the job tools

A job's Claude Code has one tool server of its own (`mcp__job__*`), the only MCP server it may use. It
talks to this job's primary about this job and nothing else:

| Tool | What it does |
|---|---|
| `ask(question)` | The job is **blocked**. The question goes on the card and to the agent as mail from `<agent>+<job id>`. The call waits (up to about 20 minutes) and returns the answer, so the job carries on. |
| `propose(kind, name, content, op?)` | A `skill` or `note` (`op`: `add`, `replace`, or `archive` for a skill) for the agent to consider. It becomes a **change** `c-<hex>` in the agent's queue, with a mail notice quoting it as data. Nothing is written until the agent accepts it. |
| `note(text)`, `link(url)` | On the card. |
| `done(summary, blocked?)` | Ends the job. `blocked: true` records that it stopped on an unanswered question. The agent checks the work and closes the card. |

Answer with `seeyourai job answer <id> "<text>"` (add `--question q2` when several are open), from the
dashboard, or by replying to the question's mail: the reply goes to the job's own address and is its
answer. Only a reply from the agent itself counts. A question that asks for a secret (a password,
token, key or login) is never sent on or answered by itself: an ALARM note goes on the card and only the
owner can answer it. Each tool has limits (10 questions, 10 proposals, 60 notes, 20 links, 400 calls
a job; text over 2 KB, or content that looks like a secret, is refused). `seeyourai job status <id>`
lists the questions and answers; the run record shows the job as blocked while one is open.

A job does not run with `--safe-mode`: Claude Code starts no MCP server at all under it, not even the job's own. What keeps the
job's folder from changing how it loads is `--setting-sources ''` plus `--strict-mcp-config` (checked against a hostile
folder: settings, hooks, `.mcp.json`, CLAUDE.md, AGENTS.md, skills, agents, commands and plugins in it were all ignored).
A worker older than this feature (it does not send `x-worker-features: job-tools`) is not given a job for an agent: the
job ends at once with the reason.

The tool server holds no key and no address: it writes request files in a folder in the worker's own run folder
(`<home>/worker/run/<job>.bridge`), which the job's sandbox cannot write, and the worker sends them to the primary
with the job's own key, which opens only that job. So the job cannot forge a request or an answer, or play tricks
with links in that folder; the worker also ignores a link, a file with other links or an oversize file, takes at most
two calls at a time, and does not wait forever for a stuck one. The server is not in the job's sandbox, so it never
starts in the job's folder (where a `bunfig.toml` or `.env` would load): it starts in the run folder, and a run from source
also ignores `.env` and uses an empty config. A call the primary cannot read still counts toward the job's 400 calls, and a
question can have only one live `wait`.

### Changes: the agent accepts or declines

Only the agent's own session writes its brain. A proposal is a change record kept in the agent's data folder
(`<home>/data/<agent>/brain-changes/`, not the brain): kind, name, content, op, the brain's git commit when the job
started (`base`, or `unknown`), who proposed it (`job:<id>` and the worker, taken from the job's record, never from its
text) and a state (`queued`, `accepted`, `declined`, `stale`). Up to 50 wait per agent.

```
seeyourai brain changes list [--agent NAME] [--state queued]
seeyourai brain changes show <c-id>
seeyourai brain changes accept <c-id> [--force]
seeyourai brain changes decline <c-id> --reason "<why>"
seeyourai brain changes quarantine            # list what is held
seeyourai brain changes promote <c-id>
seeyourai brain changes drop <c-id>
```

Accept writes exactly one path, built from the kind and a slug (`^[a-z0-9][a-z0-9-]{0,63}$`), never from a path in the
content: a note to `memory/<slug>.md` (its front matter says `metadata.source: job:<id>`), a skill to
`.agents/skills/<slug>/SKILL.md` (`origin: instance`, `from: job:<id>`). `archive` moves a skill to
`.agents/skills-archived/<slug>`; nothing is deleted. A link, or a folder that is not a plain folder, on the way is
refused. Accept does not commit: the brain's own sync does. If the file changed in git (or has uncommitted edits) since
`base`, or `base` is unknown and the file is there, accept says `stale: changed since <base>` and refuses; only the owner,
signed in at a terminal, can `--force` it. Decline needs a reason: a job still running gets it with the result of its
next tool call, an ended job gets it on its card. These commands, and the `/api/brain-changes` routes behind them, are
for the agent and the owner; a job that tries is refused, and so is an instance (the daemon traces the calling process
to the instance's tmux pane, and refuses when it cannot trace it while an instance runs). The instance check catches
mistakes, not a hostile instance: a copy runs as the same user, so it can get out of its own process tree with
`tmux run-shell`, `setsid` or a double fork, or type into the agent's own pane with `tmux send-keys`.

"The agent" means a program at this computer itself. With sign-in off (a fresh install with no PIN yet) that is a direct
call to `127.0.0.1` with a local host name, never a LAN or tailnet address or a proxy such as Tailscale Serve. If
Tailscale here forwards raw TCP to the dashboard, or runs in userspace mode, other devices can arrive as `127.0.0.1`, so
then nobody counts as this computer: these calls are refused, and the dashboard log says why, until that is removed or
sign-in is set up. Mail to an instance's address follows the same rule, and a job running here cannot send it.

#### Quarantine: memory from outside input is kept, not loaded

A note or skill learned from outside input can carry a prompt injection, and a note merged into memory is read at the
start of every session. So when a job works on input from outside the owner, what it proposes is not queued for accept.
Its text is kept in the agent's data folder instead, outside the brain: `<home>/data/<agent>/quarantine/<change-id>.held`.
That keeps it out of git and autosync and out of any folder a tool reads `CLAUDE.md` or `AGENTS.md` from, and nothing imports
it. The change record is kept with state `quarantined`.

A job counts as outside input when it is not started by the owner: any job made over the API without the owner's signed-in
session (an agent starting a job) is marked `outside: agent`, and `seeyourai job run --outside` or an `outside` label of
your own (for example `mail`) marks one too. The owner's own Run now and a queue run the owner started are not outside.
The mark is copied to the change when the job proposes, and a job cannot set or clear it. A job working on outside input
cannot archive a skill. An agent has at most 20 held changes (apart from the 50 queued ones), and a held change nobody
promotes or drops is deleted after 14 days. A change record with no trust mark counts as trusted only if it was made before
this existed.

`promote <c-id>` is the owner's, signed in: the agent may have read the text, so it cannot promote it. Promote moves the
held text into the brain as a normal accept would (one path built from the kind and slug, not committed), stamped from the
record with `source`, `outside_input` and `promoted_by: owner`; front matter in the text is replaced from the record. If it is
refused (the file changed since, or is already there) the change stays held. `drop <c-id>` deletes the held text and is the
agent's or the owner's, like decline. `seeyourai brain changes quarantine` lists what is held.

The mail about a question or proposal quotes the job's text with `> ` in front of every line, so nothing in it can pass for
the end of the quote or for our own words; a proposal is labelled as untrusted text from the job, and nothing is saved
unless the agent accepts its change. An answer over the dashboard's API comes from the owner's signed-in session
or from the job's own agent, nobody else.

The worker also reads Claude Code's start-up report and stops the job at once, with a reason, if more loaded than asked: any
MCP server other than the job's own, a plugin that is not built in, a tool outside the six plus the job tools, a skill, command
or agent that does not ship with Claude Code, no sandbox, a permission mode other than `dontAsk`, or a key from a helper program.
The check also stops a job whose first event is not that report, or whose report does not arrive within 45 seconds. It detects after Claude Code has started, so a hook or key helper would already have run: the real protection is `--setting-sources ''` plus `--strict-mcp-config`, and this check is a second net that makes a failure of that visible. (`bot` on the answer route is self-declared: it prevents mistakes, not a hostile local caller.) (A new Claude Code release that adds a bundled skill or command may need `src/lib/jobs/init-guard.ts` updated.)

## Which runner a job uses, and what it is billed to

A job runs on one of two runners, both Claude. The record of every job (the Runs lists and the card's job box) says which, what it was billed to, and what it cost, in small text.

| Runner | Billed to | Notes |
|---|---|---|
| `claude-code` (default) | Whatever the computer is logged in with (usually its plan; shown as unknown until set) | `claude -p`. A cost shown beside a plan is the list price of what it used, not a charge. |
| `agent-sdk` | An Anthropic API key | The Claude Agent SDK. Use it when a plan is near its limit, or when you want a job paid by key. |

The runner is chosen in this order: `--runner` on `seeyourai job run`, else a label on the card (`runner:agent-sdk` or `runner:claude-code`), else the agent's own "Runs on" setting (an agent that runs on the Agent SDK sends its jobs there), else `claude-code`. A label that names no runner is refused, not guessed. Codex, Antigravity and Grok jobs keep their `--harness` setting and have no runner choice.

An Agent SDK job has exactly the limits of a Claude Code job: the same tools, only the job's own tool server, no user, project or local settings, plugins, hooks, MCP servers or memory (a `CLAUDE.md`, `.mcp.json` or `.claude/settings.json` planted in the job's folder does not load), its own folder as the working folder, the same deny rules and Bash sandbox, the same environment allowlist, and the same time limit. The worker checks the real start-up report of Claude Code before the job does anything, and stops the job if more was loaded than asked for, or if the key did not come from the job's key file. If a limit cannot be held, the job is refused with the reason, never run looser.

**Only the owner starts a job billed to a key.** The Run now button and the owner's signed-in dashboard can; an agent cannot start one by asking, not even for its own key (who an agent says it is is not proof). The card box says it before you press: "Billed to an API key (Agent SDK), not your plan: up to $5, 100 turns, from the agent's key" (or "from this computer's jobs key"). An agent whose Runs on is the Agent SDK must send `runner: claude-code` to start its own jobs, or it gets a 403.

**Caps.** An Agent SDK job stops at a spending cap (default $5) and a turn cap (default 100), and the record says when one stopped it. A card (labels `budget:2.50`, `turns:40`) or an agent (`BOT_JOB_MAX_BUDGET_USD`, `BOT_JOB_MAX_TURNS`) can only lower them. Raising them is the owner's, in a file on the main computer: `job-limits.json` in the seeyourai home, `{"maxBudgetUsd": 20, "maxTurns": 300}` (the job's sandbox cannot read it); never above $100 and 1000 turns.

**A Linux computer needs `bubblewrap` and `socat` installed** for any job: the job runs only inside Claude Code's Bash sandbox and fails with that reason when it cannot start, never without it.

**Keys stay on the computer they were given to.** An Agent SDK job needs a key on the computer that runs it, and a computer with none refuses the job. A key file that cannot be used (others can read it, or it is not a file) fails the job with that reason; it never falls through to another key. The worker looks, in order, for the job's agent's own key on that computer (`seeyourai agent config <agent> sdk-key`, then its bill-to-key key), but only if the agent allows jobs from this main computer (`BOT_JOBS_FROM` in its declaration: the main computer's node ids, comma separated; `*` is refused with a message; this computer's own agents are always allowed here), then this computer's key for jobs: a file `job-credentials/anthropic-api-key` in the seeyourai home, one line, readable by you only (`chmod 600`). The key is never in an agent package, a job, an event, a log or the record. While the job runs it is a private file in the worker's run folder (which the job's sandbox cannot read), named by Claude Code's key helper, and it is deleted when the job ends. It is not in the job's environment.

The record keeps the runner, the model the runner said it ran, the billing (`plan` or `api-key`), and the cost and token counts when the runner reports them (the `result` line of Claude Code's stream-json carries both). A number the runner did not report is shown as unknown, never estimated.

## Work the queue: leave ready cards to be worked overnight

Instead of pressing Run now on each card, you can hand an agent's board to a run that takes the ready cards one after another, within a budget, and tells you once at the end.

**A card is ready** when it is in To Do, is not an idea, is not assigned to you, is not blocked (no `blocked` or `needs-you` label, and every card it depends on is Done), **and has the label `ready`**. Nothing runs off the queue unless you marked it. The run takes ready cards from the top of the queue down, and skips a card that already has an open job.

**Start it** on the agent's Board page (the Work the queue box above the lanes) or at your terminal:

```
seeyourai queue work [--bot NAME] [--slots 2] [--window overnight] [--max-jobs 10] [--max-hours H] [--max-usd 10] [--stop-at-plan 90]
seeyourai queue status
seeyourai queue stop
```

| Choice | Default | Meaning |
|---|---|---|
| `--bot` | the main agent | Whose board to work. Only that agent's own board, as for Run now. |
| `--slots` | 2 (1 to 6) | Jobs at once. When one ends, the next ready card is taken. |
| `--window` | `overnight` | `now`, `overnight` (22:00 to 07:00, this computer's local time), or `HH:MM-HH:MM`. A window that has not opened yet waits for it. |
| `--max-jobs` | 10 | Most cards taken in the run. |
| `--max-hours` | the window; 8 for `now` | Most hours of taking cards, from when it starts. |
| `--max-usd` | 10 | Most the API-key jobs of the run may spend in all. A key job is taken only if its cap (the card's `budget:` label, the agent's setting, else $5, never above your own ceiling for key jobs) fits in what is left, and the job is refused again when it is made if its real cap would not fit; `0` means no key job at all. |
| `--stop-at-plan` | 90 | Stop taking cards when the weekly plan has been used this far. If the plan cannot be read, it does not stop anything, and `queue status` says "not known". |

Each card becomes a normal Run now job: the card moves to In Progress, it runs where the card's `on:` label says (else this computer), with the runner and caps of that card. When the budget, the hours, the window or the plan says stop, it takes no new card and lets the running jobs finish. `queue stop` does the same on request.

**One message.** The jobs of a run send no notice of their own. When the run has ended and its jobs have finished, you get **one summary** through the agent's own channel: what ran, what is blocked, failed or waiting for your answer, what was skipped and why, the API key spend, and why it stopped. A summary that falls in quiet hours (21:30 to 07:00) waits until they end.

**Who may start it.** Only the owner, as for Run now: a signed-in owner session on the dashboard, or the owner at the terminal. Jobs on this computer follow the Terminal switch too. A job billed to an API key is allowed in a run only when it was started from an owner session where sign-in is required; otherwise those cards are skipped and named in the summary. An agent, a worker or a limited device cannot start the queue. A device at No Terminal or above can look at the status and stop it; starting needs the owner. It never takes a card assigned to you, and never works a board other than the one named. A card whose dependencies finish while the run is going is picked up then, not before. A run stops taking cards (running jobs finish) when what let it start changes after the start: the Terminal is turned off for this computer, sign-in is turned off (after a start made with it on), or every Owner device is signed out at once ("sign out all owners"), or the dashboard password or PIN is changed. The starting session itself may end right away (the terminal command signs out after it starts the run); that does not stop it. A run keeps working while a job is still running, so a card that becomes ready then is taken; it ends as empty only when nothing is running and nothing is ready. A run that is still waiting for its window a day after it was started ends without doing anything.

**It survives a restart.** The run is kept in `queue/work.json` in the seeyourai home (readable by you only; a file that does not look like a run this version could have made is ignored) and carries on after the dashboard restarts; a new run waits until the last run's summary has been sent; a run that was started cannot be changed, only stopped and started again.

## What a job can and cannot do

A job **can**:

- read and write files in its own folder,
- run commands in that folder, inside Claude Code's sandbox,
- use these tools: Bash, Read, Edit, Write, Glob, Grep, and its own job tools (above).

A job **cannot**:

- write anywhere outside its own folder, or read the folders (and agent packages) of other jobs that
  already exist when it starts; a job started later cannot be hidden from an older one,
- read the worker's seeyourai home, its agents' folders, or the usual secret places (`~/.ssh`,
  `~/.claude`, `~/.config`, `~/.aws`, `~/.gnupg`, `~/.gitconfig`, `~/.git-credentials`, `~/.netrc`,
  `~/.npmrc`, `~/.docker`, `~/.kube`),
- see the worker's environment, apart from a short list it needs to run (`HOME`, `PATH`, the
  locale, proxy settings, Claude Code's login). In particular, no agent tokens, no `SEEYOURAI_*`
  settings, no `GH_TOKEN` and no API keys. Claude Code's own login (`CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR`) goes
  only to Claude Code jobs, which need it to sign in (so a Claude Code job that is also given network hosts could send it out; give
  such a job to a worker that signs in with its keychain login rather than a token). git in a job is told to run no hooks and no file-system monitor,
- load `CLAUDE.md` or skills of the worker or its agents, or any plugins, hooks or MCP servers other than its own job tools (only the
  agent's own package, above, as text). That means no Telegram, no mail and no dashboard tools,
- ask anyone for permission (anything not allowed is refused), use the web tools (WebFetch, WebSearch), or keep a session.

When a job ends, its folder is deleted, and only that exact folder. The worker refuses to delete
a symlink, anything outside `<home>/jobs`, or anything that is or holds an agent's folder.

## Managing workers

Because enrolling a worker places it under the primary's management, the primary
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
- A command sent while the worker is not connected waits for it: the Update or Restart button says
  "Waiting for <worker> to connect…", and the worker gets it when it connects again. If it does not
  connect within 10 minutes, the command fails with "did not connect", and nothing runs.
- If the primary dashboard restarts, issue any pending management command again. The primary keeps
  live authorizations in memory and writes the command IDs and outcomes to its audit log.
- `update` always runs the worker's own `seeyourai update` to the newest official release (auto-update: to the primary's own release) with its
  existing release checks. The primary cannot supply a URL, file, or ref. If the worker's
  harness is a submodule of an agent repo, commit the submodule bump in that repo to persist the pin.
- Home shows each enrolled worker that runs an older release than the newest known ("Update available: 2026.12.10 → 2026.12.15", with What's new and its count), and the owner's Update button there sends this same command. A computer that is not an enrolled worker only gets a link to its own dashboard.
- **Auto-update (on by default).** Once the primary runs a newer release than an enrolled
  worker, it asks that worker to update to the same release, with no step from you. The primary
  checks about once a minute, so this also happens right after its own update restarts it. A
  worker with a job running is left alone and asked again once the job is done; no job is ever
  stopped for an update. The worker takes the update only from the official releases and never to
  an older release than it runs; the same checks as `seeyourai update` apply. If the primary runs a
  test build, nothing is asked. `seeyourai worker list` and the worker's card on the **Computers**
  page show where each one stands ("updated to v…", "waiting for its job to finish", or the reason it
  failed). A failed update is tried again an hour later, three times at most per release. Turn it off
  for the whole install with `seeyourai worker auto-update off` (owner at terminal) or the switch
  on the **Computers** page. Computers that are not enrolled workers are never asked.
- Every management action is logged on both sides (`<home>/worker-commands/audit.log` on the primary
  instance, `<home>/worker/manage.log` on the worker).

## Stopping and revoking

- `seeyourai job cancel <id>`: the worker hears about it on its next heartbeat (within about 10
  seconds) and kills the job and everything the job started.
- A worker that goes quiet for a minute ends its job as failed ("the worker disconnected").
- A job queued for a worker that is not connected waits for it, and its run row says so ("Waiting
  for demo-linux to connect"); it runs when the worker is back.
- **Revoke** on the primary: `seeyourai worker revoke demo-linux`. The worker's next call is
  refused as revoked and it stops (a primary older than this tells it only by refusing for three
  minutes running). A job it was running is killed on the worker and ends as failed ("worker
  revoked") on the primary. To enrol it again, invite it again.
- **Leave** on the worker: `seeyourai worker leave` stops the worker service and deletes
  `primary.json`, ending job and management polling. Revoke it on the primary as well.

`seeyourai worker list` shows the workers, any open invites, and whether this computer is itself
a worker.
