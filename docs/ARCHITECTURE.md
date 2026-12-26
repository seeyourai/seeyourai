# How the code fits together

This page is a map of the code under `src/`. The rules for modules, doors and layers are in
[The code in layers](LAYERS.md); this page does not repeat them. [src/README.md](../src/README.md) says which
processes run and where to start reading.

## The whole

seeyourai keeps coding agents (Claude Code by default) running on your own computer, each in its own tmux session
with a folder it remembers in, its brain. A clock fires their schedules every minute, and a dashboard, the
phone app and chat apps reach them through small channel servers. Jobs can go to your other computers, which run
them and send back the result.

```mermaid
flowchart LR
  owner(["Owner: phone app, browser, chat apps"])
  subgraph here["This computer"]
    dash["Dashboard: ui and routes"]
    safety["Safety: access"]
    reach["Reaching the owner: chat, channels, mail"]
    keep["Keeping agents on: session, screen, clock"]
    ai["AI programs: Claude Code or another"]
    brain["Brain and its care"]
    sched["Schedules and board"]
    link["Link: the agent package"]
  end
  helpers["Helpers on other computers: workers"]
  owner -- "1. a message" --> dash
  dash -- "2. checked" --> safety
  safety -- "3. written to a thread file" --> reach
  reach -- "4. a channel server pushes it" --> ai
  ai -- "5. the reply tool" --> reach
  reach -- "6. socket and push" --> owner
  keep -- "starts and restarts" --> ai
  sched -- "due prompts" --> ai
  ai <-- "reads and writes" --> brain
  ai -- "a job" --> link
  link --> helpers
  helpers -- "result, commits, files" --> dash
```

## The sections

Each section is a group of folders in `src/`. "Needs" lists the other sections its code imports and runs; every
section also needs "Commands and shared basics" (`lib/core`). Sizes are in [the table below](#sizes).

### Brain and its care

The agent's folder: memory, notes, skills, instructions, and its git sync. Around it: dreaming, taught rules,
note reminders, the skill library, and a backup of the install.

- Modules: `brain`, `brain-care`, `reminders`, `skills`, `backup`.
- Needs: `brain` needs nothing past `lib/core` (`tests/layers.test.ts`). The other four use most other sections
  (agents, harness, chat, mail, board, workers, access, journal and more), many of them in routes and commands.
- Swap or leave off: git sync with `GIT_SYNC=off` ([agents/config.ts](../src/agents/config.ts),
  [brain/sync.ts](../src/brain/sync.ts)). Dreaming with `BOT_DREAMING` ([schedules/dreaming.ts](../src/schedules/dreaming.ts)).
  Reminders are off unless `NOTE_PICKER` is `log` or `show`; the small model is `api`, `claude` or `ollama`
  ([reminders/decide/decide.ts](../src/reminders/decide/decide.ts)). Library skills per agent with `BOT_SKILLS`
  ([skills/library.ts](../src/skills/library.ts)). Backup only runs when asked (`seeyourai backup`), and it
  leaves out brains that have their own git remote. The brain itself cannot be left off.

### Link

How a job is given an agent: one `.tar.gz` with its instructions, skills, chosen memory and a redacted MCP list.

- Modules: `link` (a layer, not a module: no `index.ts`).
- Needs: Brain only.
- Swap or leave off: only `workers`, `instances`, brain-care's package check and one dashboard door use it: it matters only for jobs and instances.

### AI programs

The program an agent runs, what is installed and signed in, and how much of each plan is left.

- Modules: `harness`, `ai-setup`, `plan`, `lib/claude`.
- Needs: Keeping agents on, Reaching the owner, Helpers, Schedules, Brain, Safety, and two channel files.
- Swap or leave off: `BOT_HARNESS` picks one of six programs in [harness/programs.ts](../src/harness/programs.ts):
  Claude Code (unset), Claude Agent SDK, Codex, Grok Build, Antigravity, Pi. `BOT_PROVIDER=ollama` runs Claude Code on a
  local model. `lib/claude` reads Claude Code's own files and is not swappable.

### Keeping agents on

What an agent is, its settings, making one, its tmux session and watchdog, typing into its screen, the
services, the minute tick, updates, and the Steward.

- Modules: `agents`, `agent-settings`, `new-agent`, `session`, `screen`, `service`, `clock`, `update`, `host`, `lib/bot`.
- Needs: AI programs, Reaching the owner, Brain, Safety, Schedules, and one import of Helpers.
- Swap or leave off: this is the core and cannot be left off. Sleep is off unless `SLEEP_AFTER_MINUTES` is set
  ([commands/tick.ts](../src/commands/tick.ts)). Auto update is off unless `SEEYOURAI_AUTO_UPDATE`
  ([agents/config.ts](../src/agents/config.ts)). The Steward has an on/off switch (`setHostSwitch`,
  [host/make.ts](../src/host/make.ts)). launchd or systemd is chosen by the platform
  ([service/service-manager.ts](../src/service/service-manager.ts)).

### Reaching the owner

Web chat threads, the channel servers an agent starts with, mail between agents, other chat apps, speech, the call
journal, push notices, alerts, history, the canvas and pictures.

- Modules: `chat`, `channels`, `mail`, `telegram`, `buzz`, `voice`, `journal`, `notifications`, `owner`, `history`,
  `canvas`, `pictures`, `lib/gateway`, `lib/channels`.
- Needs: Keeping agents on, Safety, AI programs, Brain, Helpers, the channel servers and the talk SDK.
- Swap or leave off: channels are flags of the launch command ([channels/command.ts](../src/channels/command.ts)).
  When channels are off, messages are typed into the session (`BOT_CHANNEL_DELIVERY=inject`,
  [channels/delivery.ts](../src/channels/delivery.ts)). Telegram needs `TELEGRAM_BOT_TOKEN`; `buzz` is switched with `seeyourai buzz on|off`.
  Alerts go where `NOTIFY_CMD` says ([owner/channel.ts](../src/owner/channel.ts)). Push per agent is on, urgent or
  off ([notifications/settings.ts](../src/notifications/settings.ts)). `TALK_JOURNAL` and `HISTORY_TO_REPO` are off
  by default. Speech works only after `seeyourai speech setup`. The `chat` and `mail` code cannot be left out: many sections import it.

### Schedules and board

`schedules/*.md` prompts and their runs, when a cron line is due, and each agent's task board.

- Modules: `schedules`, `calendar`, `board`.
- Needs: Keeping agents on, AI programs, Reaching the owner, Brain, Helpers, Safety, the mail and web channels.
- Swap or leave off: an agent with no `schedules/` folder has no runs. `SCHEDULE_DELIVERY` picks typed or channel
  delivery ([schedules/channel.ts](../src/schedules/channel.ts)). `calendar` is pure and has no I/O.

### Helpers on other computers

Jobs and the workers that run them, instances (a second copy of an agent), the owner's other computers, and the
portal.

- Modules: `workers`, `api-keys`, `instances`, `computers`, `portal`.
- Needs: AI programs, Keeping agents on, Safety, Reaching the owner, Link, Schedules, Brain.
- Swap or leave off: a worker loop starts only when `<home>/worker/primary.json` exists
  ([workers/worker-service.ts](../src/workers/worker-service.ts)). Jobs on this computer are off until turned on
  ([workers/local-jobs-service.ts](../src/workers/local-jobs-service.ts)). The portal is off until paired. A job runs
  `claude-code` or `agent-sdk` ([workers/job-runner.ts](../src/workers/job-runner.ts)).

### Safety

Who is calling and what they may do, permission questions and their answers, and a report of what each agent can
reach.

- Modules: `access`, `permissions`, `exposure`.
- Needs: Keeping agents on, Reaching the owner, AI programs, Helpers, Brain.
- Swap or leave off: sign-in is on, watch or off (`signInMode`, [access/auth-store.ts](../src/access/auth-store.ts)); the agent's
  permission mode is `PERMISSIONS` ([agent-settings/permission-default.ts](../src/agent-settings/permission-default.ts)).
  `access` itself cannot be left off: every route asks it. `exposure` is only a report.

### Dashboard

The React pages the daemon serves, on a computer and on a phone.

- Modules: `ui`, `reports` (the page of agents' write-ups).
- Needs: the `view.ts` doors of most sections, and the talk SDK.
- Swap or leave off: agents, the tick and the CLI run without the daemon. Web chat, push, the phone app and jobs need it.

### Shared browser and computer info

The browser an agent and its owner share on the canvas, and how full this computer's disk is.

- Modules: `browser`, `insights`.
- Needs: Keeping agents on, Safety, Helpers, Reaching the owner.
- Swap or leave off: both are used only by the daemon's wiring and one dashboard door each. Either could go.

### Commands and shared basics

The CLI, the daemon's routes, small helpers, this computer and tmux, migrations, and service file templates.

- Modules: `cli.ts`, `binary.ts`, `commands`, `cli`, `lib/core`, `lib/system`, `migrations`, `templates`.
- Needs: every section (it puts them together).
- Swap or leave off: no. The CLI loads a command's code only when it runs (`tests/cli-load.test.ts`).

### Outside `src/`

- **The Android app** ([apps/android](../apps/android)): a thin shell that opens your dashboard full screen.
- **The channel servers** ([channels](../channels)): small MCP servers an agent's program starts (`web`, `mail`,
  `scheduler`, `telegram`, `buzz`). They import no packages.
- **The talk SDK** ([packages/talk-sdk](../packages/talk-sdk)): hold to talk, live talk and typing for any web page.
  The dashboard's Talk page uses it.
- **Tests** ([tests](../tests)): about 800 files, run with `bun test` from the repository root.

## Follow one thing

### A message from the phone, and the answer

1. The phone app shows the dashboard. Sending posts to `/api/chat/<agent>/threads/<thread>/send`
   ([chat/routes.ts](../src/chat/routes.ts)), after the router ([commands/web-routes.ts](../src/commands/web-routes.ts))
   and `access` checked who is calling.
2. The route appends an `in` line to the thread file ([chat/routes.ts](../src/chat/routes.ts),
   `appendMessage` in [chat/store.ts](../src/chat/store.ts)).
3. The web channel server, started with the agent, watches that folder ([channels/web/server.ts](../channels/web/server.ts)).
4. It pushes the line to the agent as a channel message ([channels/web/server.ts](../channels/web/server.ts),
   `pushToAgent` in [channels/agent-inbox.ts](../channels/agent-inbox.ts)). An agent that drops channel messages gets it typed into its pane.
5. The agent answers with the `reply` tool; the server appends an `out` line ([channels/web/server.ts](../channels/web/server.ts)).
6. The dashboard's chat socket sees the file grow and sends the new message ([chat/ws.ts](../src/chat/ws.ts)).
   Push to the phone reads the same feed ([notifications/push.ts](../src/notifications/push.ts)).

### A job to another computer, and back

1. An agent runs `seeyourai job run`, which posts to its own daemon's `/api/jobs`
   ([workers/job-cli.ts](../src/workers/job-cli.ts), [workers/job-routes-owner.ts](../src/workers/job-routes-owner.ts)).
2. `createJob` checks it and picks a computer ([workers/job-start.ts](../src/workers/job-start.ts),
   `pickPlacement` in [workers/placement.ts](../src/workers/placement.ts)).
3. It builds the agent package ([workers/job-start.ts](../src/workers/job-start.ts),
   [link/agent-package.ts](../src/link/agent-package.ts)) and stores a queued job.
4. The worker asks for work, `GET /api/worker/next` ([workers/worker-agent.ts](../src/workers/worker-agent.ts);
   served at [workers/job-routes-worker.ts](../src/workers/job-routes-worker.ts)).
5. It runs the job in a sandbox ([workers/worker-run-job.ts](../src/workers/worker-run-job.ts),
   [workers/job-sandbox.ts](../src/workers/job-sandbox.ts)) and sends events, then its commits and files, then the end
   ([workers/worker-primary.ts](../src/workers/worker-primary.ts)).
6. The job ends. The agent gets mail from the job's own address, and the owner a line in chat
   ([workers/job-notice-send.ts](../src/workers/job-notice-send.ts), [workers/job-mail.ts](../src/workers/job-mail.ts)).
   `seeyourai job fetch` brings the commits in as a branch ([workers/job-bundle.ts](../src/workers/job-bundle.ts)).

## The seams

Every interface with more than one implementation, or with a fake for tests.

| Interface | File | Implementations |
|---|---|---|
| `HarnessAdapter` | [harness/adapter.ts](../src/harness/adapter.ts) | Claude Code, Claude Agent SDK, Codex, Grok Build, Antigravity, Pi |
| `DecideWay` | [reminders/decide/decide.ts](../src/reminders/decide/decide.ts) | `apiWay`, `claudeWay`, `ollamaWay` |
| `ProviderLimitsSpec` | [plan/provider-limits.ts](../src/plan/provider-limits.ts) | Antigravity, Grok |
| `Chore` | [clock/chores.ts](../src/clock/chores.ts) | 15 agent chores ([commands/agent-chores.ts](../src/commands/agent-chores.ts)) |
| `MemoryStore` | [brain/memory-store.ts](../src/brain/memory-store.ts) | `FsMemoryStore`; one in memory in `tests/talk-log.test.ts` |
| `Mail` | [mail/index.ts](../src/mail/index.ts) | `mailAt`; `fakeMail` |
| `Talk` | [chat/index.ts](../src/chat/index.ts) | `chatOf`; `fakeChat` |
| `TaskBoard` | [board/index.ts](../src/board/index.ts) | `boardOf`; `fakeBoard` |
| `Owner` | [owner/index.ts](../src/owner/index.ts) | `ownerOf`, `ownerHere`; `fakeOwner` |
| `VoiceService` | [voice/voice.ts](../src/voice/voice.ts) | `createVoiceService`; `fakeVoice` |
| `StartupPane` | [screen/startup-prompts.ts](../src/screen/startup-prompts.ts) | a tmux pane; `FakeTerminal` in tests |
| `QueryLike` | [harness/claude-sdk/runner.ts](../src/harness/claude-sdk/runner.ts) | the Agent SDK's `query`; `FakeQuery` in tests |

Two more choices are made by the platform, not by an interface: launchd or systemd
([service/service-manager.ts](../src/service/service-manager.ts)), and `sandbox-exec` or `bwrap`
([workers/job-sandbox.ts](../src/workers/job-sandbox.ts)).

## Sizes

Lines of code in `src/`, without blank lines and without tests, rounded to hundreds. Made by
`bun scripts/code-size.ts` ([scripts/code-size.ts](../scripts/code-size.ts)). `tests/architecture.test.ts` checks
that every folder in `src/` is in exactly one section, so a new module cannot be left out.

| Section | Folders in `src/` | Lines |
|---|---|---:|
| Brain and its care | `brain`, `brain-care`, `reminders`, `skills`, `backup` | 10,900 |
| Link | `link` | 1,300 |
| AI programs | `harness`, `ai-setup`, `plan`, `lib/claude` | 13,200 |
| Keeping agents on | `agents`, `agent-settings`, `new-agent`, `session`, `screen`, `service`, `clock`, `update`, `host`, `lib/bot` | 24,000 |
| Reaching the owner | `chat`, `channels`, `mail`, `telegram`, `buzz`, `voice`, `journal`, `notifications`, `owner`, `history`, `canvas`, `pictures`, `lib/gateway`, `lib/channels` | 22,500 |
| Schedules and board | `schedules`, `calendar`, `board` | 12,100 |
| Helpers on other computers | `workers`, `api-keys`, `instances`, `computers`, `portal` | 24,200 |
| Safety | `access`, `permissions`, `exposure` | 10,600 |
| Dashboard | `ui`, `reports` | 50,100 |
| Shared browser and computer info | `browser`, `insights` | 4,600 |
| Commands and shared basics | `cli.ts`, `binary.ts`, `commands`, `cli`, `lib/core`, `lib/system`, `migrations`, `templates` | 18,300 |
| **All** | | **191,700** |
