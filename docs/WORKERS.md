# Workers: another of your computers runs jobs for this one

*Experimental.*

**On this page:** [Quickstart](#quickstart) · [When it goes wrong](#when-it-goes-wrong) · [Before you start](#before-you-start) · [Enrol a worker](#enrol-a-worker) · [Hand it a job](#hand-it-a-job) · [Jobs on this computer](#jobs-on-this-computer-no-worker-needed) · [Job tools](#questions-proposals-and-the-end-the-job-tools) · [Runners and billing](#which-runner-a-job-uses-and-what-it-is-billed-to) · [Limits](#what-a-job-can-and-cannot-do) · [Managing workers](#managing-workers) · [Stopping and revoking](#stopping-and-revoking)

**Longer guides:** [Instances you can talk to](WORKERS-INSTANCES.md) · [The agent package](WORKERS-AGENT-PACKAGE.md) · [Quarantine](WORKERS-QUARANTINE.md) · [Work the queue](WORKERS-QUEUE.md)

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
- `job fetch` puts the job's commits on a new branch `job/<id>` in your checkout; main and your current branch are untouched. A job without `--repo` has no commits to fetch. If your checkout is behind (it lacks the commit the job started from), it runs `git fetch` from the checkout's own remote once and tries again.
- In the dashboard: **Runs**, then tap the run. It shows the output, any open question to answer, and the `job fetch` command for its commits.

Further reading: [How work flows](HOW-WORK-FLOWS.md) is the idea and the pictures. The rest of this page is the reference.

## When it goes wrong

Each entry is what you see, why, and what to do. `seeyourai job status <id>` and `seeyourai job logs <id>` show the reason a job ended.

**The worker is asleep or off, and the job stays queued.** The run row says "Waiting for demo-linux to connect". The worker dials out, so a computer that is asleep, offline or has its worker service stopped never asks for work. Wake it, or start the service, and the job runs when the worker connects. Check with `seeyourai worker list`; a worker that went quiet for a minute while running a job ends that job failed ("the worker disconnected"). To stop waiting, `seeyourai job cancel <id>`.

**A queued job gives up after 3 hours.** If no worker takes a queued job within 3 hours (change it with `--queue-timeout`), it ends failed with "no worker took it in 3h: demo-linux last seen ...". Bring the worker back, then run the job again; or pick another with `--on`. `job run` warns when you submit: "demo-linux last seen 2h ago; queued until it connects (gives up after 3h)". A worker never seen shows "not seen since this computer started".

**The repo cannot be cloned or fetched.** The job fails at the start with "git clone failed: ... Repository not found" (or "git fetch failed"). The clone is made by the worker, with the worker's own git credentials, and git never prompts. Fix it on the worker: the repo URL is right, the worker's ssh key or credential helper can read it, and for ssh the host is in the worker's `known_hosts`. When git said "permission denied" or "host key verification failed" the message ends with a hint saying so. A first clone that takes longer than 15 minutes ends "git clone timed out after 15 min".

**The worker has no sandbox.** The job fails at the start with "this computer has no sandbox for it (sandbox-exec on macOS, bwrap on Linux)" or "the sandbox was not on", and never runs unsandboxed. On Linux install `bubblewrap` (for example `sudo apt install bubblewrap`) on the worker and run the job again. A repo job that cannot pack its commits for the same reason says "refused, this computer has no sandbox to pack them in".

**"the package has expired".** The agent package a job carries is good for 3 hours from the moment the primary builds it. A job that waited longer than that for its worker, or started late, is refused it. Run the job again; a new package is built.

**A question is never answered.** A job that calls `ask` is blocked and waits up to about 20 minutes for the answer. `seeyourai job status <id>` shows "blocked" and the exact command to answer, which is `seeyourai job answer <id> "..."` (add `--question q2` when several are open). Only the agent that started the job, or you signed in, may answer. A question that asks for a secret is never passed on: only you can answer it. A job that writes its question as plain text, not through `ask`, ends unanswered; ask it again with the answer in the words.

**The commits did not come back.** `job status` says "the worker stopped before it sent the commits". The worker packs a repo job's commits when the job ends; if it was stopped, restarted or lost its connection first, they are gone with the checkout. Run the job again. When the worker was still running but could not pack or send them (a change over 50 MB, a refused link, the primary not taking them), it keeps the checkout for 3 days (at most 5 are kept) and the result says on which computer and where. A change over 50 MB is not sent and the result says so; ask for smaller steps.

**The job is "done" but ended asking a question.** Its final plain-text answer ended in a question without using the `ask` tool, so no one could answer it. Run it again with the answer in the prompt, or tell it to use the `ask` tool.

**The start-up check stopped the job.** The worker reads Claude Code's start-up report and ends the job at once, as failed, if more was loaded than the job asked for: another MCP server, a plugin, a skill or command that does not ship with Claude Code, no sandbox, or a key from a helper program. It also stops a job whose first event is not that report, or whose report does not arrive within 45 seconds. The reason is the job's failure reason, so `seeyourai job status <id>` and `job logs <id>` say what it found (for example "the sandbox was not on"). A message like "Claude Code 2.x added skills 'x'; update the allowlist" means a new Claude Code release added something bundled: update seeyourai, then run the job again. Otherwise remove what the worker's Claude Code loads (an extra plugin or hook) and run again.

**A job timed out.** It ends failed with "timed out after 1800s" (exit code 1). A job stops after 30 minutes unless you give `--timeout` (`90s`, `30m`, `2h`); the most is 2 hours. Run it again with a longer `--timeout`, or split the work into smaller jobs.

**Ctrl-C on a `job run` does not stop the job.** Pressing Ctrl-C while `job run` follows a job detaches: the job keeps running on the worker, and the command prints the `seeyourai job status <id>` and `seeyourai job cancel <id>` commands. It exits 130. To end it, run the cancel command.

## How it works

A **worker** is another computer of yours, on the same tailnet, that runs one-off jobs for this
one. The computer your agents live on is the **primary**. An agent on the primary hands a job to a
worker ("build this branch and run the tests"). The worker runs it and sends the output back, and
the agent reads it.

- The worker **dials out** to the primary and asks for work. Nothing on the worker has to be
  reachable from anywhere.
- It runs **several jobs at once** (see [Jobs at once](#jobs-at-once-on-a-worker)). Each job is a
  fresh one-off `claude -p` in its own empty folder, `<home>/jobs/<id>`, which is deleted when the
  job ends. Nothing is shared between two jobs: each has its own folder, settings file, key,
  tool bridge, event stream and cancel.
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
- On Linux, Claude Code's sandbox needs `bubblewrap` (the `bwrap` program) and `socat`:
  `sudo apt install bubblewrap socat`. Without them a job, and the worker's self-check, fails at the
  start with "Claude Code's sandbox needs socat on Linux: install it (for example: sudo apt install socat)"
  and doesn't run unsandboxed.
- On Ubuntu (24.04 and later, including 26.04), AppArmor blocks a part of Claude Code's sandbox. See
  [Linux: Ubuntu's user-namespace restriction](#linux-ubuntus-user-namespace-restriction) below.

## Linux: Ubuntu's user-namespace restriction

On Ubuntu, `kernel.apparmor_restrict_unprivileged_userns` is `1` by default. `bwrap` still starts, but
nothing it starts may create the nested user namespace that Claude Code's Bash sandbox needs, so every
Bash command in a job fails before it runs. seeyourai detects this by running a real probe of the system's
`bwrap`, with no root needed: at `seeyourai worker join`, at `seeyourai worker start`, and in
`seeyourai doctor` (a "Job sandbox" row, shown only when there is something to say). Where the system's
`bwrap` works (other distributions, or Ubuntu with the restriction off), nothing is asked and nothing
changes.

When it is needed, run once on the worker, at a terminal:

```
seeyourai worker sandbox install
```

Run it as the worker account, not with `sudo` (it refuses as root, and asks for your password itself). If the
account's primary group has other members, it names how many and stops, because they could run the copy too;
give the worker its own account and group, or add `--allow-shared-group` if you accept that.

It prints the exact script it will run as root, then runs it with `sudo` (which asks for your password).
Without a terminal it only prints the script and the command; it never runs `sudo` unasked, and an agent
can't run it. The script is safe to run again. It changes only these places:

| Path | What |
|---|---|
| `/usr/local/libexec/seeyourai/bwrap` | a copy of `/usr/bin/bwrap`, owned by root, runnable by root and by the worker account's primary group |
| `/usr/local/libexec/seeyourai/refresh-bwrap` | the script that re-copies it |
| `/etc/apparmor.d/seeyourai-bwrap` | an AppArmor profile for that one path that allows user namespaces |
| `/etc/apt/apt.conf.d/80seeyourai-bwrap` | an apt hook that runs `refresh-bwrap` after package changes |

Ubuntu's own profile for `/usr/bin/bwrap` and the machine-wide setting are left as they are.

Who this affects, plainly: this lets programs run by the worker account create user namespaces (as on
Ubuntu before 23.10 and most other Linux systems); other accounts keep Ubuntu's restriction. Running the
worker as its own account narrows this further. The copy can be run by its full path by any process of
that account and its primary group: an agent's Bash, an npm postinstall, any session of that account, not
only jobs. Putting its folder first on a job's PATH only decides what Claude Code picks by default; it is
not a fence. Inside a job, Claude Code's own sandbox still applies (read-only disk except its folder, the
deny-read list, the network allow list).

Before each Claude Code job the worker checks that the copy exists, is owned by root, can't be written by
group or others, is identical to `/usr/bin/bwrap`, and passes the probe. If not, the job is refused at the
start, before any model call, and never runs unsandboxed:

- not installed: "Claude Code's sandbox can't start here: Ubuntu's AppArmor blocks its nested user
  namespace. Run once on this computer: `seeyourai worker sandbox install` (asks for your password)."
- out of date (bubblewrap was updated without apt): "seeyourai's copy of bwrap differs from
  /usr/bin/bwrap … Run: `seeyourai worker sandbox install`."

To remove it: `seeyourai worker sandbox uninstall` (the same way: prints the script, runs it with `sudo` at
a terminal). `seeyourai worker leave` says when it is still installed. The reasoning and the options
that were rejected are in `docs/design/linux-worker-sandbox-apparmor.md`.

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
seeyourai job fetch ID --files DIR  # copy the files a job brought back (a video, screenshots, a zip) into DIR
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
(left out, it routes the same way; `--here` keeps it on this computer). It may start a copy of itself only, never another agent's, and never from inside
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
  then says "N commits ready: seeyourai job fetch <id>", with what they change: files changed, lines added and removed,
  and the 10 biggest files with their own counts (worked out by the worker with `git diff --numstat` against the commit the
  job was given; counts and file names only, never contents, at most about 2 KB). The same summary is in the job-ended
  notice and mail, and in the closing note on the job's card. Run that in your own checkout of the repo (or add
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
- `--web` gives the job **web search** (Claude Code's WebSearch tool). The search is made by Anthropic's API, not by
  the worker, so no network is opened on the worker and the sandbox stays as it is. Only the owner's signed-in session
  (or the owner at their own terminal, who signs in) may start one: an agent asking is refused with a message telling
  it to ask the owner. A job on outside input cannot be given it; it works for Claude Code jobs run by `claude -p` only
  (not Ollama or another tool, an instance or the API-key runner). What a search returns is outside input: the job's
  instructions get one line saying it is untrusted data, and what the job can read could go out in a search, so a
  `--web` job loses the rest of the worker user's home as a job with hosts does (above). `job status` shows
  "web: on", and the job's log says it at the start. A worker too old to give web search ends the job with that reason.
  **WebFetch is not given, and `--web-fetch` is refused:** Claude Code fetches a page from the worker itself, outside
  the job's sandbox and its host list, so it could reach this computer, the LAN or the tailnet. It stays off until
  those fetches can be held to public hosts. A job that must reach a known site uses `--allow-host`.
- `--needs browser` runs the job only on a computer that reports a **usable headless browser**: a Chromium that
  Playwright installed (in `PLAYWRIGHT_BROWSERS_PATH`, or Playwright's cache folder) or `chrome-headless-shell` on the
  PATH. Each worker says so in its info report (`browser: true`). The router picks among those computers only, and a
  named `--on` computer must report one too. When none does, the job is not started, and the refusal says what is
  missing ("No computer has a usable browser ...: install one on a worker (bunx playwright install chromium)"). This is
  a headless browser with no logins; a browser signed in to the owner's accounts is a separate thing.
  On a computer the owner marked trusted, before Claude Code or Ollama starts the agent, the worker checks that the
  job's Bash sandbox can launch the selected executable and, on Linux, bind `127.0.0.1`. A failed check ends the job
  with the reason. On macOS a browser job cannot bind any port (see below), so it drives the browser over its
  debugging pipe and cannot start a local test server. On an untrusted computer nothing is widened and nothing is
  checked: the job runs as before. The job log and
  worker instructions give the executable path to use with Playwright. Other harnesses end the job with a
  preflight error because they use different sandboxes.
- **Repos trusted to install, and `.seeyourai/job.json`** (the setup step below uses them). The
  install-wide list of repos trusted to install works like the allowed-hosts list: any agent reads it
  (`GET /api/jobs/trusted-repos`, or `seeyourai job repos list`), and only the owner's signed-in session changes
  it (`POST /api/jobs/trusted-repos {"repos": ["https://github.com/owner/repo"]}`, `seeyourai job repos allow URL`
  / `remove URL` at the owner's terminal, or the dashboard: Computers, "Repos trusted to install"). It is empty
  until the owner adds to it. Every spelling of a repo is one entry: the https and ssh forms of a GitHub repo
  match, `.git` and a trailing slash are dropped, and GitHub names are not case-sensitive. A URL with
  credentials, a port, a query or a local path is refused. A repo's `.seeyourai/job.json` describes its setup:
  `{"setup": {"run": "bun install", "cache": {"key": ["bun.lock"], "paths": ["node_modules"]}, "hosts": ["registry.npmjs.org"], "timeout": "10m"}}`.
  The file is at most 8 KB and an unknown key is refused. `run` is one non-empty line under 1000 characters;
  cache `key` and `paths` are relative paths with no `..`; `hosts` follow the allowed-hosts rules above;
  `timeout` is like `90s`, `10m` (default 15 minutes, at most 30).
- **Setup before the agent.** A repo job can install its dependencies before the agent starts. Setup runs only
  when all of these hold: the job has `--repo`, fetched over https or ssh (a plain `http://` URL never gets one); the
  repo is on the list of repos trusted to install on the computer that queued the job (checked when a worker takes
  the job); the worker is a Mac; and either the repo's `.seeyourai/job.json` at the job's
  ref parses, or the owner gave `job run --repo URL --setup "CMD"`. `--setup` is the owner's alone, like a host off
  the allowed list: an agent asking for it is refused, a repo not on the trusted list is refused, and the owner's
  command replaces the file's `run`. Anything else gets no setup, exactly as before. A repo that is not trusted but
  has a `job.json` gets one line in the job log, "Setup skipped: repo not on the trusted list", and the job goes on.
  On a computer the owner marked trusted, the repo list and the host lists do not apply to jobs you or your agents
  start (see "Trusted computers"); a job on outside input keeps them.
  The worker reads the file as data, before anything runs: a link (the file or the `.seeyourai` folder), anything that
  is not a plain file, a file over 8 KB, bad JSON or an unknown key is refused with the reason, and the job fails.
  What setup can reach:
  - **Network:** only the `hosts` in `job.json`, plus the job's `--allow-host` hosts, each also on the allowed-hosts
    list (a `job.json` host off the list fails the job; an `--allow-host` host off the list is left out of setup,
    with a note). HTTPS only, port 443. The setup sandbox may open one connection: to a proxy the worker runs on
    loopback for that job (`HTTPS_PROXY` points at it, with a token for that job; a request without it is turned
    away). The proxy holds its port on both 127.0.0.1 and ::1, and accepts `CONNECT` to a listed name only (never an
    address), resolves it, refuses it if any address is loopback, private, link-local, shared or unique-local (the
    same checks as `--allow-host`), and then connects to the address it checked. Everything else, including other
    loopback ports and the local network, is closed by the sandbox. Any refused connection fails the setup, even if
    the command then succeeds.
  - **Secrets:** none. `HOME` and the temp folder are fresh folders inside the checkout (`.seeyourai-setup/`, ignored
    by git), the environment is only `PATH` (absolute entries only), those folders, the proxy and a few plain
    settings (no tokens, no `SSH_AUTH_SOCK`, no git config or credential helper, `HUSKY=0`). Unreadable: the rest of
    the worker user's home except toolchain folders (as for a job given hosts), the whole seeyourai home and jobs
    folder (every other job's checkout, including one made while setup runs; only its own checkout is open), and
    also `~/.cache`, nvm's global `npmrc` folders, Go's module cache, `/private/tmp`, `/private/var/folders` and
    `/Volumes`.
  - **No way out through the system:** setup may look up only a few system services (user names, logging,
    certificate checks, network settings). Launch Services (`open`, `.command` files), Apple events (`osascript`),
    the pasteboard, preferences (`defaults`), the keychain, launchd jobs and DNS are closed, as are other terminals
    (`/dev/ttys*`: a bot's tmux pane, the owner's shell), device drivers, registering services and shared memory,
    and it cannot look at or signal the user's other processes. It may have at most 512 more processes than the
    user had when it started, and each process at most the time limit in CPU seconds; it cannot raise either.
  - **Writes:** only the job's checkout, and never its `.git` (a filter or hook planted there would run outside any
    sandbox later). After setup the worker checks `.git` again (no links, no redirects, no config that runs a
    program) and fails the job if it finds one. Any program it can read may run.
  - **Time:** the file's `timeout` (15 minutes by default, 30 at most), apart from the job's own. At the limit, or
    when the job is cancelled, setup and everything it started is killed.

  Setup output streams into `job logs` (lines start `setup |`, up to 300 lines), and all of it, capped at 2 MB, is in
  `.seeyourai-setup/setup.log` in the checkout, where the agent can read it. When setup exits non-zero, times out or
  was refused a host, the job ends **failed** before the agent starts: the reason is one line ("setup exited 1",
  "setup timed out after 900s", "setup tried to reach evil.example.com ..."), and the result has the last 40 lines
  of the log. When it succeeds, the agent runs as before, with no network beyond its own `--allow-host`, and what
  setup installed (for example `node_modules`) is in the checkout. The job log, `job status` and the jobs API say
  "owner command" rather than repeating the owner's `--setup` text (it is kept with the job on the computer that
  queued it, and sent to the worker). The sandbox is macOS's `sandbox-exec`. On
  Linux, setup is refused for now (the job fails with that reason): the Linux sandbox does not yet close the Unix
  sockets (the user's D-Bus, docker) a setup command could use to run things outside it. Nothing is cached between
  jobs yet: each job installs again.

  What setup leaves behind: when it ends, its process group is killed, then any process that left the group, and
  then every running process of the worker user, started since setup began, whose own sandbox may still write the
  checkout. A small compiled helper lists the processes, asks macOS (`sandbox_check`) and kills in one step, pass
  after pass, until two whole passes in a row find nothing, so a process that keeps forking a new copy of itself is
  still caught; if it cannot settle, or cannot run, the job fails. The agent package is unpacked only after that,
  and the agent's own sweep at the end of the job counts from when setup began. Known limits: setup runs as the
  worker user, not a user of its own; a file it opened for writing before it ended stays writable through that open
  file until it is killed; and another sandboxed program of the same user that happens to be allowed to write the
  checkout and starts during setup would be killed too.
- `--harness claude|antigravity|grok|codex|ollama [--model M]` picks the agent tool for the job (default
  `claude`). If that harness is not installed on the worker, the job fails at the start. A `--repo` job needs a
  sandboxed harness (Claude Code, Grok, Ollama or the Agent SDK runner): Codex and Antigravity run with their
  sandboxes off, so a repo job for them is refused by the primary, and again by the worker.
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

### Files a job brings back

Some work is not a commit: a screen recording, screenshots, a built site, a report. A one-shot job can bring files back
with its result. Its task tells it about one folder in its working folder, `.seeyourai-files`; whatever it leaves there,
flat, comes back. The folder's own `.gitignore` keeps it out of the job's commits.

```sh
seeyourai job status j-abc123
# 2 files came back: seeyourai job fetch j-abc123 --files <folder>
#   login-flow.mp4  video/mp4  4.2 MB
#   home.png  image/png  310 KB
seeyourai job fetch j-abc123 --files ~/Downloads/j-abc123
# 2 files copied to /home/demo/Downloads/j-abc123. They came from another computer: open them as you would a download.
```

- When the job and everything it started has ended, the worker (outside the sandbox) reads the folder and sends each
  file to the primary with the job's key, before the job's end report. The primary checks each one again and keeps it
  with the job for two weeks, like its commits; then it is removed, and `job status` says so.
- **Only plain files, directly in the folder.** A link, a subfolder, a device, a hard link, an empty file or a name with
  anything but letters, digits, `.`, `_` and `-` (at most 100, not starting with a dot) is left out. A site goes as a `.zip`.
- **Caps:** 25 MB a file, 50 MB a job (the same as its commits), 20 files. A file over a cap is left out; the rest still come.
  Everything left out is listed by name with the reason in `job status`, on the card and on the job's page.
- `job status`, `job logs` and the end of `job run` list each file's name, type (from its name) and size; the closing
  note on the card does too. The job-ended notice gives only the count, the kinds and the size, never the names (a name
  such as `example.com` would be a link in a chat app).
- **In the dashboard**, the job's page (Runs, then tap the run) has a Files part: pictures (png, jpg, gif, webp) and
  videos (mp4, webm) are shown; every file has a Download link, and the `job fetch --files` command is there to copy.
  The files are read from `GET /api/jobs/<id>/files/<name>`, with the same access as the job's log. Nothing a job sends
  is ever served as a page or a script: only those picture and video types go out as themselves, everything else
  (HTML and SVG included) as an `application/octet-stream` download, always with `nosniff` and a sandbox policy.
- `job fetch --files DIR` makes `DIR` when it is missing and never overwrites: a name already there stops the copy before
  anything is written.
- Not covered: a live, running site (try it on the worker itself), files from a copy you talk to (`instance`), and jobs
  started by an older primary or run on an older worker, which work as before, without files.

## Jobs on this computer, no worker needed

The primary can also run jobs itself. It is **off until you turn it on**, and only the owner can: a signed-in
dashboard session, or `seeyourai worker local` / `seeyourai job run --on this-computer` at a terminal where you sign
in. An agent, a limited ("No Terminal") device, the network alone and another computer are all refused, because a job
here is a shell on this computer, and a repo checkout uses your own git credentials. On a computer you marked
**trusted** (see "Trusted computers"), it is on unless you turn it off, and your own agents on this computer may
start jobs here too. In practice that means **any program on this computer** that can reach the dashboard on
loopback can start a job here, the same as anything that can open the Terminal. A limited device, the network alone, a
job (or its setup step) and the Terminal switch turned off are still refused. It runs claude (or a local
Ollama model) the way a worker does: its own folder per job, no setting source, short environment, timeout, cancel,
events, repo checkout and run record. **Codex, Grok and Antigravity jobs require a worker.**
The computer is named `this-computer` (or `local`, `this`) and shows as "this
computer" in runs; those three names cannot be enrolled as workers.

```sh
seeyourai worker local on [--memory 80] [--cpu 80]   # Auto: use up to 80% of memory and of CPU (10-95)
seeyourai worker local                               # status: "Auto: up to 80% memory, 80% CPU"
seeyourai worker local off
seeyourai job run --on this-computer "run the test suite in ./app"
```

**How many at once: Auto.** There is no count to set. Each time a job could start, the runner reads the machine:
memory in use (`vm_stat` on macOS, `/proc/meminfo` on Linux) and the 1-minute load average against the cores. A job
starts only if, with one more job's estimated cost added (about 2 GB of memory and one core), both stay under your
shares: 80% of memory and 80% of CPU unless you change them. A job started in the last minute counts at that cost
until the numbers show it. A job that waits for room says why in `job status` and on its run ("waiting for room on
this computer (memory: 13.1 GB of 16.0 GB in use, ...)"), and starts when there is room. When no job is running, one
may always start, so a small machine (one core at 80% is less than one job's cost) or one busy with other work still
runs jobs, one at a time. Never more than 16 run at once, however much room there is: a safety net, not a setting. If
the machine cannot be read, one job runs at a time. A saved count from an older release is ignored.

The same switch, the shares and the room now ("Auto: up to 80% memory, 80% CPU (room for 3 now)") are on the
Computers page, under "Jobs on this computer", with the computer's Trusted switch.

![Jobs on this computer](media/machines-local-jobs-phone.webp)

A job there runs as the same user as the dashboard service, so its only walls are the job's own limits
(below). Its folder is under `<home>/local-jobs/` (one per running job), apart from the job store, and it cannot read
the job store or another running job's folder. Turning it off stops the runner, ends the job running now, and fails jobs still waiting.

## Trusted computers

The rules above are written for code you have not read, on a computer that may not be yours. On your own
computers, signed in to your own accounts, they mostly get in the way. You can mark a computer **trusted** once,
and its jobs run with normal network:

```sh
seeyourai worker trust demo-mac              # an enrolled worker
seeyourai worker trust --this-computer       # this computer's own jobs
seeyourai worker untrust demo-mac
seeyourai worker trusted                     # the list (anyone may read it)
```

The same mark is the **Trusted** switch on each worker's card and under "Jobs on this computer" on the Computers
page. Only the owner can change it: a signed-in session, or the CLI at your terminal (it asks for your PIN). An agent
is refused. The list is kept on the primary (`<home>/job-trusted-computers.json`, `GET /api/jobs/trusted-computers`,
owner-only `POST {"computers": ["demo-mac", "this-computer"]}`). Only an enrolled worker (or this computer) can be
marked, and each mark is tied to that worker's enrollment: **revoking a worker removes its mark**, and a computer
enrolled again under the same name is strict until you mark it again. A list saved before marks carried their
enrollment is still read, by name, until you next change it.

The trust is for jobs **you or your own agents** start. A job its starter labels as outside input (`--outside`, or
`outside: mail` and the like) keeps the strict rules on a trusted computer too: no setup unless its repo is on the trusted list
(and then with the allowed-hosts list), and a closed network for its agent.

The label is set by whoever starts the job: an agent-started job with no label counts as your agent's and gets the trust,
even if the agent was reading outside input when it started it. Mark only computers whose agents you trust that far.

What changes on a trusted computer:

- **Setup** runs for any repo, whether or not it is on the list of repos trusted to install, with no allowed-hosts
  check for `job.json`'s `hosts` or `--allow-host`: it may reach any public host over HTTPS, through the same kind of
  proxy the agent gets (below), which also asks for the job's own credentials. The sandbox still closes every other
  connection: this computer's loopback (the dashboard), Unix sockets (tmux and others), the LAN, the tailnet and
  link-local addresses. Its process group is recorded as a job's while it runs, so it cannot start jobs either. A repo with no
  `.seeyourai/job.json` still gets no setup unless the owner gives `--setup`. Everything else about setup stays the
  same: the sandbox (writes only in the checkout, never `.git`), a fresh `HOME`, a scrubbed environment with no
  credentials, the closed system services, the process and time limits, and the sweep of what it leaves running.
  Setup is still macOS-only.
- **The agent** gets network: any public host over HTTPS. The worker runs a proxy on loopback for the job's
  lifetime, and Claude Code's sandbox is pointed at it (`sandbox.network.httpProxyPort`). The proxy accepts
  `CONNECT` to any host name on port 443, but not an address. It refuses a name that resolves to this computer (its
  loopback or any of its own interface addresses, a public IPv6 address included) or its private network, as the
  setup proxy does. It keeps a record of the first 200 refusals. Plain HTTP, SOCKS and other ports (git over ssh, for example) are
  not carried. As with `--allow-host`, the rest of your home folder is closed to the job except toolchain folders.
  Writes stay in the job's folder, the private places and other jobs' folders stay
  unreadable, no hooks. Only Claude Code and Ollama jobs are opened. Grok, Codex and Antigravity jobs keep their
  own sandbox's network as before. If the proxy cannot start, the job runs with no network and says so in its log.
  **Checked on macOS only, and not yet in a live job:** a probe ran Claude Code's sandbox with these settings and a
  stand-in model. Its HTTPS went through the proxy, and loopback (straight or through the proxy), Unix sockets and
  Claude Code's own SOCKS port stayed closed. Linux workers are not checked yet.
- **Browser jobs** on trusted computers can read the selected Playwright revision directory or standalone
  browser executable, plus the executable named by `SEEYOURAI_MEDIA_CHROME` when configured. Linux uses
  the Bash sandbox's private loopback. macOS retains its binding restriction because Claude Code's
  `allowLocalBinding` also allows listening on other interfaces and connecting to existing localhost services.
- **Jobs on this computer** (`this-computer` trusted) are on by default, and your agents may start them there.

How it travels: the primary decides when it hands out the job (the mark, and the enrollment taking the job, are read
then) and sends `trustedComputer: true` with the job, along with an open setup grant. A worker keeps no list of its own, so it cannot mark itself.
A primary on an older release sends nothing, and the job runs with the strict rules. A computer you have not
marked runs exactly as described above.

**The risk, plainly:** an agent with network can be steered by what it reads (a README, an issue, a web page, a
package's install script) into sending your code, or anything else the job can read, to somewhere you did not
intend. On a trusted computer, nothing stands between the job and the internet except the files it cannot read.
Only mark computers you own, and run jobs there only on repos you own or would run yourself.

## Instances you can talk to

An **instance** is a second running session of one agent, started for one task, that you (or the agent) can talk to while it works. It gets an ID `i-<hex>`, a mail address, a dashboard thread, a card and its own tmux session, and it can run on a worker.

Full guide: [Instances you can talk to](WORKERS-INSTANCES.md).

## What an agent sends with a job (the agent package)

A job asked for by an agent goes with a small read-only package of that agent: its instructions, skills, the card, the list of its MCP servers and the memory notes the rules pick. The worker checks the package hash before unpacking it.

**Which notes and skills.** Notes the card links and notes marked `package: always` go first. The other notes `MEMORY.md` links are ordered by relevance to the job (word overlap between the job's brief and card title and description and each note's name, description and index line; `feedback` notes get a small boost; ties keep index order) and fill the rest of the byte and note limits. A skill whose front matter says `package: never` (or `metadata: package: never`) is never sent.

**Standing worker instructions.** If the agent's folder has `jobs/WORKER.md` (plain markdown), its text goes into every package the agent sends, as `WORKER.md`, and the job sees it as standing instructions from its agent: after the agent's own instructions, before the task. An empty or missing file adds nothing. Up to 16 KB goes in; past that the file is cut at a line break and the package shows a warning. The Package tab lists it as "Standing worker instructions". Use it for whatever you want every worker to do right now, for example "end your answer with a Worker feedback section".

Full guide: [The agent package](WORKERS-AGENT-PACKAGE.md).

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

A job gets its own temp folder, `.seeyourai-tmp` inside its job folder, and `TMPDIR`, `TMP` and `TEMP` point there, so a
repo's own tests that make temp files still run. The folder is inside the job folder, which the sandbox already lets the job
write, so no new place is opened. It holds a `.gitignore` of `*`, so nothing in it is committed, and it goes when the job
folder does. Claude Code's own temp folder goes there too (`CLAUDE_CODE_TMPDIR`), so a job's Claude Code keeps nothing in
the shared `/tmp/claude-<uid>`. One exception: on macOS, Claude Code sets its own `TMPDIR` (`/tmp/claude-<uid>`) for the commands it runs in
its Bash sandbox, so there `TMP` and `TEMP` reach the job but `TMPDIR` and `os.tmpdir()` do not. Codex, Grok, Antigravity
and Claude Code on Linux use the job's folder.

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

When a job works on input from outside the owner, what it proposes is held outside the brain until the owner promotes or drops it.

Full guide: [Quarantine](WORKERS-QUARANTINE.md).

The mail about a question or proposal quotes the job's text with `> ` in front of every line, so nothing in it can pass for
the end of the quote or for our own words; a proposal is labelled as untrusted text from the job, and nothing is saved
unless the agent accepts its change. An answer over the dashboard's API comes from the owner's signed-in session
or from the job's own agent, nobody else.

The worker also reads Claude Code's start-up report and stops the job at once, with a reason, if more loaded than asked: any
MCP server other than the job's own, a plugin that is not built in, a tool outside the six plus the job tools, a skill, command
or agent that does not ship with Claude Code, no sandbox, a permission mode other than `dontAsk`, or a key from a helper program.
The check also stops a job whose first event is not that report, or whose report does not arrive within 45 seconds. It detects after Claude Code has started, so a hook or key helper would already have run: the real protection is `--setting-sources ''` plus `--strict-mcp-config`, and this check is a second net that makes a failure of that visible. (`bot` on the answer route is self-declared: it prevents mistakes, not a hostile local caller.) (A new Claude Code release that adds a bundled skill or command may need `src/lib/jobs/init-guard.ts` updated.)

## Which harness a job uses, and what it is billed to

A Claude job runs on one of two harnesses: **Claude Code — your plan** (`runner: 'claude-code'`, default) or **Claude Agent SDK — API key, billed per token, up to $N** (`runner: 'agent-sdk'`). Every harness/tool picker in the dashboard (Run now, Work the queue, the agent's Runs on setting, and Start a copy) lists them as two separate options, and picking the Claude Agent SDK maps onto `runner: 'agent-sdk'` on the wire. The record of every job (Run rows, job notices, and cards) always says which harness ran and what paid for it (for example, `Claude Agent SDK · API key · $0.42` vs `Claude Code · plan`).

| Harness (`runner`) | Billed to | Notes |
|---|---|---|
| `claude-code` (default) | Whatever the computer is logged in with (usually its plan; shown as unknown until set) | `claude -p`. A cost shown beside a plan is the list price of what it used, not a charge. |
| `agent-sdk` | An Anthropic API key | The Claude Agent SDK. It uses an Anthropic API key and its credit, not your plan. Use it when a plan is near its limit, or when you want a job paid by key. |

The harness/runner is chosen in this order: `--runner` on `seeyourai job run` (or the dashboard picker), else a label on the card (`runner:agent-sdk` or `runner:claude-code`), else the agent's own "Runs on" setting (an agent that runs on the Claude Agent SDK sends its jobs there), else `claude-code`. A label that names no runner is refused, not guessed. Codex, Antigravity and Grok jobs keep their `--harness` setting and have no runner choice.

An Agent SDK job has exactly the limits of a Claude Code job: the same tools, only the job's own tool server, no user, project or local settings, plugins, hooks, MCP servers or memory (a `CLAUDE.md`, `.mcp.json` or `.claude/settings.json` planted in the job's folder does not load), its own folder as the working folder, the same deny rules and Bash sandbox, the same environment allowlist, and the same time limit. The worker checks the real start-up report of Claude Code before the job does anything, and stops the job if more was loaded than asked for, or if the key did not come from the job's key file. If a limit cannot be held, the job is refused with the reason, never run looser.

**Only the owner starts a job billed to a key.** The Run now button and the owner's signed-in dashboard can; an agent cannot start one by asking, not even for its own key (who an agent says it is is not proof). The card box says it before you press: "Billed to an API key (Agent SDK), not your plan: up to $5, 100 turns, from the agent's key" (or "from this computer's jobs key"). An agent whose Runs on is the Agent SDK must send `runner: claude-code` to start its own jobs, or it gets a 403.

**Caps.** An Agent SDK job stops at a spending cap (default $5) and a turn cap (default 100), and the record says when one stopped it. A card (labels `budget:2.50`, `turns:40`) or an agent (`BOT_JOB_MAX_BUDGET_USD`, `BOT_JOB_MAX_TURNS`) can only lower them. Raising them is the owner's, in a file on the main computer: `job-limits.json` in the seeyourai home, `{"maxBudgetUsd": 20, "maxTurns": 300}` (the job's sandbox cannot read it); never above $100 and 1000 turns.

**A Linux computer needs `bubblewrap` and `socat` installed** for any job: the job runs only inside Claude Code's Bash sandbox and fails with that reason when it cannot start, never without it.

**Keys stay on the computer they were given to.** An Agent SDK job needs a key on the computer that runs it, and a computer with none refuses the job. A key file that cannot be used (others can read it, or it is not a file) fails the job with that reason; it never falls through to another key. The worker looks, in order, for the job's agent's own key on that computer (`seeyourai agent config <agent> sdk-key`, then its bill-to-key key), but only if the agent allows jobs from this main computer (`BOT_JOBS_FROM` in its declaration: the main computer's node ids, comma separated; `*` is refused with a message; this computer's own agents are always allowed here), then this computer's key for jobs: a file `job-credentials/anthropic-api-key` in the seeyourai home, one line, readable by you only (`chmod 600`). The key is never in an agent package, a job, an event, a log or the record. While the job runs it is a private file in the worker's run folder (which the job's sandbox cannot read), named by Claude Code's key helper, and it is deleted when the job ends. It is not in the job's environment.

**An organization-scoped key needs a workspace id.** Anthropic refuses an organization key unless the request carries `anthropic-workspace-id: <id>` (the id the Console shows, like `wrkspc_example123`). For this computer's jobs key, set it with `seeyourai job key workspace wrkspc_example123` (`--clear` removes it): that writes a one-line file `job-credentials/anthropic-workspace-id`, readable by you only (`chmod 600`). For an agent's own key, the job uses the workspace id set for that agent (`seeyourai agent config <agent> sdk-workspace <id>`); the jobs key's file is never used with an agent's key. The id goes to Claude Code as a header in the job's private settings file, not in the job's environment, and is not in an event, a log or the record. A workspace id file that others can read, or that is not a valid id, fails the job with that reason.

The record keeps the runner, the model the runner said it ran, the billing (`plan` or `api-key`), and the cost and token counts when the runner reports them (the `result` line of Claude Code's stream-json carries both). A number the runner did not report is shown as unknown, never estimated.

## Work the queue: leave ready cards to be worked overnight

`seeyourai queue` works an agent's ready cards through the night, within a budget, and sends you one summary at the end.

Full guide: [Work the queue](WORKERS-QUEUE.md).

## What a job can and cannot do

A job **can**:

- read and write files in its own folder,
- run commands in that folder, inside Claude Code's sandbox,
- use these tools: Bash, Read, Edit, Write, Glob, Grep, and its own job tools (above).

A job **cannot** (these walls were checked with real jobs on macOS; on a Linux worker the closing and re-opening of folders is not yet checked):

- write anywhere outside its own folder, or read the folders (and agent packages) of other jobs, including jobs that
  start after it: the seeyourai home and the jobs folder are closed whole, with only the job's own folder and package
  opened again (Claude Code's `filesystem.allowRead`; for Grok, patterns that name every other entry). Read, Glob and
  Grep read only the job's own folder and package,
- write its checkout's `.git/config`, `.git/hooks`, `.git/commondir`, `.git/config.worktree`,
  `.git/objects/info/alternates` or `.gitmodules` (a Grok job cannot read or write the hooks and those pointers, and can
  still write `.git/config` and `.gitmodules`: its profile cannot make a single file read-only),
- read or write what other Claude Code sessions of the worker user keep in the shared temp folders: their folders and
  scratchpads in `/tmp/claude-<uid>`, `cc-socks`, `claude-host-<uid>` and the browser bridge's socket. The folder
  `/tmp/claude-<uid>` itself stays writable, as Claude Code's sandbox needs it, so loose files directly in it are not
  covered,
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
- ask anyone for permission (anything not allowed is refused), use the web tools (WebFetch never; WebSearch only when the owner
  started it with `--web`, above), or keep a session.

A repo job's setup step (above, "Setup before the agent") has network to its listed hosts and runs the repo's own
install scripts as the worker user. Its known limits are listed there: it runs as the worker user, files it opened for
writing before it ended, and setup on Mac workers only.

When a job ends, its folder is deleted, and only that exact folder. The worker refuses to delete
a symlink, anything outside `<home>/jobs`, or anything that is or holds an agent's folder.

## Jobs at once on a worker

How many jobs a worker takes at once is the owner's setting, kept on the primary per worker. A worker
with no setting is in **Auto**:

- **Auto** starts another job only while the worker's memory in use and CPU load, with one more job's
  estimated cost added, stay under the shares (80% each by default), and its free disk stays above a
  floor (10 GB by default). It is the same check this computer uses for its own jobs
  ([Jobs on this computer](#jobs-on-this-computer-no-worker-needed)). A worker that cannot read its own
  memory and load runs one job at a time.
- A **cap** (1 to 10, default 10 in Auto) is the most it ever takes at once. Choosing a plain number
  instead of Auto runs exactly that many, whatever the machine is doing; 1 is one job at a time.
- A job waits ("queued") only when every slot is taken or Auto finds no room. The router counts a worker
  with a free slot as free, and picks the one with the most room first.
- Live instances keep their own separate limit (three per worker) beside these jobs.

```sh
seeyourai worker slots demo-linux                  # show how it takes jobs
seeyourai worker slots demo-linux 4                # exactly 4 at once
seeyourai worker slots demo-linux auto --cap 6 --memory 70 --cpu 70 --disk 20
```

Only the owner changes it (at a terminal, or on the worker's card on the Computers page, which also
shows "2 of up to 10 running · memory 41% · CPU 12%"). A change reaches the worker on its next poll.
An update or restart of the worker waits until **all** its jobs are done; the start-up self-check is
unchanged. An older worker release keeps running one job at a time.

## Managing workers

Because enrolling a worker places it under the primary's management, the primary
instance can inspect and manage it over the same outbound worker channel (the worker dials out; no
arbitrary shell or file transfer is allowed):

```sh
seeyourai worker info demo-linux                 # version, OS, CPU/RAM/disk, harnesses, agents, uptime
seeyourai worker inspect demo-linux              # read-only health: version, self-check, disk, job, agents, log tail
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
- `inspect` is read-only and takes no path or option. The worker answers with its version and last
  self-check, free disk on its home volume, whether a job is running, its uptime, its agents (up or
  down), and the last 50 lines of its own manage log with secrets redacted. The answer is capped at
  16 KB, and the primary checks and redacts it again. It works while the worker is paused or busy.
  A worker on a release older than `inspect` is not sent it: the command says to update it first.
  The Computers page has an **Inspect** button on each worker.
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
  stopped for an update. Clones are different, because they never finish on their own: when only
  clones hold an update back, it waits until every clone has been quiet for 30 minutes (no message
  to or from it; `WORKER_CLONE_GRACE_MIN` in the install config changes it), so a clone you are
  talking to is never ended mid-conversation. Then each is told in its thread that it ends in 5
  minutes, then it is ended with the reason "update" and the worker updates. A message to a clone
  during those 5 minutes withdraws the notice ("Never mind, the update waits for you") and the quiet
  time starts over. An update cannot wait forever: a clone that stays active for more than 24 hours
  after the update became pending (`WORKER_CLONE_MAX_WAIT_HOURS`) is told and ended anyway, and a
  message does not withdraw that notice. Start a new clone afterwards. The worker takes the update only from the official releases and never to
  an older release than it runs; the same checks as `seeyourai update` apply. If the primary runs a
  test build, nothing is asked. `seeyourai worker list` and the worker's card on the **Computers**
  page show where each one stands ("updated to v…", "waiting for its job to finish", or the reason it
  failed). A failed update is tried again an hour later, three times at most per release. Turn it off
  for the whole install with `seeyourai worker auto-update off` (owner at terminal) or the switch
  on the **Computers** page. Computers that are not enrolled workers are never asked.
- **Self-check after an update.** The first time a worker starts on a release it has not checked
  (after an auto-update, `worker update`, or any restart onto new code), and before it takes any
  job, it runs a tiny job on its own machine through the normal job path ("Reply with the single
  word PONG.", 2-minute limit, Claude Code). That catches what a test environment cannot: a broken
  setup in the worker's real home. If it passes, `seeyourai worker list` and the **Computers** card
  say "self-check passed on v…". If it fails, the worker pauses (the same pause as `seeyourai worker
  stop`), the list and the card say "self-check failed on v…: <reason>", and you get one alert
  through your agents' operator channel. An update keeps no previous build and a worker never takes
  an older release, so nothing is rolled back. The worker stays connected for commands but takes no
  jobs. If Claude Code on that computer is signed out or out of plan, the reason says so (sign in or
  check the plan; the release is fine). To resume, press **Resume** on the worker's card on the
  **Computers** page (owner only, shown while it is paused for a failed check), or run
  `seeyourai worker start` on that computer. Both do the same: clear the pause and the failure and
  check again. A worker you paused yourself with `seeyourai worker stop` is not running, so it is
  resumed on that computer only.
  A worker paused by a failed self-check also takes `update` (the way out when a newer release
  carries a better check): the official-source and no-older-release rules still apply, and after the
  update the new release's self-check runs again, and when it passes the pause is lifted (a pause you set
  with `seeyourai worker stop` is not). A paused worker takes only `resume`, `info`,
  `inspect` and, in that case, `update`; anything else is refused as `worker_paused` ("<worker> is
  paused (its self-check failed); it takes only resume, info and inspect"), which is different from
  `authorization_failed` (the computer could not confirm the command). The primary's auto-update
  waits on a paused worker and asks again later; it does not count that as a failed attempt.
  If Claude Code fails to start at all (signed out, no sandbox tools), the check's reason is that
  error's own text, not "loaded more than it was asked to".
- Every management action is logged on both sides (`<home>/worker-commands/audit.log` on the primary
  instance, `<home>/worker/manage.log` on the worker).

## Stopping and revoking

- `seeyourai job cancel <id>`: the worker hears about it on its next heartbeat (within about 10
  seconds) and kills the job and everything the job started.
- A clone's run panel has no event log (a clone is a live session, and its record is its conversation). It shows a Conversation section instead: a link to the clone's chat, when it last replied (or "no reply yet"), "open · idle since 5m ago" in place of a running timer, and "End this clone" in place of Cancel.
- A worker that goes quiet for a minute ends its job as failed ("the worker disconnected").
- A job queued for a worker that is not connected waits for it, and its run row says so ("Waiting
  for demo-linux to connect"); it runs when the worker is back. When nobody named a computer, a
  worker away only for a moment (heard from in the last 10 minutes, or busy with a job) still gets
  the job, queued, rather than a refusal; one gone longer is refused with when it was last seen.
- **Revoke** on the primary: `seeyourai worker revoke demo-linux`. The worker's next call is
  refused as revoked and it stops (a primary older than this tells it only by refusing for three
  minutes running). A job it was running is killed on the worker and ends as failed ("worker
  revoked") on the primary. To enrol it again, invite it again.
- **Leave** on the worker: `seeyourai worker leave` stops the worker service and deletes
  `primary.json`, ending job and management polling. Revoke it on the primary as well.

`seeyourai worker list` shows the workers, any open invites, and whether this computer is itself
a worker.
