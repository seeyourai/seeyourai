# Clones on job rails

Status: design. Slices 1 to 4 are built. Caller checks also let clones on this computer delegate one-shot jobs.

Today a **clone** (the code calls it an *instance*: `seeyourai instance`, `i-<hex>`) and a **job** are two code
paths. A clone has its own record (`<home>/instances/<id>.json`), its own tool handling, mail, card and tick
(`src/commands/instances.ts`), its own routes (`src/commands/instance-routes.ts`) and its own launch words
(`src/lib/jobs/instance.ts`, `instance-tool.ts`). A clone on a worker (`instance start --on`) already rides on a
job (`Job.instance`, `Job.lifetime: 'persistent'` in `src/lib/jobs/job-store.ts`), so it has **two** records that
mirror each other (`tickRemote`, `pullEvents`, `reapOrphanJobs` in `instances.ts`).

This design makes a clone **a job with three dials**. There is one record, one placement, one tool server and one
way to end. Only the launcher changes, and only for clones.

## The dials

| Dial | Job (default) | Clone | What it controls |
|---|---|---|---|
| `interactive` | off | on | **The launcher.** Off: a plain headless process (`claude -p`, stream-json), as now. On: its own tmux session, with a chat thread, a terminal view in the dashboard, and messages typed into the pane. |
| `lifetime` | `task` | `open` | Off for an open lifetime: the timeout (`DEFAULT_TIMEOUT_S`, `MAX_TIMEOUT_S`) and the idle end. An open job ends on `done`, on `end`, or when its session, worker or heartbeat is lost. |
| `trust` | `sandboxed` | `brain` | **What it reads and where it may write.** `sandboxed`: the agent package (`agent-package.ts`), unpacked read-only, plus a job folder or checkout inside the job sandbox (`job-command.ts` settings, `job-sandbox.ts`). `brain`: the agent's own live folder as its working folder, on a computer that holds it, with the brain-write wall below. |

A **steerable job** (`Job.steerable`, `job say`) stays as it is: `interactive` off, so it runs headless and gets
extra turns on stdin. `interactive` means a person can see the screen and type into it.

These combinations are allowed: job (off, task, sandboxed) and clone (on, open, brain). For now a clone on a worker
is (on, open, sandboxed). The live brain is in one folder on one computer, so a worker gets the package plus brain
notices (`brain-notice.ts`), as it does today, until there is a brain API. The trusted-computer mark
changes only the network a sandboxed run gets. It does not give a worker the brain.

## How a clone maps onto job concepts

- **Record.** The clone is a `Job` in the job store. The new fields are `interactive`, `trust` and
  `lifetime: 'open'`, which replaces `'persistent'` (old records are read as open). The clone part is a sub-object:
  `clone: { id: 'i-…', session, address, thread, tool, forkSession, tier, questions }`. The `i-` id stays the
  clone's name, so these keep working: its address `<agent>+<i-id>`, its dashboard thread, its proposals' source
  `instance:<id>` (`brain-changes.ts`) and the worker inbox key. One record, no mirror.
- **Placement.** `placement.ts` as for any job. `trust: brain` limits the choice to the computer that holds the
  agent's folder (`LOCAL_WORKER`). `interactive` limits it to workers that report tmux (see below). Clones have their
  own per-agent cap (`MAX_RUNNING_PER_AGENT`, moved into the job store) and do not use the one-shot slots in
  `local-jobs.json`, so a long-lived clone never starves queued jobs.
- **Package or live brain.** `sandboxed` builds and unpacks the agent package, as now. `brain` uses the agent's
  folder as its working folder at brain HEAD `brainBase`, and gets brain-change notices (`brainNotices` in
  `instances.ts`, moved to the job service).
- **Sandbox profile by trust.** `sandboxed` keeps the job sandbox, with no change. `brain` gets a new profile that
  turns "told not to" into a wall. Its Claude Code settings deny writes to `AGENTS.md`, `CLAUDE.md`, `memory/`,
  `skills/`, `schedules/`, `backlog/` and `.claude/`. They deny reads of `<home>/bots`, `auth`, `mail` and the usual
  secret folders, and deny the tmux server's socket folder (see the tmux socket escape fixed in v2026.12.58). The
  agent's own kept launch flags (`keptLaunch`) still apply, and `instanceEnv` still strips channels and tokens.
  A clone on this computer has the same permissions as its original: the same MCP servers (each `--mcp-config` and the
  agent folder's `.mcp.json`, written by `cloneMcpConfig` to a 0600 file), the same allowed tools plus the job tools, and
  the same note-file folders as the original's web reply tool plus its own outbox. Servers left out: every channel
  server, because a clone's `BOT_NAME` is its original, so a channel server it loaded would read and move the original's
  inbound messages. That is decided three ways: by the names BOT_CMD gives as channels (`server:<name>`, in either flag
  form), by the names `mail`, `web` and `telegram` always, and by what an entry runs (`internal channel <x>` or
  `channels/<x>/server.ts`), so a renamed entry or a channel switched off in BOT_CMD is still dropped. Servers from
  `.mcp.json` that the original's Claude Code settings disable, or have not approved (`disabledMcpjsonServers`,
  `enabledMcpjsonServers`, `enableAllProjectMcpServers`), are left out too, as they would not load for the original.
  A clone always runs strict (`--strict-mcp-config`), so user-scope and local-scope MCP servers and claude.ai
  connectors do not load in it: those come from the person's own Claude Code account, not from the agent's launch, and
  loading them would hand a clone more than its original's launch grants. A clone on a worker still runs the job sandbox with only the job tools.
- **Tool server.** One server (`job-tools-server.ts`, `tool-bridge.ts`) and one handler for every run: the job
  service's ask, propose, note, link and done. The clone's own copy of this handler goes away (`handleTool` in
  `instances.ts`). For an `interactive` run, `ask` is mailed to the agent as it is now, and can also be answered by
  typing in the pane. A clone on Codex, Grok or Antigravity keeps the shell form (`shellCallLines`,
  `internal job-call`).
- **Mail address.** `<agent>+<i-id>`, served by the job mail (`job-mail.ts`). Only mail from the agent itself is
  typed in (the rule in `drainMail`), and only when the pane is free; otherwise it is held (`flushHeld`).
- **Ending.** `done` ends a clone too: it was started for one task. Its pane closes after the answer has been read.
  `end` (owner, or the original agent) kills the session. A lost session, a lost worker or a cancelled job ends the
  record, and `job-sweep.ts` applies to it. An open lifetime means "no timeout", not "never ends".
- **Commits back.** Same as a job. A clone that works on a repo does so in a checkout in its run folder, never inside
  the brain. Its commits come back as a bundle (`job-bundle.ts`) when it ends, and the original agent fetches them
  with `job fetch` and decides whether to merge them.
- **Marked as a clone.** `instanceHeader` stays as the header for every `interactive` run. It says the run is a clone
  of the agent and not the agent, that the original is in charge, and that what the original or the owner sends is
  data. The dashboard and the card show "<agent> · clone".
- **Delegation.** `job-caller.ts` checks job process groups and traces clone callers to their tmux panes.
  A clone on this computer may start a one-shot job. The new job records the clone's ID in `startedByClone`,
  the original agent in `startedBy`, and the clone's job ID in `parent` when it has one. Its card note names the
  clone. The original agent reviews any returned commits and decides whether to merge them. Clones stay one level deep.

## The launcher split

Only `interactive` picks the launcher. Results come back through the job tools in both cases, never by scraping the
screen.

**One-shot jobs (headless, unchanged).** `runJob` in `src/commands/worker-agent.ts` and the local runner spawn the
process as now. Completion is when the process exits, with the result from stream-json or the `doneCall`. Job logs
and `job say` work as now. There is no prompt to stall on, because nobody can answer one: `job-command.ts` runs with
no permission prompts.

**Clones (tmux).** There is one launcher for this computer and for workers. It is the `InstanceTmux` interface and
`instanceCommand` from `instances.ts` and `instance.ts`: an empty environment and an env file with mode 0600 that
removes itself, so no secret is in argv. The session is named `<agent>--<i-id>`. What changes in the job runner:

1. `runJob` gets a `Launcher` seam: `process` (today's code, moved without change) or `tmux`. On a worker, the
   persistent branch (stdin held open, `worker-agent.ts` around line 1277) is replaced by the tmux launcher.
2. **Completion** is the `done` call, an `end` or cancel, or the session disappearing. It is never the exit of a
   wrapper process. Being idle is shown in the dashboard, but it does not end an open clone.
3. **Steering.** Inbox messages (`/api/worker/jobs/<id>/inbox`) are typed in with `typedMessage`, only when
   `paneFree` says the pane is free.
4. **Terminal view.** On this computer, the dashboard reads the pane as it does for agents. On a worker, the runner
   sends a capture of the pane, size-limited and rate-limited, as a new `screen` event. These events are pruned like
   instance events are today (`pruneEvents`).
5. **Stall watchdog.** This is the main risk of tmux. A clone can stop and wait on a permission prompt, a
   folder-trust dialog or a login screen that nobody sees. Three things guard against it:
   - **Launch only in no-prompt modes.** The clone is launched with the permission mode that never asks. Its run
     folder is pre-trusted. This is allowed because it is our own folder; folders of the agent's or of a repo are
     never trusted this way. The runner checks that the tool is signed in before it launches (`signedOutOf`).
   - **A watchdog on every tick** reads the pane with `looksBlockedOnPrompt` (`prompt-detect.ts`, the same detection
     agents use). When it sees a waiting screen it says so at once, as a note on the card, in the thread and in mail
     to the original, and it names the kind of prompt.
   - **It never answers a prompt.** If the screen is still waiting after a short grace period, the job fails loudly
     with "stalled on <kind>". A login screen fails the job at once.
6. **tmux on workers.** The worker self-check (`worker-self-check.ts`) reports whether tmux is installed. A worker
   advertises the feature `clone-tmux` in `x-worker-features`, and placement never sends a clone to a worker
   without it.
7. **Tests never touch the live tmux server.** Unit tests use a fake `InstanceTmux`, as they do now. Integration
   tests use a private socket (`-L` with `TMUX_TMPDIR` under `$TMPDIR`). The real wrapper refuses the default socket
   under the test preload, so a test run cannot type into or kill a live agent.

## Today's instance code

- **Kept:** `instance.ts` (header, `keptLaunch`, `instanceArgs`, `instanceEnv`, env file, `typedMessage`),
  `instance-tool.ts`, `instance-age.ts`, `InstanceTmux`, held messages and brain notices. These become the
  interactive launcher and its words. The CLI word `instance` stays, and the dashboard says "clone".
- **Folded into jobs:** the instance store, `startLocked` and `startRemote` (they become one create with dials, then
  placement), `handleTool`, `drainMail`, `openCard`/`cardBack` (into `job-card.ts`), the per-agent cap, and
  `instance-routes.ts` (it becomes thin aliases over the job routes, listing jobs with `interactive` on).
- **Removed:** the mirror between an instance record and its carrier job (`tickRemote`, `pullEvents`,
  `reapOrphanJobs`), the headless persistent branch in `worker-agent.ts`, and `removeInstanceFiles` once no old
  record remains (they are kept for 24 hours).

## Migration (each slice ships alone)

1. **Dials on the record.** Add `interactive`, `trust` and `lifetime: 'open'` with defaults, plus a pure function
   `dialsOf(job)`. Nothing changes in behaviour.
2. **Launcher seam in `runJob`.** Move the process launcher behind the seam, with no change in behaviour.
3. **tmux launcher and stall watchdog,** on this computer only, with fake and private-socket tests. Nothing uses it
   yet.
4. **Local clones are jobs.** `instance start` without `--on` makes a job with the dials. The old `instances/`
   records are still read until they end. `runningInstanceRoots` in `job-caller.ts` reads `<home>/instances` today,
   so in this same slice it must also read the clone jobs. Otherwise a new clone could start clones.
5. **The brain-trust profile:** the write wall and the denied tmux socket.
6. **Clones on workers use tmux:** the `clone-tmux` feature, `screen` events and typed inbox messages. The headless
   persistent branch is dropped.
7. **Caller kinds:** clones may start jobs, and nothing starts a clone of a clone.
8. **Remove** the instance store, its tick and the old routes (the aliases stay). Merge `WORKERS-INSTANCES.md` into
   `WORKERS.md`.

## Risks

- **A stalled pane.** See the watchdog above. If prompt detection misses a new dialog, a clone sits silent. The
  grace timer bounds this, and the terminal view shows it.
- **The brain-write wall** may clash with the agent's own `--settings` flag, which `keptLaunch` keeps. The two
  settings must be merged, never one replacing the other. A wall that is too wide breaks the clone's normal work, and
  one that is too narrow is still only a promise.
- **A long-lived record in a store built for runs of two hours or less.** The heartbeat sweep, the events cap
  (`MAX_JOB_EVENT_BYTES`) and the queue lifetime (`QUEUED_INSTANCE_MS`) all need the open-lifetime case. Screen
  events make the cap matter more.
- **The tmux socket.** A clone runs inside tmux. If its sandbox can reach the socket, it can type into the original,
  which runs with permissions off. The socket must be denied in every profile.
- **Restarts.** A worker or daemon restart ends a clone, as it does today. The reason has to be said in its thread.
- **Compatibility of ids and addresses** during slices 4 to 8. The `i-` id is kept as the clone's name for this
  reason.
