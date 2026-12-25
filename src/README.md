# Source

seeyourai is written in TypeScript and runs on [Bun](https://bun.sh). There is no build
step: `bun src/cli.ts` runs it from source.

## What runs

Four kinds of process do all the work. The CLI starts in `cli.ts`, the others in a file in `commands/`:

| Process | Started by | What it does | Start reading at |
| --- | --- | --- | --- |
| The CLI | you, as `seeyourai …` | Every command: make, start, stop and inspect agents, mail, setup | [`cli.ts`](cli.ts) (the table of commands and the help), then [`cli/`](cli) |
| An agent's watchdog | its OS service (launchd or systemd), in the agent's own tmux session | Keeps Claude Code running, and relaunches it when it exits | [`session/launch.ts`](session/launch.ts), [`session/watchdog.ts`](session/watchdog.ts) |
| The tick | cron, once a minute | For every agent: due schedules, git sync, idle `/clear`, health checks | [`commands/tick.ts`](commands/tick.ts) |
| The dashboard | its OS service | One HTTP server: the web pages, the JSON API, `/mcp` and the app talk API | [`commands/daemon.ts`](commands/daemon.ts); its service control is [`service/daemon-service.ts`](service/daemon-service.ts) |

How a message reaches a running agent is in [`../channels`](../channels).

## Folders

- [`cli/`](cli): the CLI's commands, one file per group (`bot-manage.ts`, `talk.ts`,
  `schedules.ts`, …). Each command's name, aliases, help lines and code are together in one
  definition ([`command.ts`](cli/command.ts)). [`context.ts`](cli/context.ts) has what they
  share; [`prompt.ts`](cli/prompt.ts) is the one way to ask the person at the terminal.
- [`commands/`](commands): what a command or a route does, with its I/O. One file per
  command or area. Most files start with the command they implement, such as
  `` `seeyourai bot new` ``.
- The dashboard's routes are in `commands/` too. [`web-routes.ts`](commands/web-routes.ts) is the
  router: sign-in, device approval, then each area's `*-routes.ts` file in turn
  (`insight`, `mail`, `terminal`, `voice`, `chat`, `bot-admin`, `setup`, `update`, `speech`,
  `static`). Every route function has the same shape, `(req, url, ctx, opts)`, and answers
  null for a path that is not its own. What they share (no-store, errors, the full-access
  check, the agent in a path) is in [`route-kit.ts`](commands/route-kit.ts). The agents a home
  has are read through one roster, [`agents/roster.ts`](agents/roster.ts).
- [`lib/`](lib): shared pieces. About half are pure (rules, parsers, file formats); the other
  half read and write files, run processes or talk HTTP, usually taking that as a parameter
  (see Conventions). A feature is often split in two: the pure half in `lib/` and the I/O half
  in `commands/`, with the same name (`journal/notes.ts` and `journal/worker.ts`).
  Grouped by subject, one folder each:
  - `access/`: who may do what (tokens, sign-in, gates, throttles, TLS, WebAuthn).
  - `bot/`: pieces about agents that are no module yet (the app guard, the owner profile, managed rules, the Home feed, `/why`).
  - `channels/`: Telegram, web chat and mail plumbing, channel health, remote hosts.
  - `claude/`: reading Claude Code (transcripts, telemetry, pricing, plan limits, auth health).
  - `core/`: small base pieces (args, paths, log, atomic writes, harness home and root, release version).
  - `system/`: the machine (processes, tmux, services, locks, memory, git).
  - `talk/`: the talk journal, its log and topics.
  - `voice/`: speech in and out (whisper setup, Kokoro, speech text, voice allowlists).
- [`agents/`](agents) (what an agent is: its declaration, context, roster, names, groups, lead),
  [`agent-settings/`](agent-settings) (changing one: permissions, billing, what it runs on, install defaults) and
  [`new-agent/`](new-agent) (making one): modules, each used through its `index.ts` and the doors its header names.
- [`keep-tailscale/`](keep-tailscale): keeps this computer reachable: reconnects Tailscale when it comes back switched off. A module, used
  through its `index.ts`.
- [`ui/`](ui): the dashboard, in React. [`main.tsx`](ui/main.tsx) is the browser entry;
  the dashboard bundles it with `Bun.build` the first time a page is asked for, and
  [`App.tsx`](ui/App.tsx) picks the page.
  - [`views/`](ui/views): one file per page, and nothing else.
  - [`components/AppLayout.tsx`](ui/components/AppLayout.tsx) is the one layout every page is drawn inside: the sidebar on a
    desktop, on a phone the header with its Menu ([`NavMenu.tsx`](ui/components/NavMenu.tsx)), the way back, and the footer. A page
    draws no navigation of its own; where things are is [`nav.ts`](lib/core/nav.ts).
  - [`components/`](ui/components): the pieces pages are made of. [`basics.tsx`](ui/components/basics.tsx)
    (a stat, a section, loading and error states) and [`bot-badges.tsx`](ui/components/bot-badges.tsx)
    (an agent's dot, name, channels and links) are used everywhere; the rest belong to one or two
    pages (`BotAdmin`, `HarnessPanel`, `talk-parts`, …).
  - [`api.ts`](ui/api.ts) is the one way the page asks the server anything;
    [`bot-identity.ts`](ui/bot-identity.ts) is an agent's colour, emoji and host;
    [`hooks.ts`](ui/hooks.ts) has polling and navigation. The other loose files render
    nothing: hooks (`useChatThread.ts`, `usePageSDK.ts`), browser plumbing (`talk-dom.ts`,
    `dictation.ts`), and rules with no React or DOM (`botcmd.ts`, `format.ts`, `chat-*.ts`),
    which the tests import directly.
  - The Talk page runs on the [talk SDK](../packages/talk-sdk/src): push-to-talk, live talk
    and chat for a web page. [`ui/talk-dom.ts`](ui/talk-dom.ts) and
    [`ui/usePageSDK.ts`](ui/usePageSDK.ts) plug it into the dashboard.
- [`templates/services/`](templates/services): the launchd and systemd files an agent and the
  dashboard are installed with.

## Conventions

- Nearly every file starts with a comment that says what it is for. Read that before the code.
- Code that touches the outside world (files, processes, the clock, HTTP) usually takes it as a
  parameter with the real one as the default, so tests can pass their own.
- Tests are in [`../tests`](../tests); see its README for how to run them.
