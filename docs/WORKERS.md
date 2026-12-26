# Workers: another of your computers runs jobs for this one

*Experimental.*

**On this page:** [Quickstart](#quickstart) · [When it goes wrong](#when-it-goes-wrong) · [Before you start](#before-you-start) · [Enrol a worker](#enrol-a-worker) · [Hand it a job](#hand-it-a-job) · [Jobs on this computer](#jobs-on-this-computer-no-worker-needed) · [Job tools](#questions-proposals-and-the-end-the-job-tools) · [Runners and billing](#which-harness-a-job-uses-and-what-it-is-billed-to) · [Limits](#what-a-job-can-and-cannot-do) · [Managing workers](#managing-workers) · [Stopping and revoking](#stopping-and-revoking)

**Longer guides:** [Instances you can talk to](WORKERS-INSTANCES.md) · [The agent package](WORKERS-AGENT-PACKAGE.md) · [Work the queue](WORKERS-QUEUE.md) · [Look at what a job built](WORKERS-CHECK.md)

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

- The worker needs [Claude Code](https://claude.com/claude-code) for Claude jobs and tmux for copies of agents; `worker join` names whichever is missing, with the command that installs it.
- Leave out `--detach` and `job run` follows the job, printing its output until it ends. Its exit code is 0 done, 1 failed, 130 cancelled.
- Leave out `--on` and the router picks a connected worker, else this computer.
- `--repo` takes a hosted repo you can read (https or ssh). It refuses `file://` and local paths, so to try it, use any repo you can read.
- `job fetch` puts the job's commits on a new branch `job/<id>` in your checkout; main and your current branch are untouched. A job without `--repo` has no commits to fetch. If your checkout is behind (it lacks a commit the job's work builds on), it runs `git fetch` from the checkout's own remote once and tries again. If one is still missing it writes nothing, and says which and the command that gets it.
- In the dashboard: **Runs**, then tap the run. The job opens as a conversation: the task, what it says, its questions with a box to answer, and its result with its files. **Terminal** shows the same work as Claude Code shows it. The `job fetch` command for its commits is in `job status`.

Further reading: [How work flows](HOW-WORK-FLOWS.md) is the idea and the pictures. The rest of this page is the reference.

## All jobs on one page

**Activity**, then **Jobs** (`/activity?view=jobs`), lists every job on every computer; the same tab in one agent's Activity lists its own. Under an agent in the side menu, tap "3 running · 3 queued" and then **All its jobs**; on **Computers**, tap **Jobs running**.

- **Computers** is a table of every computer jobs can run on: this computer (when it may run jobs), each worker and each Claude cloud account, idle ones too. **Running** is how many jobs run there of the most it runs. **Free** is how many more it would start now. When places are left and it would start none, it says why: `CPU 83%` or `memory 91%` (to the owner; others read `busy`), `disk low`, `in use`, `away 3h`, `paused`, `updating`, `off for jobs`, `no report`, and for a cloud account `plan used up`, `hourly limit`, `no repo` or `repos off`. **Waiting** is how many jobs are queued there. Computers with work waiting come first. Free places are marked when something waits on another computer.
- **Needs an answer** comes next when a job waits on a question, or stopped on one today.
- **Running now**, by computer, and for each job its agent, how long it has run, its model and the last thing it did. A computer's memory and CPU are shown to the owner only.
- **Waiting** is grouped by what the jobs wait for, the largest group first: room on a computer (and what holds it), the plan or sign-in of a computer, or a limit of a cloud account. Each job says how long it has waited, its place in line and why only there: `sent there by name`, `needs a Mac`, `not on demo-linux`, `any computer` and so on. `moves to demo-linux by itself` means it goes there within a minute; `could run on demo-linux now` means a place is free there while its own computer still has a minute to take it. The page moves nothing.
- **Finished lately** is today, then **Show more**, up to the newest 300 of the last 30 days. A failed one says why.

Pick an agent or a computer to narrow it; the choice is in the address. With an agent picked the table still counts every agent's jobs, since a place is taken whoever took it. An agent's own Jobs tab has no table. Tap a job to open its page, where you answer or cancel it. Clones are not listed: they have their own rows under their agent.

![The Jobs tab on a phone](media/jobs-page-phone.webp)

## When it goes wrong

Each entry is what you see, why, and what to do. `seeyourai job status <id>` and `seeyourai job logs <id>` show the reason a job ended.

**The worker is asleep or off, and the job stays queued** ("Waiting for demo-linux to connect"). The worker dials out, so a computer that is asleep, offline or has its worker service stopped never asks for work. Wake it, or start the service; check with `seeyourai worker list`. A worker that goes quiet while it runs a job has ten minutes to come back (up to five more if it is there but says nothing of the job); then the job starts again by itself, once, see [A lost connection](#a-lost-connection). To stop waiting, `seeyourai job cancel <id>`.

**Home says "demo-mac is offline".** A worker has been silent for five minutes or more and has work stuck on it: jobs that run there, or jobs that wait for it and cannot go elsewhere. The line says since when and what is stuck, and, when this computer's tailnet knows, whether that computer is off (or has no network) or on the network and not answering. Only the owner sees it, and nothing is sent anywhere; it goes away when the worker is back or nothing is stuck. When that computer's own dashboard still answers, the line says "its worker is not connected" instead.

### A lost connection

A laptop closes, a computer restarts, the network drops: the primary hears nothing from a worker that runs a job. The job does not fail for that.

- **For ten minutes it waits for its worker.** After a minute of silence the job's page and `job status` say "no word from demo-linux since 14:05: if none comes, the job starts again by itself 11 to 16 minutes after that". If the worker comes back in the ten minutes, the job goes on, or its end arrives, as if nothing had happened. A worker that is there again but says nothing of the job gets up to five minutes more, to send the end it kept.
- **Then it starts again, once, from the beginning.** Same job, same card: "lost its worker at 14:05, starts again on demo-mac". A job the router placed goes to another computer with room (its lost worker counts again when it is back); one you gave a computer (`--on`, or its card) waits for that computer until its queue limit; one started with `--not` never goes to a computer it rules out. On another computer the new run is told that nothing of the earlier work is there; on the same one it may find it (next point). Either way it is told that things done outside its folder may be done already. What the first run asked, and the answers, come along only when you trust the computer it ran on. The time limit, the tool calls and the reviewers start anew, but a reviewer's OWNER DECIDES holds for the job whichever run it was about.
- **On the same worker it finds its earlier work,** when that worker kept the checkout of the lost run (`.kept/<job id>`; a worker that was killed keeps one with commits or changed tracked files in it when it comes back). It is in `.seeyourai-before/checkout` of the new folder, as for [this computer's own jobs](#jobs-on-this-computer-no-worker-needed), and the task says to look there first. If the second run does not end done, or says it is blocked, that folder goes back to `.kept` for another 3 days. It is not handed over, and the run is told that nothing is there, when:
  - the worker was enrolled again since, or you marked it trusted, or took the mark away, between the two starts;
  - the job had started again before that, for its AI plan or sign-in;
  - the job does not run in Claude Code (an Ollama job does);
  - the primary or the worker is on an older release.
- **A worker that is stopped says so** (`seeyourai worker stop`, or its computer shutting down in good order), and its job starts again at once, by the same rule. One that already sent commits back ends failed with them, as does a job on a worker that left (`seeyourai worker leave`) or was revoked.
- **The agent that asked gets one mail** when the job is queued again (which worker, since when, where it goes), and the usual one when it really ends. No failure notice in between.
- **The first run may still deliver once.** That worker may have lost only its connection and finished the job all the same. For 24 hours it may send that end, once, with its commits and files:
  - While no worker has taken the second start, or when the job ended only because none did in time, a finished end (done, or blocked with its own report) is the job's end, "delivered late, after a lost connection", and the second start is dropped. A worker that comes back is not given the job again for up to two minutes, so that it can send it first; one with nothing to send says so and does not wait.
  - Once the second run has begun, or ended by itself, it stays the job's run. The commits of the first are kept apart: `seeyourai job fetch <id> --run N`. The job's log, its card and the agent that asked get one line; the job's status and result do not change.
  - An end that says only that the worker stopped, or that the run failed or was cancelled, does not take the place of the second start. Commits that came with it are kept in the same way.
- **Nothing else of the first run counts from then on.** A run that still goes on when its worker is back is told to stop, and what it sends is refused, like its tool calls, proposals, reviews and landing. Its checkout stays in `.kept/<job id>` there for 3 days (at most 5 are kept). A worker given the same job again ends its first run before it starts the second; one on an older release, which cannot, gets it back only five minutes after it is there again.
- **A worker whose service was killed cleans up when it comes back.** Before it asks for work, it ends what its old jobs left running, with one line in its log for each job. What it cannot tell for sure it leaves alone, and it does not start that same job again while that is so.
- **A worker that is there but cannot reach the repo's host** (no name lookups, no way out, while its link to the primary still works) does not fail the job: no agent has started yet, so the job goes to another computer that may take it, once, and starts there from the beginning. It ends failed at once, saying which computer could not reach which host, when you named the computer (`--on`), when no other computer may take it, or when the second one cannot reach the host either: then it is the host or the whole network. For the next 10 minutes, or until a fetch from that host works there, another job for a repo on that host goes there only when no other computer can take it, and its page and `seeyourai worker list` say "cannot reach git.example.com since 14:05".
- **What is not started again** ends failed after a minute, and the reason says why ("...; it was not started again by itself: ..."): a job that was started again once already, that acts outside its folder in a way that may not happen twice (it can send to other hosts, for example), whose agent package is too old, that is being cancelled, and so on: the same rule as for [this computer's own jobs](#jobs-on-this-computer-no-worker-needed) after a restart. A reviewer or helper another job waits for ends too, so that job can start a new one at once. Live copies of agents have their own rules.
- **This computer's own sleep does not count.** If the primary slept or stalled, the ten minutes begin when it is back. A quick dashboard restart changes nothing, except that a dashboard that has just started gives a worker a minute to ask before it gives its job away.

### The AI plan hit its limit

A Claude Code job uses the Claude plan of the computer it runs on. When that plan hits a limit while the job runs, the job does not fail: it goes back in the queue by itself, under the same id and card, and starts again from the beginning when there is room.

- **Where it goes on.** A job the router placed goes to another computer that fits and has room, unless that one is signed in to the same Claude account. On a computer that [uses its next account](#several-claude-accounts-on-one-computer), it starts again there on that one. If there is none, or you gave the job a computer (`--on`, or its card), it waits for the reset: "its plan hit its limit at 14:05, goes on at 20:00", on the card, in `job status`, in `job list` and on the job's page.
- **When the reset is.** Claude Code says it, and only a time with its zone, still to come and at most 7 days away counts. Without one, the job waits until the meter of that computer, read at least 15 minutes after the limit, shows room in every window. It also goes on when that computer uses another Claude account.
- **At most 24 hours.** A job that has not started a day after the limit ends failed and says why. If the plan is back only later than that, the job says so from the start.
- **At most twice.** The third limit ends the job, with the reason; an expired sign-in (below) counts in the same two. A computer whose plan refused the job does not get it back before that plan has room.
- **The commits it had made are kept** on the primary, apart from those of the next run, for two weeks after the job ends: `seeyourai job fetch <id> --run 1`. The next run does not have them, and is told so. What was not committed is gone.
- **The agent that asked gets one mail** each time the job goes back to the queue, and the usual one when it really ends.
- **What is not started again** ends failed as before, by the same rule as after [a lost connection](#a-lost-connection): a job that was already started again for a lost worker, that acts outside its folder in a way that may not happen twice, that had sent files back, a reviewer another job waits for, and so on. So do jobs of other AI tools, jobs you started on the Agent SDK yourself, and jobs on a worker with an older release, which does not report the limit.

**The sign-in has expired.** A Claude Code job whose computer is no longer signed in to Claude goes back in the queue in the same way, with everything above (the day at most, the two times, the commits, the one mail, what is not started again), and these differences:

- **Where it goes on.** A job the router placed goes to another computer that says it is signed in, also one on the same Claude account: each computer has a sign-in of its own. If there is none, or you gave the job a computer, it waits: "the sign-in on demo-linux has expired; goes on when it is signed in there, or on another computer".
- **You sign in there.** seeyourai cannot do it for you. The mail says which computer, and how: `claude auth login` in its terminal, or `seeyourai worker claude login <name>` for an account you added.
- **When it goes on there.** When that computer's AI setup, read at least 15 minutes after the job stopped, says that Claude Code is signed in. "Not known" and an old reading do not count. Claude Code can say so of a sign-in that has expired, because it only looks whether there is one. So the last new start a job has, there or on another computer, is kept until the plan's meter could be read too, which takes a sign-in that works. It also goes on when that computer uses another Claude account that is signed in.

**"the worker disconnected; its work is kept on demo-linux for 3 days and is delivered by itself when it reconnects".** This is how a job ends that lost its worker and may not start again. It is not always the worker's fault:

- **The primary stalled.** If the primary itself was not running normally (it slept, or ran so short of memory that its own job check ran late), it gives every open job a fresh minute when it is back before it judges any as lost. The same happens when the primary restarts, or when its clock is set back. Until it hears from the worker again it does not time a job out either, even if the job's time limit ran out while it slept: a worker that answers is held to the time limit as before, and one that stays silent for that minute is lost (and can still deliver late). So a job whose worker answers never runs longer than its time limit plus that one minute because of this. If the primary keeps stalling or restarting, a silent job is held for at most an hour past its time limit.
- **The work is not lost.** While the connection is gone the job keeps running on the worker, as before. If the primary answers again while it still runs, the worker stops it (the job has ended there). Either way the worker packs the commits and the end as usual. When it cannot send them, it keeps them in `<home>/worker/outbox/` (with the checkout in `.kept/` as before) and tries again: at once, then after 15 s, 30 s, 1 min and so on up to every 30 min, for up to 24 hours, also after the worker restarts. Its other jobs go on meanwhile.
- **When it arrives,** the job gets its real end (done, blocked or failed), result, commits and files, with the same checks and limits as an end that came in time, and the line "delivered late, after a lost connection": in its log, a new closing note on its card, and one new notice to the agent that asked. Its length and cost count to the moment the connection was lost, not to when the end arrived. A job the worker stopped when it heard it had ended arrives as failed ("it stopped the job when it reconnected"), with what it had done. Once the primary has the commits, the worker removes the kept checkout, unless some of the job's files did not come back: then it stays there for its 3 days, with those files in it.
- **What is never revived.** Only a job that ended *only* because the connection was lost takes a late end, or one that was started again for it and has not begun its second run ([above](#a-lost-connection)), only from the enrollment that took the job (not a new one under the same name), with the job's own key, once, within 24 hours. A job that was cancelled or timed out, finished another way, or whose card was run again since (the newer attempt wins) refuses it, and so does a worker that was revoked or enrolled again, or that you stopped trusting since it took the job.
- **Cancel declines it.** `seeyourai job cancel <id>` (or Cancel on the dashboard) on a job that waits for its late end, by you or by the agent that started it, declines that end for good: the job's log says so, its card says the work will not come, and the worker's delivery is refused when it comes.
- **On the worker.** Each kept end is for the primary it came from: one kept for another primary, or from before the worker left, joined or was revoked, is deleted unsent, never sent elsewhere. Pausing (`seeyourai worker stop`, or a failed self-check), resuming from a pause, leaving, joining and being revoked all drop what it was waiting to send; `seeyourai worker start` on a worker that was not paused keeps it. It keeps at most 20 ends and 500 MB (the oldest go first), and once a day old it removes its own files there that are torn or have no end to go with. Stopping the worker stops an upload in progress. A refused end is not sent again; the checkout stays in `.kept/` for its 3 days, and so do commits the primary did not take, in the outbox (that checkout may make room for a newer one). When the job is started there again, commits of its first run still wait to be sent.
- **Older versions.** A worker older than this ends the job as before ("the worker disconnected") and keeps only the checkout; a primary older than this never asks the worker to keep anything. Both still work together as before. The late end of a run that was started again needs only the primary to be up to date: a worker of any release that delivers late sends it.

**A queued job gives up after 3 hours** (change it with `--queue-timeout`, at most `24h`): "no worker took it in 3h: demo-linux last seen ...". Bring the worker back and run the job again, or pick another with `--on`.

**The repo cannot be cloned or fetched** ("git clone failed: ... Repository not found"). The worker clones with its own git credentials and git never prompts. Fix it on the worker: the repo URL is right, its ssh key or credential helper can read it, and for ssh the host is in its `known_hosts`. A first clone that takes longer than 15 minutes ends "git clone timed out after 15 min".

**"this job was killed, most likely because this computer ran out of memory".** On Linux each job runs in a systemd unit of its own ([how](LINUX.md#service-always-on--systemd-user-unit)), and something killed this job there that was not seeyourai: nearly always the memory guard (`systemd-oomd`) or the kernel, else a `kill -9` of your own. The other jobs and the worker go on. The job is failed like any other: its commits are sent. Run it again when there is room, or let fewer jobs run at once (`seeyourai worker slots`). A check that runs out of memory ends alone, and its job goes on. On a Mac, or without a systemd user manager, there are no such units and the words are "claude exited abnormally".

**The worker has no sandbox** ("this computer has no sandbox for it (sandbox-exec on macOS, bwrap on Linux)" or "the sandbox was not on"). The job never runs unsandboxed. On Linux install `bubblewrap` (for example `sudo apt install bubblewrap`) on the worker and run the job again. A repo job that cannot pack its commits for the same reason says "refused, this computer has no sandbox to pack them in".

**"the package has expired".** The agent package a job carries is good for 3 hours from the moment the primary builds it, or as long as the job may wait queued (`--queue-timeout`) when that is longer. Run the job again; a new package is built. (A job that waited for [its AI plan or a sign-in](#the-ai-plan-hit-its-limit) gets its package made good again when it starts.)

**A question is never answered.** A job that calls `ask` is blocked and waits up to about 20 minutes. `job status <id>` shows "blocked" and the command to answer: `seeyourai job answer <id> "..."` (add `--question q2` when several are open). Only the agent that started the job, or you signed in, may answer, and a question that asks to be given a secret is only yours to answer. A job that writes its question as plain text, not through `ask`, ends unanswered (also: "done" but ended asking a question); run it again with the answer in the prompt, or tell it to use `ask`.

**The commits did not come back** ("the worker stopped before it sent the commits"). The worker packs a repo job's commits when the job ends; if it was stopped or restarted first, they are gone with the checkout: run the job again. If only the connection was lost, they are delivered when it is back ([A lost connection](#a-lost-connection)). When the worker was still running but could not pack or send them (a change over 50 MB, a refused link, the primary not taking them), the result says why (for a change that is too big: its size, how many commits, and the largest files), and it keeps the checkout for 3 days (at most 5 are kept) and the result says where: copy only plain files out of it, no links (one could lead to a private file of yours) and no `.git` folder, and ask for smaller steps next time. One refused link a job can make by accident is a local `git clone` of its checkout into a shared folder such as `/tmp`, because git hard-links the copy to the original; a clone in the checkout or in the job's own `$TMPDIR` is fine.

**The start-up check stopped the job.** The worker reads Claude Code's start-up report and ends the job at once, as failed, if more was loaded than the job asked for (another MCP server, a plugin, a skill or command that does not ship with Claude Code, no sandbox, a key from a helper program), or if the first event is not that report or it does not arrive within 45 seconds. The failure reason says what it found. "Claude Code 2.x added skills 'x'; update the allowlist" means a new release added something bundled: update seeyourai and run again. Otherwise remove what the worker's Claude Code loads (an extra plugin or hook).

**A job timed out** ("timed out after 1800s", exit code 1). A job stops after 30 minutes unless you give `--timeout` (`90s`, `30m`, `2h`; the most is 2 hours). Run it again with a longer `--timeout`, or split the work. A repo job does not lose what it had not committed: see [When a repo job's time runs out](#when-a-repo-jobs-time-runs-out).

**Ctrl-C on a `job run` does not stop the job.** It detaches: the job keeps running on the worker, and the command prints the `job status` and `job cancel` commands and exits 130.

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

**Where jobs live, and what is cleaned.** The job's folder is its checkout only; the small records (`<id>.json`, `<id>.events.jsonl`, `<id>.terminal.jsonl`) sit beside it in `<home>/jobs/`, so `job status` and `job logs` never need the checkout. The worker removes the folder when the job ends, and with it the job's Claude Code session, which is kept only while the job runs so that you can [take it over](#hand-it-a-job). A folder it kept because its commits could not be sent (`.kept/`) is removed after 3 days, and any leftover folder from a stopped run is removed too: on start, then every 10 minutes while no job or instance is running (each removal is one log line). The worker is not told when you run `job fetch`, so age is the rule there. On the primary, an ended job older than 30 days moves its record, events and terminal to `<home>/jobs-archive/`: `job list` and the dashboard show only recent jobs, and `job status <id>` and `job logs <id>` still find an archived one.

## Before you start

- Both computers run seeyourai and are signed in to Tailscale as **you**. Computers that are
  someone else's or tagged can't become workers.
- **Sign-in must be required on the primary** (`seeyourai auth require on`). With sign-in off,
  every computer on your tailnet already has full access to the primary, so a worker would too.
  Add worker refuses until sign-in is on.
- Enrolling a worker grants the primary management control over it (querying
  system/agent info, running `seeyourai update`, restarting its dashboard service, and starting or
  stopping agents declared on it). If you also mark it **trusted**, or allow it at that computer, the
  primary's owner can open [a terminal on it](#a-terminal-on-a-worker).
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
a terminal). `seeyourai worker leave` says when it is still installed.

**Why a copy of bwrap, and not something simpler.** Turning the restriction off
(`sysctl kernel.apparmor_restrict_unprivileged_userns=0`) lets every program of every account create user namespaces
again, so seeyourai never does it; it stays your own last resort. Loosening Ubuntu's profile for `/usr/bin/bwrap` opens it
to everyone who can run bwrap. A profile for Claude Code's own sandbox helper has no fixed path to attach to, and that
path would be in a folder the account can write. Claude Code settings that skip the nested namespace
(`sandbox.network.allowAllUnixSockets`) would let a job's commands reach the account's systemd, D-Bus, tmux or docker
sockets and run things outside the sandbox. If a later Claude Code or Ubuntu makes the system's bwrap work, the probe
passes, nothing is asked, and `seeyourai worker sandbox uninstall` removes the copy.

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

Opening a worker's own dashboard address leads to the main one: its sign-in page says "This computer is a worker. Everything is
managed on your main dashboard", with a button to this worker's page there. Signing in to the worker itself stays possible
below it, and comes first on a worker that has agents of its own. `seeyourai worker status` prints the same address.

<img src="media/worker-signin-phone.webp" alt="A worker's sign-in page, with a button to the main dashboard" width="260">

The page says this before any sign-in, so it tells that it is a worker, the main dashboard's address and this worker's name
in the link, and nothing else. The address comes from the one saved at the join (with the name Tailscale gives that computer, when it
gives one), never from the request. Only this computer, tailnet and private-network addresses are told; whoever comes in through a public front door
(Tailscale Funnel, a tunnel, a proxy that says who it passes on) sees the ordinary sign-in page. A proxy of your own that adds no such
header cannot be told apart from this computer.

The button uses this worker's own dashboard port. When the main computer's dashboard is on another one, set `SEEYOURAI_PEER_PORT` on the
worker to that port.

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
  REFUSED`, `WORKER JOIN WAITING`, `WORKER APPROVED`, `WORKER REFUSED … signature`), the worker's `<home>/worker/manage.log` (joined, join refused).

`join` saves the primary's address, pin, certificate, token and the worker's private key in
`<home>/worker/primary.json` (readable only by you) and hands the worker loop to this computer's
dashboard service, so it survives daemon restarts and reboots (until `worker stop` or `worker
leave`). When a run of the loop ends in an error (Tailscale not ready yet just after a reboot, the
primary unreachable), it tries again after 5 seconds, doubling up to 5 minutes; `worker status`
then says `reconnecting` and why. A refusal from the primary that is not a revocation (Tailscale
could not vouch for the worker just then, a stale signature) is waited out the same way. The token is good **only** for the worker's own routes (`/api/worker/*`), only with the
worker's signature, and only from that computer.

A worker enrolled before join links (plain http, no key) is no longer accepted: revoke it and add it again.

### A computer on another person's Tailscale account

A worker is normally one of **your own** computers: Tailscale says both machines belong to the same
account. A computer on the same tailnet but signed in to **another person's** Tailscale account (a
family member's laptop, say) can join too, with your approval of that one machine on the primary.
Tagged machines, and machines shared in from another tailnet, are still refused.

1. Make the invite as usual (**Add worker**, or `seeyourai worker invite <name>`).
2. On that computer, at its own terminal, run `seeyourai worker join` with the code (and the
   fingerprint, as always). It names the primary's account and asks first:

   ```text
     The primary computer (demo-host) is signed in to another Tailscale account (owner@example.com).
     It will be able to run jobs on this computer as member.

   Join it as a worker? [y/N]
   ```

   With no terminal to ask on (the setup page, a script) the join is refused. Then it waits:
   `waiting for the owner to approve this computer on demo-host`. The code is not used up while it waits.
3. On the primary, the request shows under **Computers → Workers** with the machine's name and the
   account it is signed in to, marked *another person's account*. The dashboard log says
   `WORKER JOIN WAITING: … wants to join as the worker '<name>': approve it on Computers`. Press
   **Approve** (the owner's full session only) or run `seeyourai worker approve <name>`
   (`seeyourai worker list` shows open requests). The worker's join then completes by itself.
   **Decline**, or `seeyourai worker revoke <name>`, turns it away.

![A computer on another person's account waits for Approve](media/machines-worker-request-phone.webp)

The approval names **one machine** (its Tailscale node id), never the person: another computer of
that account still cannot join. From then on every call is checked as for any worker (its token, its
signature, and Tailscale saying the call comes from that machine), plus the approval. The worker
in turn accepts work from that one primary machine only. `seeyourai worker revoke <name>` removes
the worker and its approval. A request lasts an hour, as a code does.

Approve and Decline act on the machine you were shown, and nothing else. While one computer's
request for a name is open (or approved), a second computer presenting the same code is refused,
not put in its place: if that happens the code has reached someone else, so decline and make a
new invite. An approval is for one enrolment only: revoking the worker, withdrawing its invite or
making a new invite for the name all clear it, and the next join asks you again.

Jobs run on that computer as the user that joined, inside the job sandbox (see
[What a job can and cannot do](#what-a-job-can-and-cannot-do)). To keep that person's own files
further out of reach, run the worker under a user account of its own there.

## Hand it a job

Say what the work is and the framework routes it. Leave out `--on` and the router picks a connected worker, otherwise this computer. All the verbs:

```sh
seeyourai job run "run the test suite in ./app and report failures"
# sent to demo-linux: it is the least busy, has Claude Code.
```

```sh
seeyourai job run [--on W] [--repo URL] "PROMPT"   # start one (--detach prints the id and returns)
seeyourai job say ID "TEXT"      # steer a running job, or go on from one that has ended in a new job
seeyourai job answer ID "TEXT"   # answer the question a blocked job asks
seeyourai job package AGENT      # list what a job would be sent of an agent, without sending it
seeyourai job logs ID [--follow] # its events and result, each command on one line
seeyourai job logs ID --full     # its terminal: every command with its output, edits, the agent's words
seeyourai job status ID          # state, who it runs on, questions, commits
seeyourai job list               # recent jobs, newest first
seeyourai job next ID            # a waiting job runs next
seeyourai job cancel ID          # stop it
seeyourai job fetch ID           # bring a --repo job's commits back as branch job/ID
seeyourai job fetch ID --run N   # the commits of an earlier run that ended on its plan's limit or an expired sign-in, or lost its worker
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
| `--card HELP-12` | the card the results come back on | none |

`seeyourai job status <id>` lists which of these you gave and which were defaulted. A job that is not given a
computer and has to run on this one is the owner's to start; an agent's request then comes back with that reason.

**Keep a computer out.** A computer you never want used for such jobs can be left out, so nobody has to name the others each time:

```sh
seeyourai worker auto-route demo-mac no           # only a job that names it (--on demo-mac) goes there
seeyourai worker auto-route --this-computer no    # the same for this computer
seeyourai worker auto-route demo-mac              # show it (anyone may)
```

It is the switch **Send jobs here automatically** on the computer's card on the Computers page, on by default. Only the owner
changes it. The line `job run` prints, the Run now box and a refusal all name the computer that was passed over and why. It also
holds for a job's reviewer and for a job moved off a computer that could not run it. Jobs already there stay. A worker revoked and
enrolled again starts at yes.

**Run next.** A computer takes its waiting jobs in the order they were asked for, a [reviewer](#a-reviewer-when-the-computers-are-busy)
before all of them. To let one cut the line: **Run next** in the job's menu on its page or, with a right-click or long press, on
its row on the Jobs page and in the side menu, or `seeyourai job next <id>`. It moves to the front of its computer's line;
running jobs are not stopped, and there are no more places than before. You may move any job, and the one you moved last goes
first. An agent may only reorder the jobs it started: its job takes the place of its first one there that could start now, and other
agents' jobs keep theirs. (When one of the reordered jobs then leaves the line without running there, because it was cancelled or
moved to another computer, another agent's job may start one job later than it would have.) A job you moved keeps its place, and which job moves to another computer that has room does not change by it. Whatever else holds a job back (the AI plan, a sign-in, a computer that is away or updating) still does, and the
answer says so. The job's log says who moved it, and the lists say "Runs next".

**A waiting job moves when another computer has room.** A job the router placed is not tied to that computer while it waits. About
every 15 seconds the primary looks: when the job's computer has no room (every slot taken, no room in Auto, not connected, or it
has not taken the job for a minute) and another one has, the job goes there. The job's page, `job status` and its log say it moved
and why. One job goes to each computer at a time, the oldest first, and a job moves at most 3 times.

- **Only before it starts.** A job can move from when it is made until a worker takes it. Moving and handing out are steps of the same one-at-a-time queue, so a job is moved or taken, never both. A job a worker has had, even one it gave back, does not move this way.
- **Never** a job that named its computer (`--on`, or its card's `on:` label), a copy of an agent, or a job you started on an API key yourself.
- **A job's reviewer goes first**, before older waiting jobs, because the job it is for holds a place until it answers. It has more rules: [A reviewer when the computers are busy](#a-reviewer-when-the-computers-are-busy).
- **The new computer is chosen as at the start,** with the same tier or model, tool, needs, repo and setup, and never one you keep out. A job waiting on a trusted computer goes only to a trusted one.

**After a release, the workers update one at a time.** Only the worker whose turn it is takes no new job, so that it can finish
and update ([Managing workers](#managing-workers)); the others stay on their older release and keep taking jobs, also jobs that
name them. A job that no other computer can take now is not refused: it waits and starts on the first computer that is ready,
which is that worker after its update, another worker, or this computer when it has room and the job may run here. With `--on`
it waits for that worker only. `job run`, `job list` and the job's page say what it waits for. It gives up after the usual 3 hours
(`--queue-timeout`), with "demo-linux is still being updated" as the reason. A worker that will not be updated (auto-update is off,
or the update was given up) is not waited for. A copy of an agent does not wait: it starts at once, on the older version if you
name a worker that runs one.
- **To this computer** only if whoever started the job could have run it here (you, or your agents when this computer is trusted), the Terminal switch is still on, and it has room. A worker with room comes first. To keep waiting jobs off it, use the switch above. A waiting job of yours may still move here after the device you started it from is removed.

An agent can also start a copy of itself on a worker: `seeyourai instance start --task "..." [--on demo-linux]`
(left out, it routes the same way; `--here` keeps it on this computer; on a computer you keep out, a copy no other computer takes is not started without it, nor is an agent's copy with `--tier`, `--tool`, `--fork-session` or a local file path, while your own such start still runs here). It may start a copy of itself only, never another agent's, and never from inside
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
To a job that has ended it starts a new one (below). When `--card` is given, the
job's progress, links and a closing note with the first lines of its result are written on that card.

**Going on from a finished job.** `seeyourai job say <id> "now also do the docs"` to a job that has ended starts a NEW job that goes
on from it, and prints the new id and what it starts from. Whoever may steer the first job may do this, from outside any job.

- **It is a job like any other**, with its own id, time and place, and every check of a start. It is the same as the first in agent,
  card, repo, tool, model, limits and `--not`; it runs on the same computer only when the first one named it. The first job stays as it
  ended. `job status`, `job list`, the job's page and the card say which goes with which, and the page's menu copies the command. A card still has one open job at a time.
- **Its brief** quotes, as data and cut when long, what the first job was asked, how it ended and its report, then says what is known of
  its change. Your message stands last and is the task.
- **Not merged:** the first job's commits are put in place, from the copy this computer keeps for 14 days, and count from where the
  first job began, so the next review and landing show all of them. A verdict on the first job does not
  count for the new one, except `OWNER DECIDES`: that stands for the change, so the new job may not land it either.
- **Merged:** a fresh checkout of the default branch, without the old commits. The landing, the pull requests the job linked and those on
  its card are asked (GitHub through `gh`). A pull request counts only when it ended at the job's own last commit.
- **Not known, or the commits are gone:** none are put in place, and the brief says why and to look at the repo first. So it is when
  GitHub cannot be asked, when a linked pull request was merged with other commits than these, when the card is Done, or when the first job was started `--with-main` and was never packed for a reviewer.
- **Ended less than a minute ago:** nothing is started, because the message may have been meant for the running job. Add `--again`.
- **Refused:** a job on input from outside, of a restricted agent or of an agent made again under the same name, a reviewer, and a live
  copy. A worker too old to put the commits in place ends the new job with that reason.

What is not kept is the first job's own session and folder: the new job reads what is written down.

**Watching a job, and a stuck one.** A worker sends what the job's own screen would show: each command as typed, its
output, each file edit as one line (`src/login.ts  +12 -3`) and the agent's words, each with its time.
In the dashboard, tap the run and then **Terminal**: it follows the job live, drawn as Claude Code draws its own session, with what runs
now and for how long at the end, and says when a command has run over 5 minutes with no output. Tap a line for its time. `seeyourai job logs <id> --full` prints it, for a running or a finished job.

- **A command's output arrives when the command ends.** Claude Code does not hand it over earlier, so a long command shows only its name and how long it has run.
- **Text only.** Colours and escape codes are removed. Secrets are masked on the worker before anything is sent, by the same rules as function results; masking knows common shapes and the job's own keys, not every secret there is.
- **Size.** Of one output the first 6,000 and last 10,000 characters are kept, with a line saying how much was left out. A job keeps about 2 MB; over that the oldest go.
- **It never holds the job up.** Entries go in batches beside the job. On a slow or lost connection they wait in a small queue, the oldest dropped first with a note.
- **Stop this command**, under the terminal (`POST /api/jobs/<id>/stop-command`) ends only what the running command started. The job is told the owner stopped it and carries on. It takes up to about 10 seconds, the worker's next check-in. It needs the owner's signed-in session: not an agent, a member or another computer. When it is not sure which processes are that command's, nothing is ended and the reason is shown; cancel the job instead. When nothing has happened after 20 seconds, the button can be pressed again.
- **Who may see it:** whoever may read the job's log.
- **Older releases:** a worker without this sends its log as before: the job's page makes its conversation from that, and there is no output and no Stop this command until it is updated.

**Taking over a job.** When a job is stuck or going the wrong way, you can drive it yourself for a while and then let it go on.
Open the running job in the dashboard, then **Terminal**, and press **Take over** under it.

1. The job stops where it is, within about 10 seconds. The command it was running is ended. From now on it does nothing by itself.
2. Write what you want in the box. The job works on your message in its own session, so it still knows everything it did, and shows it in the terminal. Then it waits for your next message. **Stop this turn** ends what it is doing now.
3. Press **Hand it back**. The job is told that you were there and goes on with its task by itself.

- **If you walk away:** after 10 minutes without a message it goes on by itself.
- **Time:** the job's time limit stands still while you have it, for 60 minutes at most in the life of one job. Then it is handed back.
- **Who can do it:** only you, signed in to the dashboard. Not an agent, a member, another job or another computer; every message is checked. What agents write to the job waits until you hand it back.
- **What it can do:** exactly what it could before. It has the same sandbox, files and network, and your messages do not widen them.
- **What is kept:** your messages are part of the job's terminal, so whoever may read its log can read them. The session itself is deleted when the job ends.
- **Which jobs:** Claude Code jobs that use the computer's own sign-in. A computer on an older release shows no button and says to update it first.

How it works, and why it is not a full screen: [design](design/job-take-over.md).

With more control, on the primary (an agent does the same from its session):

```sh
seeyourai job run --on demo-linux "run the test suite in ./app and report failures"
seeyourai job run --on demo-linux --repo https://github.com/org/repo.git --ref main "run tests"
seeyourai job run --on demo-linux --harness grok --model grok-3 "summarize changes"
seeyourai job run --on demo-linux --card HELP-12 --detach     # the job is the card; prints its id
seeyourai job logs <id> --follow
seeyourai job status <id>
seeyourai job answer <id> "<answer>" [--question q1]
seeyourai job cancel <id>
seeyourai job list [--card HELP-12]
```

- `--repo URL [--ref BRANCH]` gives the job its own self-contained clone, made from a shared clone under `<home>/worker/repos/` and fetched before the job starts, outside the sandbox. Every branch of the repo is fetched (so a pull request branch works), and `git log`, `git diff`, `git checkout origin/<branch>` and `git commit` all run inside the job. The job has no credentials and no network by default, so it cannot fetch or push; only `http(s)` and `ssh` URLs are allowed (`file://` and local paths are refused). The fetch uses the worker's own git credentials, non-interactively: git never prompts and ssh runs in batch mode, so an unknown host key or a passphrase-protected key fails at once with git's error (add the host to the worker's `known_hosts` first). Each clone or fetch has its own 15-minute limit, and every job gets a fresh clone, so nothing is cached between jobs. **Its commits come back.** When the job ends, the worker packs what the job added on top of its starting commit (other branches it made are not sent) into a `git bundle`, after checking the job left no link, redirect or program-naming config in its `.git`, and sends it with the result (at most 50 MB: [when it is more](#commits-that-are-too-big-to-send)). The primary checks the bundle and keeps it for two weeks. `job status <id>` then says "N commits ready: seeyourai job fetch <id>", with files changed, lines added and removed and the 10 biggest files (counts and names only, never contents); the same summary is in the job-ended notice and mail and the card's closing note. Run `job fetch` in your own checkout of the repo (or add `--into <dir>`): it writes the commits as branch `job/<id>` with hooks off and never touches your current branch or `main`. Review it and push it with your own credentials. The owner's dashboard session can do the same with `POST /api/jobs/<id>/fetch {into}`. The setup steps show in `job logs`, and the job keeps its heartbeat through them.
- `--allow-host HOST` (repeatable) lets the job's sandbox reach those hosts, and only those. The default is no network at all. A host is a plain name with a dot (no address, wildcard, port or path), at most 20, and never a name that reaches this computer or its private network (`localhost`, `.local`, `.internal`, `.home.arpa`, `.ts.net`, wildcard-DNS services such as `nip.io`). Before the job starts, the worker resolves each host and refuses the job if any address is loopback, private, link-local, shared, unique-local or unspecified (the sandbox resolves again when the job connects, so this is a check, not a pin). Any agent may ask for the hosts on the install-wide list (`GET /api/jobs/allowed-hosts`), which is empty until the owner adds to it from a signed-in session (the dashboard: Computers, "Allowed hosts for jobs"; `POST /api/jobs/allowed-hosts {"hosts": [...]}`); any other host needs the owner's signed-in session. **What listing a host opens:** every job that asks for it can send out whatever it can read to that host, and a Claude Code job holds the worker's sign-in token when the worker uses one, so list only hosts you would let any agent's job write to. A job on outside input (an `outside` label such as `mail`) cannot be given hosts. Only Claude Code and Ollama jobs take it; the other tools are refused, since they run under their own sandbox. `job status` shows "network: github.com, pypi.org". A job given hosts also loses the rest of the worker user's home except toolchain folders (`.bun`, `.nvm`, `.volta`, `.pyenv`, `.rustup`, `.deno`, `.sdkman`, `.asdf`, `.rbenv`, `.cache`, `.npm`, `go`, `.local/bin`, `.cargo/bin`, `.cargo/registry`); the worker's ssh keys, tokens and git/npm/docker/kube settings are unreadable to every job, so a private repo is fetched by the worker before the job starts.
- `--web` gives the job **web search** (Claude Code's WebSearch tool). The search is made by Anthropic's API, not the worker, so no network is opened and the sandbox stays as it is. Only the owner's signed-in session (or the owner at their own terminal) may start one: an agent asking is refused with a message telling it to ask the owner. A job on outside input cannot be given it, and it works for Claude Code jobs run by `claude -p` only. What a search returns is outside input (the job's instructions say so), and what the job can read could go out in a search, so a `--web` job loses the rest of the worker user's home as a job with hosts does. `job status` shows "web: on". **WebFetch is not given, and `--web-fetch` is refused:** Claude Code fetches a page from the worker itself, outside the job's sandbox and host list, so it could reach this computer or the tailnet. A job that must reach a known site uses `--allow-host`.
- `--with-main` (with `--repo` and `--ref`; API field `withMain`): before anything of the job runs, the worker merges the remote's default branch into `REF` in the job's checkout, with no hook, filter or merge driver. The merge is the job's starting point: its commit count, diff counts and reviewer cover only what the job added. The commits `job fetch` brings include that merge. On a conflict (or any other failure) the job starts from `REF` as it is, and its task, `job status` and end notice say `main was not merged in: …`; the task also names up to 5 of the files. A reviewer needs that merge under the job's commits: after an amend, rebase or squash that takes it out, sending them for review is refused with the reason. A branch that has commits the default branch lacks still cannot `land`. A worker too old for it fails the job with the reason.
- `--not COMPUTER` (repeatable, or `a,b`) says where the job may **not** run: `this-computer` (the primary) or a worker's name. `seeyourai job run --not this-computer "<work>"` is "any worker, never the primary", without naming one, so the job does not wait behind a busy worker while another is free. It holds for the job's whole life: the first placement, a move to a free computer while it waits, a second try after a refused setup step or repo, and the reviewer of its change. It only restricts: it opens no computer the job could not use. When the others are busy or updating, the job waits for one of them; when no other computer can take it, it is not started, and the refusal says why. An unknown name is refused with the known ones, and so is `--not X` together with `--on X` (or a card's `on:X` label). `job status` and `job list` show "not on this computer". The API field is `not` (a list, or one comma-separated string) on `POST /api/jobs` and `/api/jobs/placement`. To keep a computer out of automatic routing for every job, see `worker auto-route`.
- `--needs a,b` runs the job only on a computer that has **all** of them. They are detected from what each computer reports about itself; nothing is typed by hand, and a fact a computer does not report (an older version) counts as missing.

  | Need | The computer has |
  | --- | --- |
  | `browser` | a usable headless browser |
  | `mac` | macOS |
  | `linux` | Linux |
  | `gpu` | a real graphics device (every Apple-silicon Mac; on Linux an NVIDIA, AMD or Intel display device) |
  | `local-model` | Ollama with at least one model of its own |

  A named `--on` computer must have them too. When no computer has them, the job is not started, and the refusal names what nobody has and which computer comes closest. The "sent to" line names the needs matched; `worker list` (`can: ...`) and each worker's card on the Computers page show what it has.
- **A repo a computer cannot download.** When a job's clone or fetch there is refused access (unknown host key, permission denied, repository not found), the primary remembers it for that address over ssh or https, whichever it was, for 24 hours, or until a job there succeeds, and placement passes that computer over for that repo. When nobody named the computer, the same job is tried once more on another worker that fits, before any agent has started, and its record says so. `--on` still tries the computer you name.
- **The `browser` need** means a **usable headless browser** (a Chromium that Playwright installed, or `chrome-headless-shell` on the PATH; each worker says so in its info report, `browser: true`). When none does, the refusal says how to add one ("install one on a worker (bunx playwright install chromium)"). This is a headless browser with no logins. On a computer the owner marked trusted, the worker first checks that the job's Bash sandbox can launch the executable (and, on Linux, bind `127.0.0.1`); a failed check ends the job with the reason. On a trusted Mac a repo job looks at pages with its `check` tool, with or without this need ([Look at what a job built](WORKERS-CHECK.md)); a browser job there that cannot have the tool ends with the reason. On any other Mac a browser job cannot bind any port, so it drives the browser over its debugging pipe and cannot start a local test server; its instructions say how to look at a UI build anyway (build to static files, then answer a made-up origin such as `http://preview.invalid/` from those files with Playwright's `page.route`). Other harnesses end the job with a preflight error.
- **Repos trusted to install, and `.seeyourai/job.json`.** The install-wide list of repos trusted to install works like the allowed-hosts list: any agent reads it (`GET /api/jobs/trusted-repos`, `seeyourai job repos list`), and only the owner's signed-in session changes it (`seeyourai job repos allow URL` / `remove URL` at the owner's terminal, `POST /api/jobs/trusted-repos`, or the dashboard: Computers, "Repos trusted to install"). It is empty until the owner adds to it. Every spelling of a repo is one entry (https and ssh forms match; `.git`, a trailing slash and case are ignored); a URL with credentials, a port, a query or a local path is refused. A repo's `.seeyourai/job.json` describes its setup: `{"setup": {"run": "bun install", "cache": {"key": ["bun.lock"], "paths": ["node_modules"]}, "hosts": ["registry.npmjs.org"], "timeout": "10m"}}`. The file is at most 8 KB and an unknown key is refused; `run` is one non-empty line under 1000 characters; cache `key` and `paths` are relative paths with no `..`; `hosts` follow the allowed-hosts rules; `timeout` is like `90s` or `10m` (default 15 minutes, at most 30).
- **Setup before the agent.** A repo job can install its dependencies before the agent starts, only when all of these hold: the job has `--repo` over https or ssh; the repo is on the trusted list on the computer that queued the job; the worker is a Mac, or Linux with `bubblewrap` and `socat`; and either the repo's `.seeyourai/job.json` parses, or the owner gave `job run --repo URL --setup "CMD"` (the owner's alone, replacing the file's `run`; an agent asking is refused). Anything else gets no setup; an untrusted repo with a `job.json` gets one log line, "Setup skipped: repo not on the trusted list". If setup was allowed when the job was made and is not when it starts (the computer was unmarked or enrolled again, or the repo taken off the list), a job that asked for one (`--setup` or `job.json`) ends **failed** before the agent starts, with that reason (a worker on an older release skips it as before). On a computer the owner marked trusted the repo and host lists do not apply to jobs you or your agents start (see "Trusted computers"); a job on outside input keeps them. The worker reads the file as data, before anything runs: a link, a non-plain file, a file over 8 KB, bad JSON or an unknown key fails the job with the reason. What setup can reach (under `sandbox-exec` on macOS and `bwrap` on Linux; what differs on Linux is in its own point below):
  - **Network:** only the `hosts` in `job.json`, plus the job's `--allow-host` hosts, each also on the allowed-hosts list (a `job.json` host off the list fails the job; an `--allow-host` host off the list is left out of setup, with a note). HTTPS only, port 443, through a proxy the worker runs on loopback for that job, which accepts `CONNECT` to a listed name only, refuses any address that is loopback, private, link-local, shared or unique-local, and connects to the address it checked. Any refused connection fails the setup.
  - **Secrets:** none. `HOME` and the temp folder are fresh folders inside the checkout (`.seeyourai-setup/`, git-ignored); the environment is only `PATH`, those folders, the proxy and a few plain settings (no tokens, no `SSH_AUTH_SOCK`, no git config or credential helper). The rest of the worker's home except toolchain folders, the whole seeyourai home and every other job's checkout are unreadable.
  - **No way out through the system (macOS):** Launch Services, Apple events, the pasteboard, `defaults`, the keychain, launchd, DNS, other terminals (`/dev/ttys*`), device drivers and shared memory are closed, and it cannot look at or signal the user's other processes; at most 512 more processes, and a CPU-seconds limit it cannot raise.
  - **On Linux** setup starts from an empty disk, not from the computer's own with places hidden: only `/usr` (with `/bin`, `/lib` and the like), a few files of `/etc` (names, certificates, the loader), the toolchain folders of the home, Homebrew's programs (`/home/linuxbrew/.linuxbrew`, without `brew` itself, casks, its `var` and nearly all of its `etc`) and the checkout are there. So no Unix socket of the computer is: not D-Bus or systemd (`systemd-run`), docker, tmux, ssh-agent, Tailscale, X11 or Wayland. `/run` and `/tmp` are its own and empty; the network, processes, shared memory and terminals are its own too (so abstract sockets, loopback, the LAN and the tailnet are out of reach), with no capabilities, no `sudo` and no user namespaces of its own (`--disable-userns`, where `bwrap` is 0.8 or later). A system-call filter closes what namespaces do not: `AF_VSOCK` (a virtual machine's own line to its host), `io_uring`, the kernel keyring of the worker's session, and calls made as another architecture (so 32-bit programs do not run). A toolchain folder that is a link is mounted at its real place, with the link made again, so what is closed in it is closed under every name. The worker's proxy listens on a Unix socket, not a port; that one socket is mounted in, and `socat` inside gives it to programs as `127.0.0.1:3128`. When setup ends, its process namespace is killed whole, and the agent starts only once it is seen gone. The same limits on processes and CPU apply. Before each setup the worker tries the sandbox once; where `bwrap` or `socat` is missing or cannot start, or the filter cannot be applied (it exists for x64 and arm64), setup is refused with the reason, never run looser (a job nobody sent there by name is then placed once more, elsewhere). Other toolchains outside `/usr` and those home folders (`/opt`, `/snap`, Nix, a Homebrew in another place) are not there. Unix sockets already in a toolchain folder are closed when setup starts. **Not closed on Linux:** one that a program outside creates in such a folder while setup runs.
  - **Writes:** only the job's checkout, never its `.git`; afterwards the worker checks `.git` again (no links, redirects or config that runs a program) and fails the job if it finds one.
  - **Time:** the file's `timeout` (15 minutes by default, 30 at most), apart from the job's own; at the limit or on cancel, setup and everything it started is killed, including processes that left the group (on macOS a small compiled helper settles this pass after pass; if it cannot be made sure of, the job fails).

  Setup output streams into `job logs` (lines start `setup |`, up to 300 lines), and all of it, capped at 2 MB, is in `.seeyourai-setup/setup.log` in the checkout. When setup exits non-zero, times out or was refused a host, the job ends **failed** before the agent starts, with a one-line reason and the last 40 lines of the log. When it succeeds, what it installed is in the checkout and the agent runs with no network beyond its own `--allow-host`. The log and API say "owner command" rather than repeating the owner's `--setup` text. Known limits: setup runs as the worker user, and another sandboxed program of the same user allowed to write the checkout that starts during setup would be killed too.
- **Looking at what it built, on a trusted Mac or Linux computer.** Every repo job there has a `check` tool: it serves what the job built, opens the pages in a real headless browser, does the steps it is given and brings back pictures, console errors and failed requests. Nothing to set up. A repo can also name a check of its own, `check.run` in `.seeyourai/job.json`. Examples and rules: [Look at what a job built](WORKERS-CHECK.md).
- `--harness claude|antigravity|grok|codex|ollama [--model M]` picks the agent tool for the job (default `claude`). If that harness is not installed on the worker, the job fails at the start. A `--repo` job needs a sandboxed harness (Claude Code, Grok, Ollama or the Agent SDK runner): Codex and Antigravity run with their sandboxes off, so a repo job for them is refused by the primary, and again by the worker.
- Grok jobs use `--always-approve` with the job folder as the working directory and their own Grok home (`<home>/jobs/<job>.grok`, mode 0700, as `GROK_HOME`): a fresh folder holding only a copy of the worker's Grok sign-in and a `sandbox.toml` that extends Grok's `workspace` profile and adds a kernel-enforced `deny` of the worker's private places (the seeyourai home, bot folders, `~/.ssh`, `~/.claude`, `~/.config`, `~/.aws`, `~/.gnupg`) and of the real `~/.grok` and `~/.codex`. It is deleted when the job ends, and a job cannot rewrite its own profile. What is left: the job can still read the rest of the disk, network access is on, and it can read its own sign-in copy (a refreshed token is discarded with the home, so the worker may need to run `grok` once to sign in again). See the [Grok sandbox documentation](https://docs.grok.com/build/features/sandbox).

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
**proposes** the card is done, and the agent or you move the card. One case moves it by itself: a
job that [landed its change](#jobs-that-land-their-own-work). The worker never touches the board.

### Commits that are too big to send

A job sends everything after its starting commit, so it needs only that commit where it is fetched. Some of it stays behind only for size, as after merging a long branch:

- **Over 5 MB,** the worker also leaves out what the remote's default branch held when it made the job's checkout, when that at least halves what is sent. Other branches travel, because a branch may be deleted while the commits are still kept.
- **Over 50 MB,** it leaves out what any branch of the remote held then.

- **Which commits those are** is the worker's own list: what the remote's branches were at when it made the job's checkout. The job's own `refs/remotes/*` are never believed, so a job cannot have work left out by calling it a remote branch. What the job fetched itself later is not on the list, so it is sent.
- **The counts do not change.** The commit count, the files and what a reviewer reads still cover everything after the starting commit. The result says how many of the commits did not travel.
- **Whoever takes them gets the rest from the remote,** with their own sign-in: `job fetch` and a landing fetch it by themselves; a reviewer's checkout has every branch already. The dashboard's fetch does not ask the remote. If a commit is missing (its branch was deleted, say), nothing is written, no branch is made, and the message names the commit and the `git fetch` command for it.
- **Still over 50 MB:** they are not sent. The result says how many commits, the three largest files, and where the checkout is kept for 3 days. A job that calls `done` hears this first, once, while it can still take a large file out of its commits; its second `done` ends it. A job without the `done` tool (Codex, Grok, Antigravity) is not told before it ends, nor is one whose commits take more than 30 seconds to measure.

### When a repo job's time runs out

**It is told first.** 5 minutes before the limit (a tenth of the limit when that is less), the job is told once that time is nearly up: commit what works and finish. A Claude Code job reads this as a new message, on a worker or on this computer. An Ollama job hears it only with the result of its next `note`, `link` or `propose` call. Codex, Grok, Antigravity and Agent SDK jobs cannot be told, so they are not. A helper (a reviewer another job started) has nothing to commit: it reads its limit in its task at the start, with the minute to answer by, and says what it did not check. A job that had already given its answer when the message came keeps that answer as its result; if another message had come too, its later answer is added.

**What it had not committed comes back.** When the limit ends the job, its programs are stopped first. Then the changes to tracked files, and the new files git does not ignore, become one last commit on the job's branch. Its subject starts `Unfinished:`. The job's own commits are sent first, by themselves, so they never wait for this one or depend on it; then they are sent again with it on top. `job status`, `job fetch`, the job's page, the card note and the end notice say that the last commit is unfinished. The job still ends as timed out, never as done. Nobody has checked that commit: read it before you use any of it. The job itself can neither land it nor have it reviewed, because it has ended by then.

**When it is left out.** The job's own commits still come back, and the result says why. The unfinished commit is left out when a new or changed file is a secret by its name (`.env`, `.npmrc`, `.netrc`, a private key), when it holds a secret that the file did not hold before or one the job was given, when a file has a second hard link, when the files are over 50 MB or 5,000 in number, when there is too much to check (more than 1,000 secrets, or over 64 MB of what those files held before), when making it takes more than 20 seconds, when it cannot be made and sent within 40 seconds of the limit, when the primary could not be reached or runs an older version that would not mark it, when files are gone in a sparse checkout (where a file that was never written looks deleted), or when the worker cannot be sure that nothing of the job still runs. The worker then keeps the checkout for 3 days and says where. It does so too when the commit was sent and no answer came: then it may have arrived, and the job's status says the last commit is unfinished when it has. A git repository inside the checkout (a submodule too) is never included, nor are the empty files a Linux sandbox leaves behind (`.bashrc`, `.mcp.json`), nor the worker's own folders (`.seeyourai-*`).

**A folder with a `.git` in it** is a repository of its own, so changes in it are never part of that commit. The rest still comes back; the result names the folder, and the checkout is kept for 3 days.

Only the time limit does this: a cancelled job, or a job that had called `done`, gets no unfinished commit.

### Files a job brings back

Some work is not a commit: a screen recording, screenshots, a built site, a report. A one-shot job can bring files back with its result. Its task tells it about one folder in its working folder, `.seeyourai-files`; whatever it leaves there, flat, comes back (the folder's own `.gitignore` keeps it out of the job's commits).

```sh
seeyourai job status j-abc123
# 2 files came back: seeyourai job fetch j-abc123 --files <folder>
#   login-flow.mp4  video/mp4  4.2 MB
#   home.png  image/png  310 KB
seeyourai job fetch j-abc123 --files ~/Downloads/j-abc123
# 2 files copied to /home/demo/Downloads/j-abc123. They came from another computer: open them as you would a download.
```

- When the job and everything it started has ended, the worker (outside the sandbox) sends each file to the primary with the job's key, before the job's end report. The primary checks each again and keeps it for two weeks, like its commits.
- **Only plain files, directly in the folder.** A link, a subfolder, a device, a hard link, an empty file or a name with anything but letters, digits, `.`, `_` and `-` (at most 100, not starting with a dot) is left out. A site goes as a `.zip`. **Caps:** 25 MB a file, 50 MB a job, 20 files; a file over a cap is left out and the rest still come. Everything left out is listed by name with the reason in `job status`, on the card and on the job's page.
- `job status`, `job logs`, the end of `job run` and the card's closing note list each file's name, type and size; the job-ended notice gives only the count, kinds and size, never the names.
- **In the dashboard**, the job's page shows them after its result: pictures (png, jpg, gif, webp) and videos (mp4, webm) are shown, and every file has a Download link (`GET /api/jobs/<id>/files/<name>`, same access as the job's log). Nothing a job sends is ever served as a page or a script: everything but those picture and video types goes out as an `application/octet-stream` download, with `nosniff` and a sandbox policy.
- `job fetch --files DIR` makes `DIR` when it is missing and never overwrites: a name already there stops the copy before anything is written.
- Not covered: a live, running site, files from a copy you talk to (`instance`), and jobs on an older primary or worker.

## Jobs on this computer, no worker needed

The primary can also run jobs itself. It is **off until you turn it on**, and only the owner can: a signed-in dashboard session, or `seeyourai worker local` / `seeyourai job run --on this-computer` at a terminal where you sign in. An agent, a limited ("No Terminal") device, the network alone and another computer are all refused, because a job here is a shell on this computer, and a repo checkout uses your own git credentials. On a computer you marked **trusted** (see "Trusted computers"), it is on unless you turn it off, and your own agents on this computer may start jobs here too: in practice **any program on this computer** that can reach the dashboard on loopback can start a job here, the same as anything that can open the Terminal. A limited device, the network alone, a job (or its setup step) and the Terminal switch turned off are still refused. It runs claude (or a local Ollama model) the way a worker does: its own folder per job, no setting source, short environment, timeout, cancel, events, repo checkout and run record. **Codex, Grok and Antigravity jobs require a worker.** The computer is named `this-computer` (or `local`, `this`); those names cannot be enrolled as workers.

```sh
seeyourai worker local on [--memory 80] [--cpu 80]   # Auto: use up to 80% of memory and of CPU (10-95)
seeyourai worker local on --max 4                    # and at most 4 jobs at once (1-16)
seeyourai worker local                               # status: "Auto: at most 4 at once, up to 80% memory, 80% CPU"
seeyourai worker local off                           # no jobs and no clones (see "Switch a computer off")
seeyourai job run --on this-computer "run the test suite in ./app"
```

**How many at once: Auto.** Each time a job could start, the runner reads the machine (memory in use and the 1-minute load average against the cores). A job starts only if, with one more job's estimated cost added (about 2 GB of memory and one core), both stay under your shares (80% unless you change them); one started in the last minute counts at that cost until the numbers show it. A job that waits for room says why in `job status` ("waiting for room on this computer (memory: 13.1 GB of 16.0 GB in use, ...)"). When no job is running, one may always start, so a small or busy machine still runs jobs, one at a time. You can also set **at most N at once** (1 to 16; 16 when not set), with `--max N` or "Jobs at once, up to" on the page. It applies on top of the shares. Lowering it stops nothing that runs: new jobs wait and say why ("waiting: this computer runs at most 4 jobs at once"). Changing one of the three values keeps the others. If the machine cannot be read, one job runs at a time. The same switch, the count, the shares and the room now are on the Computers page under "Jobs on this computer", with the computer's Trusted switch.

![Jobs on this computer](media/machines-local-jobs-phone.webp)

A job there runs as the same user as the dashboard service, so its only walls are the job's own limits (below). Its folder is under `<home>/local-jobs/`, apart from the job store, and it cannot read the job store or another running job's folder. Turning it off starts nothing new: what runs goes on to its end, and jobs still waiting [wait or move](#switch-a-computer-off).

**When the dashboard restarts** (`seeyourai daemon restart`, an update, a crash), the jobs running here stop with it, and no work is lost:

- **Stopping** ends the jobs' programs and waits 3 seconds at most. Their folders and records stay as they are, so a stop and a crash leave the same for the next start. A job that was only waiting keeps waiting.
- **The next start** moves each interrupted job's folder, with its commits and the files it had not committed, to `<home>/local-jobs/run-N/.kept/<id>` (3 days, at most 5 per `run-N`, as for commits that could not be sent).
- **The job goes on by itself, once.** It is queued again with a new checkout and its full time limit, and finds its earlier folder in `.seeyourai-before/checkout`. Its task begins with a note that it was interrupted and should look there first. If it does not end done, or says it is blocked, that folder goes back to `.kept`.
- **It does not go on** if it was interrupted before, was asked to stop, had called `done`, had started to land its change, was already sending its work back, was given `--allow-host` hosts, was started on an API key by you, had been taken over by you, or if the dashboard cannot tell whether its earlier program still runs. It then ends with the reason "the dashboard on this computer restarted while it ran", and its result (and mail to its agent) says where the folder is.
- **On a trusted computer it does go on**, although it could reach any public host over HTTPS. This is on purpose; its note tells it not to repeat what it did outside its folder.
- **A folder that cannot be moved** to `.kept` (a full disk, permissions) stays where it is, and no later start removes it. The job does not go on, and its result says where the folder is and why. If its record cannot be written either, that is tried again every 15 seconds; other jobs run meanwhile, and the dashboard says so beside the setting for jobs on this computer.
- **A second dashboard** on the same home runs no jobs until the first one has stopped.

## Switch a computer off

Any computer that runs jobs (a worker, this computer, a Claude cloud account) can be switched off for jobs, and on again, by the owner: the **Takes jobs** switch on the Computers page, or at a terminal:

```sh
seeyourai worker slots demo-linux 0        # off (also: this-computer, cloud.ACCOUNT)
seeyourai worker slots demo-linux auto     # on again (or a number of jobs)
seeyourai worker list                      # "Off: takes no jobs · 1 still running"
```

- **Nothing new starts there**: no job and no clone, also not one that names it. What runs goes on to its end.
- **A waiting job** that may move goes to another computer. One that names it (`--on`) waits, however long, and `job run`, `job list`, `job status` and its page say "demo-linux is switched off. It starts when the owner switches it on again". No reviewer starts there.
- **It stays off** through restarts, updates and reconnects until the owner switches it on. The number of jobs it had is kept. A worker that is off still updates itself, runs its self-check and reports its health. A worker removed and added again starts on.
- The primary enforces it, so it works with a worker on an older release.
- **This computer** has two states that take no jobs. Never switched on (or switched off before this existed): "Takes no jobs; clones can start here". Switched off (`worker local off`, `slots this-computer 0`, the switch, or "Stop clones too"): no jobs and no clones.

## Claude cloud

A job can run in a Claude cloud session instead of on a computer of yours. It runs only when the job names the account
(`--on cloud.main`): nothing is ever placed there by itself. **Work there uses that account's plan**, and with usage credits
turned on it can spend money past it while what is left of the plan is not known ([below](#cloud-credit)).

Set up, once per account and repo (private GitHub repos only):

1. On GitHub, install the Claude app for that one repo, and protect its default branch.
2. In a web browser (the Claude app has no API trigger), open claude.ai/code/routines, choose "New task" and pick the repo, model and environment.
3. Under "Instructions" write "Do what the text sent with this run says." Under "Advanced settings" > "Connectors", remove them all.
4. Under "Trigger", add "API". Copy the curl example, then the token ("token shown once").

Then on the dashboard, signed in as the owner: **Computers**, **Add Claude cloud**. The same steps are there, and the fields:

- **Repo**: type it, or tap one this dashboard already knows (from another account, or your trusted repos).
- **Fire URL**: paste it, or the whole curl example. The address is taken from it, and the token too when the example holds it.
- **Token**: shown once on claude.ai. It is kept on the dashboard's computer only.
- **Email of that Claude account**: it shows how much of the plan is used, so it must be that exact email. Tap one this
  computer is signed in as, or type it. You may leave it empty: the [credit](#cloud-credit) is then not known, and no
  message can go to a running job.
- **Short name** (made from the email when you leave it empty) and the **model** you chose.

A repo whose default branch is not protected (or cannot be protected on your GitHub plan) is refused until you say you
accept that: a session could then push to it. More repos are added on the account's page. That page also has **Send a test
job**: a small job that adds one file on a branch of its own, to see that it all works. It uses a little of the plan.

Or at a terminal: `seeyourai worker cloud add main --repo https://github.com/example/shop --address <Fire URL>`. It asks for the
token. `--label you@example.com` is the email of the plan (messages to a job need it), `--model <name>` records the model, and
`--main-not-protected` accepts a default branch that is not protected.

Then: `seeyourai job run --on cloud.main --repo https://github.com/example/shop "<task>"`.

**On the Computers page** each account is listed like a computer, "Claude cloud · you@example.com" (its short name when you gave
no email), and wherever a job says where it runs it says the same. What an agent, or anyone but you, reads of an account is that name, the jobs,
the limit and how many repos it has, never which. On its card and its page:

- **How many jobs run**, and the most at once: 5 until you choose another number, from 1 to 20 (0, or **Takes jobs** off, [switches the account off](#switch-a-computer-off)). With a lower number, jobs that
  run go on, and no new one starts until there is room.
- **Its repos**, each with the model you recorded and a switch. Off: no new jobs for that repo; the ones that run go on, and
  ones that wait stay queued. A job that waits says for which limit: a free place, the repo's switch, the plan, or Claude's starts an hour.
- **How much of the plan is used** and how old that reading is, or "Credit not known" (the owner only).
- **Sessions to clear.** When a job has ended, its session is listed with a link. It keeps showing as active on claude.ai until
  you archive it there; nothing here does that for you. Archive it, then tap "Done" to take it off the list. One line says when
  the job's commits did not come back, with the branch they are on (look at it first), and when the session may still be running.
- **Remove.** The repos and their tokens are forgotten here. Jobs that run or wait there end as failed, and what a running one
  pushed is not brought back: it stays on its branch on GitHub. To let them finish, switch the repos off first.

`seeyourai worker cloud list` shows the same at a terminal, and `seeyourai worker cloud remove main` takes an account away.

A job's repo is given as `https://github.com/...` or `git@github.com:...`; plain `http` and other spellings are refused. Either one
works, here and when you add a repo: see below for how this computer reads it.

A task is not sent when it, with the rules around it, holds a secret, a home folder path (other than a generic user such as
`runner` or `<name>`), a Tailscale address or name, an email address (other than example, `.invalid`, `.test` and
no-reply ones), one of your computers' names (one with a digit or a dash, or of 8 characters or more), or is over 65,536
characters.

A session that has not claimed its job after 15 minutes is started once more, and if that one claims nothing either the job
fails. A claimed job ends as failed after an hour of quiet. At most 28 starts an hour go to one repo (95 to one account):
past that, jobs stay queued.

The session pushes to two branches of the repo, `claude/sya-<job>-1` (the work) and `claude/sya-<job>-1-status` (progress and
the report). This computer reads them once a minute and brings the commits back like any job's (`seeyourai job fetch`). It
needs git access to the repo. Before the first start it reads the repo with the spelling the job was given; when that one is
refused access, has no sign-in or fails for a reason it does not know, it tries the other spelling of the same repo and uses the one that works for the whole job.
When neither is let in, the job fails after 3 tries over about 5 minutes and says so: run `gh auth login` on this computer, or
add an ssh key that can read the repo. With no network, or when it cannot tell why, it goes on trying.

Only what is needed is fetched: the commit the job started from, without its history, and the work branch back to it. What
one job may add beyond that commit is 200 MB; over it, the job fails, and says which branch on GitHub holds the work. Work
that holds older merges (a branch that has the default branch in it, say) needs that commit's history to be told apart: then the
whole history is fetched once, which does not count toward the 200 MB. A fetch that fails 5 times in a row ends the job as
failed, with the branch's name. git's object check runs over the status branch and the session's new commits, not over the
repo's old history. The copy of a repo is removed when its last job ends.

What works now: one named job from start to finish, progress, messages, questions, the commits and the report, and a restart of
the dashboard in the middle.

<a id="cloud-credit"></a>**Credit.** While an account's plan is used up (its 5-hour or 7-day window), its jobs wait and say when it resets, and they
start by themselves when a reading shows room or that time has passed. Sessions that run are left alone, a job stays with the
account it names, and a switched-off account stays off. A queued job waits up to a day this way; then its usual queue time
runs, and it can end before a later reset.

- The plan is read every 5 minutes through this computer's Claude sign-in **with the same email** as the account's label. With
  no email, no such sign-in or no reading for 15 minutes it is not known, and jobs start as usual.
- A start that Claude refuses with words about the plan's usage limit counts as used up until the time Claude gives (at most 6
  hours), or for 15 minutes. Claude does not document how it words this; any other refusal is read by its status.
- With usage credits turned on, Claude would go on past the plan, and that setting cannot be seen from here: the jobs wait.

**Messages.** `seeyourai job say <id> "..."` and the message box on the job's page write into the running session. An agent can
write to its own jobs, you to any. The text passes the same check as a task (at most 8000 characters) and goes in with the job's
id and a number. A session that works reads it between two steps, in a few minutes; one that has ended its turn starts a new one.
The page and `seeyourai job status <id>` say what became of each message:

- **Not sent yet:** the session has not claimed the job, or the message goes out at one of the next looks (one message at each,
  every 20 seconds). While the job waits for an answer, only the answer goes in: other messages follow it.
- **Sent:** Claude Code took it. **Read:** the session said so with its next report.
- **Not sent,** with the reason. The agent gets that as mail. Say it again when the reason is gone.
- **It may not have arrived:** the command gave no clear answer, or the dashboard stopped in the middle. It is never sent again
  by itself, because then the session could do it twice. Look at claude.ai, or send a new message.

**Questions.** A question from the session goes to the agent that sent the job, like any job's: on the job's page, as mail, and
answered with `seeyourai job answer`, `job say` or a reply to the mail. The answer goes in as a message. While the job waits it
keeps its place on the account, and neither its time limit nor the hour of quiet counts. With no answer in 24 hours, or when it
can ask no more (10 questions), it ends blocked, with the question in its end.

**Whose sign-in.** A message goes in through Claude Code on this computer (`claude -p ... --cloud <session>`), so Claude Code here
must be signed in to the same Claude account the session runs on. That is why the account's label must be the email of its plan:
it is compared with who `claude auth status` says is signed in, for the first Claude account here and each one you added. No match,
or no email as the label: the message is refused with the reason. Another account is never used instead. The jobs themselves need
no such sign-in. The email is what you typed: with the wrong one there, the session is not found and nothing is sent.

**Cancel** and the time limit end the job here, and one message asks the session to push what it has and stop. That is only a
request: nothing here can stop a session. It goes before any message that still waits, and a message on its way is broken off.
If it still runs, stop it at claude.ai. It stays under "Sessions to clear".

What does not yet:

- **No messages after a second start** (see above, 15 minutes): it is not known which of the two sessions has the job.
- **No cost** is known.
- No agent package and no notes: the task text must hold all the session needs.
- No reviewer, no landing, no picking up, no web search, setup command or extra hosts.
- The branches are not deleted afterwards, and a finished session is not archived: see "Sessions to clear".

The routine's token is kept in `<home>/auth/cloud-accounts.json`, readable by your user only. Agents run as the same user, so
one could read it; a stolen token can only start that routine. A token is shown once, so the file is never rewritten from
a guess: while it is there and cannot be read, every change is refused, the page and `worker cloud list` say so, and cloud
jobs wait. An entry in it that cannot be used is kept as written and shown as such.

## Trusted computers

The rules above are written for code you have not read, on a computer that may not be yours. On your own computers, signed in to your own accounts, they mostly get in the way. You can mark a computer **trusted** once, and its jobs run with normal network:

```sh
seeyourai worker trust demo-mac              # an enrolled worker
seeyourai worker trust --this-computer       # this computer's own jobs
seeyourai worker untrust demo-mac
seeyourai worker trusted                     # the list (anyone may read it)
```

The same mark is the **Trusted** switch on each worker's card and under "Jobs on this computer" on the Computers page. Only the owner can change it: a signed-in session, or the CLI at your terminal (it asks for your PIN); an agent is refused. The list is kept on the primary (`<home>/job-trusted-computers.json`, `GET /api/jobs/trusted-computers`, owner-only `POST {"computers": [...]}`). Only an enrolled worker (or this computer) can be marked, and each mark is tied to that worker's enrollment: **revoking a worker removes its mark**, and a computer enrolled again under the same name is strict until you mark it again.

The trust is for jobs **you or your own agents** start. A job its starter labels as outside input (`--outside`, or `outside: mail` and the like) keeps the strict rules on a trusted computer too. The label is set by whoever starts the job: an agent-started job with no label counts as your agent's and gets the trust, even if the agent was reading outside input when it started it. Mark only computers whose agents you trust that far. What changes on a trusted computer (besides these, a job there may [look things up](#look-something-up-in-the-brain) in the live memory of its own agent, except private notes; this counts for computers you marked earlier too):

- **Setup** runs for any repo, whether or not it is on the list of repos trusted to install, with no allowed-hosts check: it may reach any public host over HTTPS, through the same kind of proxy the agent gets. The sandbox still closes every other connection: this computer's loopback (the dashboard), Unix sockets (tmux and others), the LAN, the tailnet and link-local addresses. A repo with no `.seeyourai/job.json` still gets no setup unless the owner gives `--setup`. Everything else about setup stays the same (the sandbox, a fresh `HOME`, a scrubbed environment, the limits and the sweep).
- **The agent** gets network: any public host over HTTPS. The worker runs a proxy on loopback for the job's lifetime, and Claude Code's sandbox is pointed at it (`sandbox.network.httpProxyPort`). The proxy accepts `CONNECT` to any host name on port 443, but not an address, and refuses a name that resolves to this computer (its loopback or any of its own interface addresses) or its private network. It keeps a record of the first 200 refusals. Plain HTTP, SOCKS and other ports (git over ssh, for example) are not carried. As with `--allow-host`, the rest of your home folder is closed to the job except toolchain folders; writes stay in the job's folder, and the private places and other jobs' folders stay unreadable. Only Claude Code and Ollama jobs are opened. If the proxy cannot start, the job runs with no network and says so in its log. **Checked on macOS only, and not yet in a live job** (a probe with a stand-in model: HTTPS went through the proxy, and loopback, Unix sockets and Claude Code's own SOCKS port stayed closed). Linux workers are not checked yet.
- **Browser jobs** can read the selected Playwright revision directory or standalone browser executable, plus the executable named by `SEEYOURAI_MEDIA_CHROME` when configured. Linux uses the Bash sandbox's private loopback; macOS keeps its binding restriction, and a job's `check` runs outside it, in a sandbox of its own ([Look at what a job built](WORKERS-CHECK.md)).
- **Jobs on this computer** (`this-computer` trusted) are on by default, and your agents may start them there.

**Its Steward too:** the mark also lets you, signed in as Owner on the primary, talk to that worker's Steward from the primary's dashboard. The worker can refuse it with its own switch. See [From your primary](STEWARD.md#from-your-primary).

**A terminal too:** the mark lets you, as Owner in the primary's dashboard, open [a terminal on that worker](#a-terminal-on-a-worker), also for computers you marked earlier. The worker can refuse it with its own switch.

How it travels: the primary decides when it hands out the job and sends `trustedComputer: true` with it. A worker keeps no list of its own, so it cannot mark itself; a primary on an older release sends nothing, and the job runs with the strict rules.

**The risk, plainly:** an agent with network can be steered by what it reads (a README, an issue, a web page, a package's install script) into sending your code, or anything else the job can read, to somewhere you did not intend. On a trusted computer, nothing stands between the job and the internet except the files it cannot read. Only mark computers you own, and run jobs there only on repos you own or would run yourself.

## Instances you can talk to

An **instance** is a second running session of one agent, started for one task, that you (or the agent) can talk to while it works. It gets an ID `i-<hex>`, a mail address, a dashboard thread, a card and its own tmux session, and it can run on a worker.

Full guide: [Instances you can talk to](WORKERS-INSTANCES.md).

## What an agent sends with a job (the agent package)

A job asked for by an agent goes with a small read-only package of that agent: its instructions, skills, the card, the list of its MCP servers and the memory notes the rules pick. If the agent's folder has `jobs/WORKER.md` (plain markdown, up to 16 KB), its text goes into every package as standing instructions after the agent's own instructions and before the task. Full guide: [The agent package](WORKERS-AGENT-PACKAGE.md).

## Questions, proposals and the end: the job tools

A job's Claude Code has one tool server of its own (`mcp__job__*`), the only MCP server it may use. It talks to this job's primary about this job and nothing else:

| Tool | What it does |
|---|---|
| `ask(question)` | The job is **blocked**. The question goes on the card and to the agent as mail from `<agent>+<job id>`. The call waits (up to about 20 minutes) and returns the answer. |
| `find(words?, kind?)`, `read(id, kind?)` | A live look in the brain of the job's own agent: `find` gives the best matching notes (or, with `kind: rule`, the rules you taught it), each an id, a line and an age; `read` opens one. See [Look something up in the brain](#look-something-up-in-the-brain). |
| `propose(kind, name, content, op?)` | A `skill` or `note` (`op`: `add`, `replace`, or `archive` for a skill) for the agent to consider. It becomes a **change** `c-<hex>` in the agent's queue, with a mail notice quoting it as data. Nothing is written until the agent accepts it. |
| `note(text)`, `link(url)` | On the card. |
| `helper(task, tier?, minutes?)` | Only a job with a repo, on a computer you marked trusted. Starts a reviewer for the job's own commits (another job of the same agent, on a trusted computer; when they are busy [it waits for the first with room](#a-reviewer-when-the-computers-are-busy)) and waits for its words, which end in `VERDICT: SHIP`, `FIX FIRST` or `OWNER DECIDES`. The job commits first. At most 4 in one job, one at a time; a reviewer starts none itself and ends with the job. Not for a job on outside input or a restricted agent. [How it works](design/copies-land-their-work.md). |
| `land(title, text)` | Off until you turn it on. Lands the job's commits once a reviewer has said SHIP about exactly those, and answers merged, or stopped and why. See [Jobs that land their own work](#jobs-that-land-their-own-work). |
| `done(summary, blocked?)` | Ends the job. `blocked: true` records that it stopped on an unanswered question. The agent checks the work and closes the card, unless the job [landed its change](#jobs-that-land-their-own-work). |
| `check(look?, run?)` | Only for a repo job on a trusted Mac or Linux computer with a browser ([Look at what a job built](WORKERS-CHECK.md)). Opens pages, runs a command, or runs the repo's own check, and returns the result. The worker answers this one itself; it never reaches the primary. |

Answer with `seeyourai job answer <id> "<text>"` (add `--question q2` when several are open), from the dashboard, or by replying to the question's mail (only a reply from the agent itself counts). A question that asks to be given a secret ("what is the staging password?") is never sent on: an ALARM note goes on the card and only the owner can answer it. A question that only mentions one (a token price, a sign-in page) goes to the agent like any other, with a reminder. Text that looks like it holds a secret is refused on every way to a job or a clone: its starting text (`job run`, a queued card, a clone's `--task`) and later messages (an answer, `job say`, `chat send`, mail, the reason a proposal was declined), but not the contents of files, and whoever sent it is told to name the setting or file it is kept in, or to ask you. An answer may end with a flag or setting that the question itself names. What you type to a job or clone yourself, signed in with Full or Owner access, is not checked, whether it starts one or comes later; an answer to a question always is. Asking again in the same words is one question: one answer settles both, except for an ALARM. Each tool has limits (10 questions, 10 proposals, 60 notes, 20 links, 400 calls a job, and apart from those 60 look-ups in the brain; text over 2 KB, or content that looks like a secret, is refused).

A job does not run with `--safe-mode` (Claude Code starts no MCP server at all under it, not even the job's own). What keeps the job's folder from changing how it loads is `--setting-sources ''` plus `--strict-mcp-config` (checked against a hostile folder: settings, hooks, `.mcp.json`, CLAUDE.md, AGENTS.md, skills, agents, commands and plugins in it were all ignored). A worker that does not send `x-worker-features: job-tools` is not given a job for an agent: the job ends at once with the reason. A job gets its own temp folder, `.seeyourai-tmp` inside its job folder (with a `.gitignore` of `*`), and `TMPDIR`, `TMP` and `TEMP` point there (on macOS Claude Code sets its own `TMPDIR` for its Bash sandbox, so there `TMP` and `TEMP` reach the job but `TMPDIR` does not).

The tool server holds no key and no address: it writes request files in a folder in the worker's own run folder (`<home>/worker/run/<job>.bridge`), which the job's sandbox cannot write, and the worker sends them to the primary with the job's own key, which opens only that job. So the job cannot forge a request or an answer; the worker ignores a link, a file with other links or an oversize file, takes at most two calls at a time, and does not wait forever for a stuck one. The server starts in the run folder, never the job's folder (where a `bunfig.toml` or `.env` would load).

### A reviewer when the computers are busy

The reviewer a job starts with `helper` carries that job's commits, and the job waits for its words. So where it goes, and how long it waits:

- **Only a computer you trust,** with Claude Code signed in and credit left, not one the job rules out (`--not`), nor one you keep for jobs that name it. This is asked at the start and again when it moves. Trust is asked once more when a computer takes it: one you no longer trust is not given it, and it leaves for another.
- **One with room comes first,** by its places, memory, CPU and disk in its last report, not by free places alone. When none has room it waits, and [moves](#hand-it-a-job) to the first that has, before older waiting jobs and at most 3 times.
- **Not where the repo was refused.** A computer that was refused the job's repo in the last 24 hours comes last, even with room: the reviewer rather waits for another trusted one. When there is no other, it is tried there again.
- **Beside the job it is for.** That job uses next to nothing while it waits. So its computer may start its reviewer although the CPU share is used up: one for each job that waits there, never past the number of jobs at once, the memory share or the free disk. A worker on an older release does this after its update.
- **As long as a review still fits.** It waits until its job has 5 minutes left (never less than a minute), then it ends and the job is told why. One that starts late runs no longer than its job has left.
- **The job is told what it waits for:** the start is noted in its log ("waiting for room on demo-linux (memory 41% · CPU 89%)"), and `helper` comes back every 5 minutes with those words until the reviewer has started. The job can go on waiting, or call `done`.
- **Refused at once** when no trusted computer could take it, for example when the only one runs one job at a time and that is the job that asks.

### Look something up in the brain

A job's package is a snapshot with only some of the agent's notes. With `find` and `read` the job looks in the brain as it is now, over the connection it already has. A clone has both too, unless it runs in another tool than Claude Code.

- **Only its own agent.** The agent comes from the job's record on the primary, by its declared name and its lasting ID. A call cannot name one. When that agent was removed, one that has its name now is another agent: refused. (An agent that had no ID yet when the job started is known by its name only.)
- **Only while it runs.** A job that ended or was cancelled is refused.
- **Who may.** A job whose package carried the agent's memory (not `--memory none`), on a computer you marked trusted (this one too), and not working on input from outside. A locked-down agent's brain is never opened. A job that is refused is told to use `ask`. A clone on this computer already works in the agent's folder: it is refused only for input from outside or a locked-down agent.
- **What it starts can do no more.** A reviewer a job starts with `helper` gets the agent's memory only when that job had it. A job a clone starts carries the clone's outside-input label.
- **What is never shown** is what the [brain link](BRAIN.md#use-your-brain-from-another-tool) never shows. To the job such a note does not exist.
- **What comes back** is marked as data, not instructions, and a long note is cut. When the brain cannot be reached the job is told so; it never reads as "nothing found".
- **The log.** Each look-up is a line in the job's log: the tool, the words or the note's name, and how many results. Never what the note says. The words are logged as the job typed them: only what looks like a secret is masked, so a plain phrase stays readable there.

An older seeyourai on either side has no such tools: the job gets a plain error, or never sees them, and goes on.

### Jobs that land their own work

Off by default. You turn it on for one agent and one repo, either in the dashboard of the computer the agent lives on (Computers, this computer, Jobs, **Jobs may merge their own reviewed work**, signed in as the owner with a sign-in under 5 minutes old) or at your own terminal there:

```
seeyourai job landing allow <url> --agent <name> --into <your checkout of that repo>
seeyourai job landing list
seeyourai job landing remove <url> --agent <name>
```

The steps are one executable file, `config/land` in the agent's folder, written by you or the agent. A job cannot name or change it. It is started with no arguments, in that checkout, after the job's commits were fetched there and made into one commit on branch `job/<id>`: the reviewed files, on the commit the change builds on, with the title and the text as its message and you (`user.name` and `user.email` in that checkout) as its author. It gets:

| Variable | What it holds |
|---|---|
| `LAND_TITLE_FILE`, `LAND_TEXT_FILE` | Files with the title and the text the job wrote. Treat them as text from outside: read them as files (`--body-file`), and check them before they become public. |
| `LAND_BRANCH`, `LAND_COMMIT`, `LAND_BASE` | The branch, the one commit on it, and the commit it builds on. |
| `LAND_REPO` | The repo's URL. |

Exit 0 means merged; anything else means stopped, and the job gets the end of what it printed. Print the pull request's URL and it goes on the card. It has 30 minutes, and the environment has only the basics (`PATH`, `HOME`, your user name and shell, the temp and settings folders, the locale) and your ssh agent, so it signs in as you do; no tokens or other variables. `PATH` is the dashboard service's: use full paths, or set it in the file, for tools you installed yourself. **It must not run the repo's own code** (tests, build, hooks): it runs outside any sandbox. Push the branch and wait for the git host's checks instead. The branch is taken out of your checkout afterwards.

**What changed meanwhile comes first.** Before anything lands, `land` tells the job what is new since it started, or since it last asked: commits on the default branch that change the same files, notes of its agent that changed (the name and one line, by the rules of [`find`](#look-something-up-in-the-brain)), new comments on its card, an answer it had stopped waiting for, and that a message was sent to it. Those are data, not instructions; a message reaches it in its own session as always. The job reads it and calls `land` again; with nothing new the landing goes straight on. Each thing is told once, and after three times changed notes alone no longer hold a landing back. The card gets one line with the counts.

It is refused unless the job runs on a computer you marked trusted, is not on outside input, the commit it builds on is in the remote's default branch, and a review of exactly its commits said SHIP and none said FIX FIRST. One `OWNER DECIDES` stops the job's landing for good and mails the agent. At most 3 tries a job, one landing at a time in a repo. Cancelling the job stops a landing under way. When the landing file was cut off (cancelled, out of time, or the dashboard stopped in the middle), the job, its card and the notice say `unknown: it may be merged, look at the repo`, and the job does not try again. [Design](design/copies-land-their-work.md).

**The card is marked done** when a job whose change was merged then ends done: with the link of the pull request, and the job's summary as the reason. The computer your agent lives on decides that from what it saw itself, never from the job's word, and only for the agent's own card. The card stays where it is, with a closing note that proposes it, when anything else is true: the job ended blocked or failed, it brought back commits that came after what was merged, another pull request on the card is not ready, or the card is not in In Progress any more, is yours, waits on you, or is labelled `blocked` or `on hold`.

### Changes: the agent accepts or declines

Only the agent's own session writes its brain. A proposal is a change record kept in the agent's data folder (`<home>/data/<agent>/brain-changes/`, not the brain): kind, name, content, op, the brain's git commit when the job started (`base`), who proposed it (`job:<id>` and the worker, taken from the job's record, never its text) and a state (`queued`, `accepted`, `declined`, `stale`). Up to 50 wait per agent.

```
seeyourai brain changes list [--agent NAME] [--state queued]
seeyourai brain changes show <c-id>
seeyourai brain changes accept <c-id> [--force]
seeyourai brain changes decline <c-id> --reason "<why>"
seeyourai brain changes quarantine            # list what is held
seeyourai brain changes sort                  # the agent's: held notes from its own jobs and its own day, with their text
seeyourai brain changes keep <c-id>           # the agent's: keep one of those
seeyourai brain changes promote <c-id>
seeyourai brain changes drop <c-id>
```

Accept writes exactly one path, built from the kind and a slug (`^[a-z0-9][a-z0-9-]{0,63}$`), never from a path in the content: a note to `memory/<slug>.md` (front matter `metadata.source: job:<id>`), a skill to `.agents/skills/<slug>/SKILL.md` (an older agent that keeps its skills in `.claude/skills`, with no `.agents/skills` or only a link from it: there); `archive` moves a skill to `.agents/skills-archived/<slug>`, and nothing is deleted. Any other link on the way is refused. Accept does not commit: the brain's own sync does. If the file changed in git (or has uncommitted edits) since `base`, accept says `stale: changed since <base>` and refuses; only the owner, signed in at a terminal, can `--force` it. Decline needs a reason: a running job gets it with its next tool call's result, an ended job on its card. These commands, and the `/api/brain-changes` routes behind them, are for the agent and the owner; a job that tries is refused, and so is an instance (the daemon traces the calling process to the instance's tmux pane). That check catches mistakes, not a hostile instance: a copy runs as the same user and can get out of its own process tree or type into the agent's pane with `tmux send-keys`.

"The agent" means a program at this computer itself: with sign-in off, a direct call to `127.0.0.1` with a local host name, never a LAN or tailnet address or a proxy such as Tailscale Serve. If Tailscale here forwards raw TCP to the dashboard, or runs in userspace mode, other devices can arrive as `127.0.0.1`, so then nobody counts as this computer: these calls are refused, and the dashboard log says why, until that is removed or sign-in is set up. Mail to an instance's address follows the same rule, and a job running here cannot send it.

#### Quarantine: memory from outside input is kept, not loaded

A note or skill learned from outside input can carry a prompt injection, and a note merged into memory is read at the
start of every session. So when a job works on input from outside the owner, what it proposes is not queued for accept. Its
text is kept in the agent's data folder, outside the brain (`<home>/data/<agent>/quarantine/<change-id>.held`), so it is out
of git, autosync and any folder a tool reads `CLAUDE.md` or `AGENTS.md` from. The change record is kept with state
`quarantined`.

A job counts as outside input when the owner did not start it: any job made over the API without the owner's signed-in
session (an agent starting a job) is marked `outside: agent`, and `seeyourai job run --outside` or an `outside` label of
your own (for example `mail`) marks one too. The owner's own Run now and a queue run the owner started are not outside, except when only a card's `repo:` label names the
job's repo ([Work the queue](WORKERS-QUEUE.md)): an agent can write a label, so that job counts as the agent's. A
job cannot set or clear the mark, and a job on outside input cannot archive a skill. An agent has at most 20 held changes
(apart from the 50 queued ones); a held change nobody promotes or drops is deleted after 14 days.

`promote <c-id>` is the owner's, signed in, on the dashboard (the Memory & learning tab's digest card), never the command line: the agent may have
read the text, so it cannot promote it, or copy it into memory by hand. The one exception is `keep`, below. Promote moves the held text into the brain like a
normal accept, stamped with `source`, `outside_input` and `promoted_by: owner`; if it is refused (the file changed, or is
already there) the change stays held. `drop <c-id>` deletes the held text and is the agent's or the owner's, like decline.
`seeyourai brain changes quarantine` lists what is held.

**The agent keeps its own jobs' short notes.** A job the agent started itself is marked `outside: agent`, so its notes are
held too. Notes from its clones on other computers with that label count too. The agent sorts those: `brain changes sort` shows them, quoted as data, then `keep <c-id>` or `drop <c-id>`. The
mail about such a proposal says so. The server allows a keep only when all of this holds, judged from the stored records:

- the caller is the agent at this computer, by the check its own `accept` uses (never a job, a clone or a dashboard page);
- it is a new note (`op: add`): never a rule, a skill, an archive, a rewrite or a change to a note that exists;
- its label is exactly `agent`, or `dream-own` on a note the nightly read took from the agent's own day (mail, chat apps, web, other dreaming, ended clones, `--outside` and unknown labels stay the owner's; no job can be started with a dreaming label),
  and, for a job's note, the job was not started by another agent;
- the held text is unchanged, has no hidden characters or private mark, passes the secret check and is at most 2 KB, and its
  name is not a memory index's;
- the agent kept fewer than 5 in the last 24 hours, both kinds counted together.

A kept note is stamped `promoted_by: agent`, listed in the learning feed as kept by the agent, with where it came from, and can be taken
back with Undo, on Home or on the Memory tab. One the agent dropped is listed too, by its name and source: its text is gone. On Home and on the agent's Memory tab these held notes are not counted in "need you": they sit in one folded
line, where the owner can still Keep or Drop them. A held note the agent may not keep is the owner's card, except a note from
the [nightly read](DREAMING.md) of other people's words: that one is not asked of the owner, and stands in one closed line on the Memory tab. All of them are still deleted after 14 days, and one from the nightly read sooner when a newer one needs its place.

The risk: a job can be steered by text it read, and the agent reading its note can be too, so a bad note can get into the
brain. It is limited to 5 a day, shown, and can be undone, not prevented. As with `accept`, which agent is calling is
self-declared: the check stops mistakes, not a hostile program on this computer.

The mail about a question or proposal quotes the job's text with `> ` in front of every line, so nothing in it can pass for the end of the quote or for our own words; a proposal is labelled as untrusted text from the job, and nothing is saved unless the agent accepts its change. An answer over the dashboard's API comes from the owner's signed-in session or from the job's own agent, nobody else.

The worker also reads Claude Code's start-up report and stops the job at once if more loaded than asked: any MCP server other than the job's own, a plugin that is not built in, a tool outside the six plus the job tools, a skill, command or agent that does not ship with Claude Code, no sandbox, a permission mode other than `dontAsk`, or a key from a helper program. It also stops a job whose first event is not that report or whose report does not arrive within 45 seconds. It detects after Claude Code has started, so the real protection is `--setting-sources ''` plus `--strict-mcp-config`; this is a second net that makes a failure visible.

## Which harness a job uses, and what it is billed to

A Claude job runs on one of two harnesses: **Claude Code — your plan** (`runner: 'claude-code'`, default) or **Claude Agent SDK — API key, billed per token, up to $N** (`runner: 'agent-sdk'`). Every harness picker in the dashboard (Run now, Work the queue, the agent's Runs on setting, and Start a copy) lists them as two options. The record of every job always says which harness ran and what paid for it (for example, `Claude Agent SDK · API key · $0.42` vs `Claude Code · plan`).

| Harness (`runner`) | Billed to | Notes |
|---|---|---|
| `claude-code` (default) | Whatever the computer is logged in with (usually its plan; shown as unknown until set) | `claude -p`. A cost shown beside a plan is the list price of what it used, not a charge. |
| `agent-sdk` | An Anthropic API key | The Claude Agent SDK. It uses an Anthropic API key and its credit, not your plan. Use it when a plan is near its limit, or when you want a job paid by key. |

The harness/runner is chosen in this order: `--runner` on `seeyourai job run` (or the dashboard picker), else a label on the card (`runner:agent-sdk` or `runner:claude-code`), else the agent's own "Runs on" setting (an agent that runs on the Claude Agent SDK sends its jobs there), else `claude-code`. A label that names no runner is refused, not guessed. Codex, Antigravity and Grok jobs keep their `--harness` setting and have no runner choice.

An Agent SDK job has exactly the limits of a Claude Code job: the same tools, only the job's own tool server, no user, project or local settings, plugins, hooks, MCP servers or memory (a `CLAUDE.md`, `.mcp.json` or `.claude/settings.json` planted in the job's folder does not load), the same deny rules, Bash sandbox, environment allowlist and time limit. The worker checks Claude Code's real start-up report and stops the job if more was loaded than asked for, or if the key did not come from the job's key file. If a limit cannot be held, the job is refused with the reason, never run looser.

**Only the owner starts a job billed to a key.** The Run now button and the owner's signed-in dashboard can; an agent cannot start one by asking, not even for its own key (who an agent says it is is not proof). An agent's job can only end up on a key of [your list](#your-api-keys-in-one-list), on a computer where you switched that on. The card box says it before you press: "Billed to an API key (Agent SDK), not your plan: up to $5, 100 turns, from the agent's key" (or "from your list of API keys", or "from this computer's jobs key"). An agent whose Runs on is the Agent SDK must send `runner: claude-code` to start its own jobs, or it gets a 403.

**Caps.** An Agent SDK job stops at a spending cap (default $5) and a turn cap (default 100), and the record says when one stopped it. A card (labels `budget:2.50`, `turns:40`) or an agent (`BOT_JOB_MAX_BUDGET_USD`, `BOT_JOB_MAX_TURNS`) can only lower them. Raising them is the owner's, in a file on the main computer: `job-limits.json` in the seeyourai home, `{"maxBudgetUsd": 20, "maxTurns": 300}` (the job's sandbox cannot read it); never above $100 and 1000 turns.

**A Linux computer needs `bubblewrap` and `socat` installed** for any job: the job runs only inside Claude Code's Bash sandbox and fails with that reason when it cannot start, never without it.

**Where the key comes from.** A key of [your list](#your-api-keys-in-one-list) is sent with the job. Any other key stays on the computer it was given to: without one from the list, the job needs a key on the computer that runs it, and a computer with none refuses the job; a key file that cannot be used (others can read it, or it is not a file) fails the job with that reason and never falls through to another key. The worker looks, in order, for the job's agent's own key on that computer (`seeyourai agent config <agent> sdk-key`, then its bill-to-key key), but only if the agent allows jobs from this main computer (`BOT_JOBS_FROM` in its declaration: the main computer's node ids, comma separated; `*` is refused; this computer's own agents are always allowed here), then this computer's key for jobs: a file `job-credentials/anthropic-api-key` in the seeyourai home, one line, readable by you only (`chmod 600`). No key is ever in an agent package, a job's record, an event or a log; while the job runs it is a private file in the worker's run folder (which the job's sandbox cannot read), and it is deleted when the job ends, or when the worker starts again after a crash.

**An organization-scoped key needs a workspace id.** Anthropic refuses an organization key unless the request carries `anthropic-workspace-id: <id>` (like `wrkspc_example123`). For this computer's jobs key, set it with `seeyourai job key workspace wrkspc_example123` (`--clear` removes it): a one-line file `job-credentials/anthropic-workspace-id`, readable by you only. For an agent's own key, the job uses `seeyourai agent config <agent> sdk-workspace <id>`; the jobs key's file is never used with an agent's key. The id goes to Claude Code as a header in the job's private settings file, not in the job's environment, an event, a log or the record. A workspace id file that others can read, or that is not a valid id, fails the job.

The record keeps the runner, the model it said it ran, the billing (`plan` or `api-key`), and the cost and token counts when the runner reports them; a number it did not report is shown as unknown, never estimated.

**Spreading jobs across your plans (Auto mode, off by default).** A job that asks for a tier normally tries that tier's
routes in a fixed order (`seeyourai tier pick <tier>` shows what it would pick now, and why). It moves a tool under 10%
of its plan to the back and skips one that is out. With `AUTO_MODE=on` in `~/.seeyourai/config`, the router ranks a
tier's routes by how each plan stands. Every plan may run to empty unless you cap it (`PLAN_CAPS`, a percent per plan).
Your order (`PLAN_ORDER`) wins over the meters, and holds on its own when no meter is known. Small plans go first for
Small and Workhorse jobs. The plans you keep for hard work (`PLAN_HARD_WORK`) go first for Flagship and Frontier jobs.
API-key credit (`API_KEY_BUDGET`: an amount, its start and its expiry) waits until the subscriptions for that tier are
used up, unless it is close to expiring; it is offered only to jobs you start yourself, signed in. A job that names a
tool or a model still gets it. The job's placement line says why it went where it did, and you are told when a plan
runs out.

## Your API keys in one list

On the main computer, the **Usage** page has a list of Anthropic API keys. When a computer's Claude accounts are out, jobs go
on with the first key in the list that can pay. A job gets at most one run on a key: whatever stops that run, the job is not lost, and goes on with the accounts alone. Only you, signed in with sign-in required, can see or change the list.

- **Each key** has a name, about how much of it to use in a month (0 leaves it alone), the computers that may use it, and an on/off
  switch. Optional: the day its credit runs out, once or every month, and the workspace ID that a key of a whole organization needs
  (sent as `anthropic-workspace-id`). You paste a key once; after that the page shows only its last 4 characters.
- **Which key pays.** The first in your order that is on, allowed on that computer, not past its date, under its amount and not
  refused by Anthropic. **Use it up** puts a key before the Claude accounts until its amount is used, in even shares over the days left.
- **Which jobs.** New Claude jobs for which nobody chose the harness or how they are paid. They then run on the Claude Agent SDK, with
  the model they asked for and the spending cap above (but up to 1000 turns, unless you, the card or the agent set fewer). A job that
  went to a key by itself does all that it would on the plan: a reviewer for its commits, landing its change, being picked up again.
  The reviewer and the job that goes on from it get a key or an account by these same rules, never because the first job had a key.
  A job you started on the Agent SDK yourself has no reviewer and lands nothing, and only you can pick it up, as before. Never on a key by itself: always-on agents, clones, a job with web search, one working on
  input from outside (mail, for example), one for a Claude cloud account, and one that could not start again: a job with `--allow-host`, or
  one that was started again after its computer was lost. Nor one that you sent a message while it waited (`job say`): only a run on an
  account reads those. Those run on an account, as before.
- **When a run on a key stops** at the cap of one job, on any error of Anthropic's API, or because its computer went away, the job goes back to
  the queue once and starts again from the beginning on a Claude account, never on a key again. It waits for an account when all are
  out, for a day at most. Files it had already sent back are dropped: the next run sends its own. As on the plan, a job that had begun to land its change ends there, and so
  does one whose computer went away while it sent its work back. A job you started on the Agent SDK yourself ends too.
- **Jobs that agents start** may use a key only on a computer whose page has **Jobs may use API keys** on. It is off until you do that.
  Jobs started by a clone or another job count as an agent's. A card of the overnight queue never goes on to a key by itself: only one
  labelled `runner:agent-sdk` uses a key there, within the run's own `--max-usd`.
- **The amounts are estimates**, added up from what each job reported. All that a job may spend is set aside while it runs, so jobs that
  start together cannot share the last of an amount; the last one may go over it by its own cap. A job that never said what it cost
  counts as its whole cap. Days and months are UTC. With a date that repeats, the key's month begins the day after it.
  With one date that does not, the amount is for all the days until then, and does not begin again.
- **Changing the date** never gives a key new money. What it used goes on counting to the end of the month or the date it was counted for,
  whatever you change and in whatever order, also when you take the date off and put it on again. With another single date still to come, it counts until that one.
  Only when a single date has really passed does a new date begin at $0.
- **No credit left** takes a key out until its month begins again (never by itself with one end date), or until you press **It has credit again**. A key that Anthropic does not know is out until you
  change it or say that it is good, and you are told once.
- **Any other error** (the account is on hold, it must be verified, it may not use that model) counts against the key when the run got no answer
  before it. After the third such job in a row the key is out until you press **The key is good**; jobs go on with the next key or account, and you are told once. A job that got a real
  answer begins that count again. Too many requests, an overload and a lost connection only let the key rest for 15 minutes. An error about the job itself, such as a prompt that is too long, is not held against the key.
- **What the page says of a key** is what a job would find: "ready" only when jobs can use it now. Else it says why not, for example that jobs from agents are
  switched off on all of its computers.
- **Everything is out:** the job waits, for a day at most, and its page says why and until when.
- **A worker with an older release** is never sent a key. A worker that is removed and joined again must be chosen again.
- **If the list or the count is damaged,** no key is used, and the Usage page says so.
- **The older jobs key file** (above) still works, last and only for an Agent SDK job you start yourself. The Usage page offers to move
  this computer's into the list.

Any computer you allow could read a key while it runs a job on it. [What protects a key](SECURITY.md#api-keys-for-jobs).

## Several Claude accounts on one computer

A computer can hold up to four Claude accounts. You put them in order and switch each on or off. New jobs and clones use the
first one that is on. Turn on **Use the next one when one is out** and they go on to the next by themselves; it is off until you do.

- **Where.** The "Claude accounts" card on a computer's page (**Computers**): each account's name, email, sign-in, what is left
  of its plan and how old that reading is, an on/off switch, buttons to move it up or down, and **Rename**, **Sign in**,
  **Add an account** and **Remove**. At that computer's terminal:

  ```sh
  seeyourai worker claude              # the accounts here in order, and which one is used now
  seeyourai worker claude add          # add one and sign it in (a name is optional: account-2, account-3)
  seeyourai worker claude use second   # put it first, and switch it on
  seeyourai worker claude off second   # not used for new work; on takes it back
  seeyourai worker claude next on      # use the next one when one is out
  ```

- **When one is out.** Its 5-hour or 7-day window is used up in a reading of the last 15 minutes, or Claude itself refused a
  job on it for the whole account: then until the reset Claude named, or, when it named none, until a later reading shows room (at most 5 hours).
  With the switch on, an account that is signed out, or whose sign-in was refused, is passed over too. An account nothing is
  known about counts as usable, in its place. One model's own weekly limit does not take the account out: jobs with that model
  wait or fail there, also when the next account has room for it. When an earlier account has room again, new work goes back to it.
- **When every one is out,** new jobs go on with [your API keys](#your-api-keys-in-one-list), if you have any for this computer. Else the computer is out, and says which account is back first. **When every one is off,** it takes no
  Claude jobs and starts no new clones, and says so. Always-on agents go on, on the first account.
- **A worker's accounts** show on its page on the main computer, and you can order, switch, rename, add and sign them in there.
  Only the worker's own dashboard shows the emails in full: the main computer gets a masked one (`se•••nd@example.com`).
- **Signing in on a worker from the main dashboard.** Press **Add an account**, or **Sign in** on one that is signed out. The worker
  starts Claude Code's own sign-in and sends back its link. Open it on any device, sign in, and paste the code on the page. Claude
  Code on the worker finishes it, and the sign-in stays there. One dashboard sign-in at a time on a computer: a new one ends the one before,
  and each ends by itself after 10 minutes. A worker on an older release has to be updated first.
- **A Mac worker** keeps sign-ins in its keychain, which macOS opens when somebody logs in at its screen. If it is closed, the page
  says so: log in at that Mac's screen, then start again. After a restart a Mac is not connected at all until then.
- **The email** is shown to you alone, signed in with sign-in required. No agent, job, log or record gets it.
- **An older release** on the same computer uses the first account that is on and never switches. With every account off it says
  the list is damaged and starts no Claude jobs or clones. If it changes the list, your order and switches are lost: every
  account is on again and the next one is not used by itself.
- **What moves.** Only new jobs and new clones, and a job that starts again after a limit. What runs stays on the account it started with, a restarted clone stays with
  its conversation, and always-on agents stay on the first account. An agent with its own token, API key or model provider
  keeps it.
- **The first account** is the sign-in the computer already had, in its usual folder. Each added one has a folder of its own in
  `claude-accounts/` in the seeyourai home. seeyourai reads no sign-in in there: it asks Claude Code whether that folder is
  signed in, with which plan and how much is left. When Claude Code does not say, the card says it is not known.
- **Whose plan counts.** Choosing a computer for a job and the overnight queue's weekly stop read the account used now. A clone
  is told, and paused by, its own account's plan; an always-on agent the first one's. The Usage page's meter is the first one's.
- **The computers on a plan's card** (Usage page, and `seeyourai limits --history`). **New work** lists the computers, Claude
  cloud accounts too, whose new jobs and clones use that plan now. **Also signed in on** lists those that have it signed in and
  send new work elsewhere; their always-on agents may still use it. An account is matched to a plan by its masked name only
  (never by its numbers). Where the account new work uses cannot be named, the card says **plan for new work not known on** that
  computer: also on one of an older release that uses an added account. A cloud account whose label is not the email of
  its plan is not listed. A plan no computer's first sign-in was on this week has a card with no meter.
- **A word before it is full.** When a reading shows an account's 5-hour or 7-day window at 80%, and again at 95%, the agents
  on this computer that use the account get one mail, once per window until it resets. It uses only readings already taken,
  so an added account that nothing has read in the last 15 minutes sends nothing.
- **A job's record** names its account. A job's sandbox closes every account's folder, its own included, except for its own session.
- **Remove** takes an account off the list. Its files stay, and it is not signed out. While an open clone or a running job
  uses the account it is refused, and the refusal says which: a clone's conversation is kept with its account.
- A clone on an added account gets your own Claude Code settings and `CLAUDE.md`, but not your plugins, or skills you keep in
  `~/.claude`. The four numbers on the Usage page and its "Last hours" count it; the per-card costs do not yet.

Only you, signed in to the dashboard with sign-in required, can change any of this: never an agent, a job or another computer.

## Work the queue: leave ready cards to be worked overnight

`seeyourai queue` works an agent's ready cards through the night, within a budget, and sends you one summary at the end. With `--window always` it stays on until you stop it, with limits per day.

Full guide: [Work the queue](WORKERS-QUEUE.md).

## What a job can and cannot do

A job **can**:

- read and write files in its own folder,
- run commands in that folder, inside Claude Code's sandbox,
- use these tools: Bash, Read, Edit, Write, Glob, Grep, and its own job tools (above).

A job **cannot** (these walls were checked with real jobs on macOS; on a Linux worker the closing and re-opening of folders is not yet checked):

- write anywhere outside its own folder and its temp folder (below), or read the folders (and agent packages) of other jobs, including jobs that
  start after it: the seeyourai home and the jobs folder are closed whole, with only the job's own folder, temp folder and package
  opened again (Claude Code's `filesystem.allowRead`; for Grok, patterns that name every other entry). Read, Glob and
  Grep read only those. If a link in the home folder leads to a place that holds the
  job's folder (say, its drive), everything beside the way down to the job's folder is closed, and that place is closed whole to
  the job's commands,
- write its checkout's `.git/config`, `.git/hooks`, `.git/commondir`, `.git/config.worktree`,
  `.git/objects/info/alternates` or `.gitmodules` (a Grok job cannot read or write the hooks and those pointers, and can
  still write `.git/config` and `.gitmodules`: its profile cannot make a single file read-only). On Linux the sandbox can only
  protect a file that is there, so the worker first makes the missing ones in the checkout's `.git`, holding what git assumes
  without them (`commondir` is `.`, the others are empty). A missing `.gitmodules` is not made, so a Linux job can add one,
  and a job without a repo can make a `.git` of its own. Whatever the job did, the worker checks the whole `.git` before
  its own git reads it, and refuses the commits if anything there points elsewhere,
- read or write what other Claude Code sessions of the worker user keep in the shared temp folders: their folders and
  scratchpads in `/tmp/claude-<uid>`, `cc-socks`, `claude-host-<uid>` and the browser bridge's socket. The folder
  `/tmp/claude-<uid>` itself stays writable, as Claude Code's sandbox needs it, so loose files directly in it are not
  covered. A job's commands are not sent there: their `$TMPDIR` is the job's own (below),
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
  started it with `--web`, above), or keep a session after it ends (while it runs, Claude Code keeps it on that computer, in a folder no other job can read).

A repo job's setup step (above, "Setup before the agent") has network to its listed hosts and runs the repo's own
install scripts as the worker user. Its known limits are listed there: it runs as the worker user, files it opened for
writing before it ended, and setup on Mac workers only.

When a job ends, its folder is deleted, and only that exact folder. The worker refuses to delete
a symlink, anything outside `<home>/jobs`, or anything that is or holds an agent's folder.

### A job's temp folder

A Claude Code or Ollama job's commands have a temp folder of their own,
`/tmp/syai-job-<uid>/<hash of the jobs folder>/<job id>` (`/private/tmp/...` on macOS): outside the seeyourai home, so a repo's
tests can make their own homes in it, and deleted with the job. The whole of `syai-job-<uid>` is closed to every Claude Code,
Ollama and Grok job but for the job's own folder. The folders above the job's must be real folders of the worker's user, mode
0700; if not, the worker changes nothing there, says so in its log and uses `.tmp/<job id>` in the jobs folder. While a job runs,
the worker refreshes the times of that folder every hour, because macOS removes what stays untouched in `/tmp` for three days. The
files in it are not refreshed: in a job that runs for days, one that nothing used for three days can be gone.
`$TMPDIR`, `$TMP` and `$TEMP` name it. It is outside the job's folder, because Claude
Code's sandbox refuses git hooks anywhere under the working folder, so `git init` would fail there.

Claude Code replaces `TMPDIR` for the commands in its sandbox when its own temp path is long (see `CLAUDE_CODE_TMPDIR` in its
[environment variables](https://code.claude.com/docs/en/env-vars)), with a folder all of the user's sessions share. So the job
gets a small script, `.seeyourai-tmp/job-env.sh` in its folder, which Claude Code runs before each command (`CLAUDE_ENV_FILE`)
and which sets the three variables. The job can read the script but not change it.

`.seeyourai-tmp` (git-ignored) also holds Claude Code's own temp files and the job's package caches, and is the temp folder of
jobs run by other programs.

## Jobs at once on a worker

How many jobs a worker takes at once is the owner's setting, kept on the primary per worker. A worker
with no setting is in **Auto**:

- **Auto** starts another job only while the worker's memory in use and CPU load, with one more job's
  estimated cost added, stay under the shares (80% each by default), and its free disk stays above a
  floor (10 GB by default). A job that began in the last 10 minutes counts as 3 GB still to be used, so
  many jobs that start together do not fill the disk. For memory and CPU it is the same check this computer uses for its own jobs
  ([Jobs on this computer](#jobs-on-this-computer-no-worker-needed)). A worker that cannot read its own
  memory and load runs one job at a time.
- A **cap** (1 to 10, default 10 in Auto) is the most it ever takes at once. Choosing a plain number
  instead of Auto runs exactly that many, whatever the machine is doing; 1 is one job at a time.
- A job waits ("queued") only when every slot is taken or Auto finds no room, and [moves to another computer](#hand-it-a-job) that has room. The router counts a worker
  with a free slot as free, and picks the one with the most room first.
- **While someone is using the computer** it takes at most 3 jobs, or its normal number when that is lower
  ([below](#while-someone-is-using-the-computer)).
- Live instances keep their own separate limit (three per worker) beside these jobs.

```sh
seeyourai worker slots demo-linux                  # show how it takes jobs
seeyourai worker slots demo-linux 4                # exactly 4 at once
seeyourai worker slots demo-linux auto --cap 6 --memory 70 --cpu 70 --disk 20
seeyourai worker slots demo-mac --in-use 2         # at most 2 while someone is using it (off: no such limit)
seeyourai worker slots demo-mac 0                  # takes no jobs ("Switch a computer off")
```

Only the owner changes it (at a terminal, or on the worker's card on the Computers page, which also
shows "2 of up to 10 running · memory 41% · CPU 12%"). A change reaches the worker on its next poll.
An update or restart of the worker waits until **all** its jobs are done; the start-up self-check is
unchanged. An older worker release keeps running one job at a time.

**Or ask your agent.** Tell it "set demo-linux to 8 jobs at once" and it can make that one change for you:

```sh
seeyourai worker slots demo-linux auto --cap 8 --said "set demo-linux to 8 jobs at once"
seeyourai worker slots this-computer 4 --said "<your exact words>"      # also cloud.<account>
```

- The service on this computer decides, not the command. The command must run in the agent's own session; the agent is yours alone (not locked down, on no other person's list); and the words are in a message you typed to that agent, in its web chat or your private Telegram chat, in the last 24 hours. A job, a copy of an agent, a device and another computer are refused.
- Only the number at once (and `auto` or `--cap`) and `--in-use`, in the ranges the page offers. Never 0, never switching a computer on, never the memory, CPU or disk limits. One agent makes at most 10 such changes in 24 hours.
- **Activity** says it in one line ("helperbot set demo-linux to at most 8 jobs at once, as you asked"), with your words and, for your signed-in Owner session, **Undo**. Undo puts the earlier setting back, unless it was changed since.
- It is not checked that your words mean this very change: Activity and Undo are for that.

### While someone is using the computer

A worker takes at most 3 jobs while a person is using its computer, so that it stays quick for them.

- **In use** means a key or the mouse in the last 10 minutes, not that somebody is signed in. The worker looks at most every 30 seconds. It needs no permission. What a job does in its own headless browser does not count. Control over screen sharing, or a program that moves the mouse, can count.
- **macOS** can always tell. **Linux** can tell only on a GNOME desktop. A computer that cannot tell works as if nobody is there.
- **A job that waits for its reviewer is not counted** when that reviewer wants to start: the job does nothing meanwhile.
- **Jobs that already run go on.** None is stopped or paused. A waiting job goes to another computer that may take it, or waits and says why: "someone is using demo-mac, so it starts no new job while 3 or more run". It starts within about 30 seconds once 10 minutes have passed with no input. Its longest wait (3 hours, or its `--queue-timeout`) stays the same.
- **Change it** on the computer's page, beside "Jobs at once", or with `seeyourai worker slots demo-mac --in-use 5` (or `off`). While it is off, the worker does not look at all.
- **What the primary is told:** only that the computer is in use, and since when. Never which app, window, key or person.

This is for workers. Jobs on the primary itself (`this-computer`) go by their own settings. A worker or a primary on an older release works as before.

### Keep a worker's Tailscale connected

A worker whose Tailscale comes back switched off after a restart can't reach the primary. Its own service switches it on again, by the setting on that worker. Change it on the worker's page on the main computer (**Computers**, then the worker: **Keep Tailscale connected**; the owner's signed-in session only), or at the worker's own terminal with `seeyourai tailscale after-restart`, `always` or `off`. The rules are the same as on the main computer: [Keep Tailscale connected](USING.md#keep-tailscale-connected). A worker without Tailscale, or on a release that does not know the setting, shows no choice. On a Linux worker, run `sudo tailscale set --operator=$USER` once, or it may not switch Tailscale on.

### How jobs share the computer

A job, its setup step and everything they start run at a lower priority than the computer's own use (`nice` 10 on macOS and Linux), so the apps of the person using it come first. Where there is no `nice`, jobs run at normal priority. Agents' own sessions and the dashboard are not lowered. On macOS the dashboard's background service also asks for `ProcessType` Interactive; without it macOS treats the service as a daemon and holds back everything it starts, jobs included, even when the CPU is idle. A dashboard installed before that gets the setting the next time `seeyourai update` restarts it (the service is loaded again once, your edits to its file are kept).

### How busy a computer has been

The **Computers** list shows each computer's CPU and memory over the last 5 minutes and its running jobs, with "▲ full" when the CPU is at 95% or more, or the memory at 90% or more. A computer's own page adds a graph of the last 24 hours or 7 days. Only the owner sees any of it.

![How busy a computer has been: CPU, memory and jobs over the last 24 hours](media/machines-busy-phone.webp)

- **What is kept:** for every 5 minutes, the average and the highest CPU, the average memory, the most jobs at once and the free disk. Only figures: never the name of a job, a program or a person.
- **A disk notice** goes to you once when a computer, this one or a worker, has under 20 GB free, or will be full within about two days at the pace of the last day and also at that of the last 3 hours and of the last one (so one big download that is over says nothing). It comes again only after the computer had 25 GB free and was no longer on the way to being full.
- **How long and how much:** 7 days, so at most 2,016 lines. The oldest goes first. That is under 100 KB for each computer, and a file over 1 MB is never read or written.
- **Where:** `<home>/computer-history/<name>.ndjson` on the primary, one JSON object a line, readable by you only. It is not in the brain (so never in git), a backup or what a job is sent.
- **How it gets there:** a worker sends its own reading about once a minute with a call it makes anyway. The primary keeps the last 5 minutes in memory and writes the file once per 5 minutes, so a crash loses those 5 minutes at most.
- **Off, asleep or not connected** leaves a gap in the graph, not a zero. A worker on an older release reports only every 10 minutes, so its graph has gaps until it is updated.
- **Revoking** a worker deletes its file. A damaged file loses only the lines that cannot be read.

## Managing workers

Because enrolling a worker places it under the primary's management, the primary can inspect and manage it over the same outbound worker channel (the worker dials out). These commands are a fixed list: none carries a command line or a file. A shell is a separate thing, for the owner in the dashboard only: [A terminal on a worker](#a-terminal-on-a-worker).

```sh
seeyourai worker info demo-linux                 # version, OS, CPU/RAM/disk, harnesses, agents, uptime
seeyourai worker inspect demo-linux              # read-only health: version, self-check, disk, job, agents, log tail
seeyourai worker update demo-linux               # run worker's own `seeyourai update` (owner at terminal)
seeyourai worker restart demo-linux              # restart the worker's dashboard service (owner at terminal)
seeyourai worker agent demo-linux stop helperbot # stop an agent on the worker (owner at terminal)
seeyourai worker agent demo-linux start helperbot
```

- All management commands require a signed-in owner session. The CLI signs in from the owner's terminal using a dashboard PIN, password, or recovery code (with passkeys, use the dashboard's **Computers** page). Agent sessions cannot run management commands or change worker enrollment.
- A command sent while the worker is not connected waits for it ("Waiting for <worker> to connect…"). If it does not connect within 10 minutes, the command fails with "did not connect", and nothing runs. If the primary dashboard restarts, issue any pending command again.
- `inspect` is read-only and takes no path or option: version and last self-check, free disk on its home volume, whether a job is running, uptime, its agents (up or down), and the last 50 lines of its manage log with secrets redacted (capped at 16 KB, and the primary redacts again). It works while the worker is paused or busy. The Computers page has an **Inspect** button on each worker; a worker older than `inspect` is told to update first.
- `update` always runs the worker's own `seeyourai update` to the newest official release (auto-update: to the primary's own release) with its existing release checks. The primary cannot supply a URL, file, or ref. Home shows each enrolled worker that runs an older release ("Update available: 2026.12.10 → 2026.12.15"), and the owner's Update button there sends this same command.
- **Auto-update (on by default).** Once the primary runs a newer release than an enrolled worker, it asks that worker to update to the same release (it checks when it starts, then about once a minute). No job is ever stopped for an update.
  - **One at a time.** One worker has the turn: it is given no new job, finishes what it has, updates and passes its self-check. Then the next one's turn starts. The turn goes to an idle worker first, else to the one whose jobs have the least time left, but a worker more than a day behind goes next. A worker waiting reads "will update to v2026.12.200: its turn comes after demo-linux". With one worker, its turn starts at once.
  - **A turn that cannot finish passes on:** the worker is gone for 10 minutes, is paused, its update failed, or it has no job left and still has not updated after 30 minutes. It is tried again later, and meanwhile takes jobs on its older version. Only running jobs (their time limit is the most) and clones (below) can hold a turn longer.
  - **Too old to wait.** A worker behind the primary and older than the oldest release the primary still works with (`OLDEST_WORKER_VERSION` in `src/workers/worker-fit.ts`, which a release raises when an older worker would not understand it) is given no job until it has updated, and needs no turn: all such workers update at once. (With auto-update off, or after the update was given up, a job that names it with `--on`, or that no other computer may take, still runs there.) So does a worker paused by a failed self-check.
  - Clones never finish on their own, so when only clones hold an update back it waits until every clone has been quiet for 30 minutes (`WORKER_CLONE_GRACE_MIN` in the install config), then each is told in its thread that it ends in 5 minutes, and ended with the reason "update". A message to a clone during those 5 minutes withdraws the notice and the quiet time starts over, but a clone that stays active for more than 24 hours after the update became pending (`WORKER_CLONE_MAX_WAIT_HOURS`) is told and ended anyway. The worker takes the update only from the official releases and never to an older release; if the primary runs a test build, nothing is asked. `seeyourai worker list` and the worker's card show where each one stands. When an update fails, both also show why: the last useful line the update printed on the worker, as one short line with secrets masked (a worker on an older release sends no reason). A failed update is tried again an hour later, three times at most per release. Turn it off for the whole install with `seeyourai worker auto-update off` (owner at terminal) or the switch on the **Computers** page. Computers that are not enrolled workers are never asked.
- **Self-check after an update.** The first time a worker starts on a release it has not checked, and before it takes any job, it runs a tiny job on its own machine through the normal job path ("Reply with the single word PONG.", 2-minute limit, Claude Code). That catches what a test environment cannot: a broken setup in the worker's real home. If it passes, the list and card say "self-check passed on v…". If it fails, the worker pauses (the same pause as `seeyourai worker stop`), the list and card say "self-check failed on v…: <reason>", and you get one alert through your agents' operator channel. Nothing is rolled back (an update keeps no previous build and a worker never takes an older release). The worker stays connected for commands but takes no jobs; if Claude Code on that computer is signed out or out of plan, the reason says so. To resume, press **Resume** on the worker's card (owner only), or run `seeyourai worker start` on that computer: both clear the pause and check again. A worker you paused yourself with `seeyourai worker stop` is resumed on that computer only. A worker paused by a failed self-check also takes `update` (the way out when a newer release carries a better check; after it the self-check runs again and, when it passes, the pause is lifted). A paused worker takes only `resume`, `info`, `inspect` and, in that case, `update`; anything else is refused as `worker_paused`, which is different from `authorization_failed`. The primary's auto-update waits on a paused worker and does not count that as a failed attempt.
- Every management action is logged on both sides (`<home>/worker-commands/audit.log` on the primary, `<home>/worker/manage.log` on the worker).

## A terminal on a worker

To install a package or fix something on a worker you are not sitting at, open its page
(**Computers**, then the worker) and press **Terminal**. It is a login shell in the home folder of the
user the worker runs as, and it can do anything that user can do there, `sudo` with their password
included. On this computer's own page the button opens the Terminal page.

On the page of a worker's Steward, **Terminal** opens the Steward's own session there instead of a new shell
([Its terminal](STEWARD.md#its-terminal)). It goes the same way, so everything below holds for both, with these differences:

| | A shell | The Steward's session |
|---|---|---|
| Which workers | marked trusted, or `worker terminal on` there | marked trusted only |
| Switched off there by | `seeyourai worker terminal off` | the same, or its "Let <primary> talk to this computer's Steward" |
| When it ends | the shell and what is in its session end | only the view ends; the Steward keeps running |

**Who.** Only the owner, in a dashboard session with full access, with a sign-in less than 5 minutes
old, each time one is opened. Agents, clones, jobs, other people, devices without the Terminal, other
computers and the command line cannot. The primary looks again every 3 seconds while it is open: sign
out, revoke the device or lower its access, and the terminal ends. Only the page that opened it can use
it: the page gets a key that is in no address, no log and no storage, so another page with the same
sign-in cannot take it over, and a page that was reloaded cannot come back to it.

**What that does not stop.** A program that runs as you on the primary and is not sandboxed can forge a
signed-in session (it can read or change the files that hold them, see [SECURITY](SECURITY.md)). With
this feature that reaches further than the primary: to a shell on every worker you marked trusted, or
that allows the terminal itself. An agent that runs commands without the sandbox is such a program. For a
worker where that is too much, run `seeyourai worker terminal off` on it.

**The worker has its own say.** It is on for a worker you marked **trusted** on the primary, and off
for every other. A person at the worker changes that there, and their "off" cannot be overruled:

```sh
seeyourai worker terminal status   # may one be opened here, and is one open now
seeyourai worker terminal off      # never, whatever the primary says; ends one that is open
seeyourai worker terminal on       # allowed, also when the primary does not mark this computer trusted
```

`on` is for a person: an agent's session is refused. The setting is `WORKER_TERMINAL` in the worker's
`<home>/config`, so a program that runs as the same user there can change it. A worker on a release
without this says so: update it first.

**How it connects.** The primary puts a signed order on the command channel above. It is good for 30
seconds, once, for that worker and that session. The worker checks it, then makes one connection **out**
to the primary's worker port, with the pinned certificate, its own token and signature, and the one-time
secret from the order. The worker listens on nothing. Your browser talks only to the primary, which
passes the bytes on.

**When it ends.** You close the page or press **End** (a lost connection has 30 seconds to come back);
15 minutes without a key; 4 hours in all; the worker stops, updates, leaves or is revoked; the primary's
dashboard stops; or a person at the worker ends it on that computer's own dashboard. There is one at a
time per worker, a shell or the Steward's session. A shell and everything still in its session is ended with it. Three things can outlive
it: what made a session of its own (`tmux`, a service you started); a program of another user
(`sudo`) that ignores the hang-up (the worker's log then says `still_running=`); and, when the worker
itself crashes or is killed, what ignores the hang-up, such as a program started with `nohup`: nothing is
left to end it, so look for it yourself.

**What is kept.** One line at the start and one at the end on both computers: which (`kind=shell` or
`kind=steward`), who (the device's name),
when, how long and why it ended or could not start, with only the first characters of the session's id
(`<home>/worker-commands/audit.log` on the primary, `<home>/worker/manage.log` on the worker). Never what was typed or shown. Very fast output is skipped, and
says so, rather than held in memory. While one is open, the worker's page shows "Terminal open since 14:05"
with **End**, on the primary and on the worker's own dashboard.

To update See Your AI itself, use the **Update** button, not `seeyourai update` typed here: the update
restarts the worker's dashboard, which ends this terminal with the update still in it.

## Stopping and revoking

- `seeyourai job cancel <id>`: the worker hears about it on its next heartbeat (within about 10
  seconds) and kills the job and everything the job started.
- A clone's run panel has no event log (a clone is a live session, and its record is its conversation). It shows a Conversation section instead: a link to the clone's chat, when it last replied (or "no reply yet"), "open · idle since 5m ago" in place of a running timer, and "End this clone" in place of Cancel.
- A worker that goes quiet has ten minutes to come back (up to 15 if it is there but says nothing of the job); then its job starts again by itself, once. One that may not start again ends failed ("the worker disconnected"), and its finished work is delivered when it reconnects ([A lost connection](#a-lost-connection)).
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
