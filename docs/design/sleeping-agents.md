# Sleeping agents

An agent nobody is talking to still holds a whole session in memory: the agent tool and every
channel server it started. On a small computer, several idle agents add up. An agent that sleeps
when idle stops that session after a while with nothing happening, and starts it again when
something arrives for it.

Off by default. One setting per agent, `SLEEP_AFTER_MINUTES` in its `.env` (Settings → Sleep when
idle, or `seeyourai agent config <agent> set SLEEP_AFTER_MINUTES=30`). The check runs every minute,
so a change applies without a restart.

## What is refused

- **An agent on Claude Code's Telegram plugin** (`plugin:telegram@…` in its launch command).
  The plugin polls only inside the running session; a sleeping agent has no poller, so nothing
  would wake it and messages would wait unseen. (The built-in channel, `server:telegram`, may
  sleep: see [Telegram while asleep](#telegram-while-asleep).) Setting
  `SLEEP_AFTER_MINUTES` above 0 on such an agent is refused where the setting is written
  (`configSet`), so the CLI and the dashboard both say why; the Settings panel shows the reason
  and offers only Off. If Telegram is added to the launch command later, the agent stops
  sleeping (the minute check refuses it) and the panel says so.
- **An agent with Remote Control** (`--remote-control` in its launch command). The Claude app
  reaches it only through its running session, so it would be unreachable from there while asleep.
  Automatic (idle) sleep refuses it the same way, with the reason in the CLI and on the panel: the owner
  turned Remote Control on to reach the agent. An explicit sleep by a person (menu, CLI, API) is allowed:
  the menu item shows "The Claude app can't reach it while asleep" and the sleep result says it too.
  Waking launches the same command, so Remote Control comes back.
- **An agent that does not run Claude Code** (another harness): not tried yet, refused the same way.

Turning it off is always allowed.

## Telegram while asleep

`src/lib/channels/telegram-sleep-watch.ts`, ticked by the daemon every 3 s (`telegramSleepWatchMs`); a tick mostly finds a poll already open (`busy`).
For an agent on `server:telegram` whose state is `asleep` (and only then: awake or waking, its own
channel polls):

- **One poller per token.** Agents sharing a token are watched together, and not at all while one
  is awake. The machine-wide token lock (`channels/telegram/poller-lock.ts`) is held for each poll,
  so the daemon never overlaps a channel server.
- **A long poll.** The watch is `getUpdates` with `timeout=25` (the request's own limit is 35 s),
  like the channel's own poll, so a sleeping agent costs about 2-3 calls a minute instead of 20.
  Because the poll holds the token lock, it ends early: about every second it checks that every
  agent in the group is still `asleep` with no wake request, and if not it aborts the request,
  releases the lock and reports `skipped` (`awake`), so the agent's own channel can poll. An
  aborted poll confirms nothing. While a wake request waits, it does not poll at all. The daemon
  aborts an open poll when it stops. The confirming
  calls (`offset=…`, `timeout=0`) stay short.
- **Holding is Telegram's.** The poll is a `getUpdates` that does not confirm any message the agent
  may receive; Telegram keeps those and hands them out again, in order, to the session's own
  channel after the wake. Nothing is copied, so nothing is lost or delivered twice, and the channel's
  gate still decides what the agent sees.
- **Waking.** The first update from a sender in the agent's `access.json` (or an allowed group
  with its mention rule) writes the wake request (`requestWake`, once: not again while one waits).
  Updates from anyone else are confirmed and dropped, and never wake it; a stranger asking for a
  pairing code gets none until the agent is awake.
- **409 Conflict** (another process polls the token): logged once per streak, retried every poll,
  and a note when it clears. The token is never logged.

Not verified against a live bot token; the tests use a fake Bot API.

## States

The record is `<BOT_DIR>/.watchdog/idle-state.json` (`lib/bot/sleep-state.ts`). No file means
`awake`, so a host or agent that never sleeps behaves exactly as before. The app API already reads
the same record (`docs/app-talk-api.md`).

| state | meaning | who writes it |
| --- | --- | --- |
| `awake` (no file) | the agent runs as usual | the watchdog once a woken agent's input box is up; Stop; a watchdog start |
| `sleeping` | the minute check decided to sleep it; the watchdog is about to stop it | the tick (`idleSleep`) |
| `asleep` | the agent process is gone; its tmux session and watchdog stay | the watchdog, when the agent it stopped exits |
| `waking` | a reason came; the watchdog launched it again | the watchdog (`waitForWake`) |

The tmux session and the watchdog stay up the whole time. Only the agent process (and the
channel servers it started) stops. That keeps the OS service, the crash logic and `Stop` exactly
as they were: the service still sees a running watchdog, and "running" in the fleet list still
means "its session exists".

## Going to sleep

1. **The tick** (once a minute, `commands/idle-sleep.ts` `idleSleep`) puts an agent to sleep only
   when all of these hold:
   - the setting is on, and nothing refuses it;
   - the pane is free: no turn running and no prompt open (the same guard as Clear when idle,
     `lib/bot/pane-free.ts`); a pane that cannot be read counts as busy;
   - no work runs in the background: the footer shows no background task, no sub-agent is
     running (`countActiveSubagents`), and the agent process has no shell under it (its Bash tool
     runs every command, background ones too, in a shell of its own; its channel and MCP servers
     are not shells). The process tree is walked from its tmux session (`botSubtreePids`);
   - no terminal is open on its session (a tmux client attached: the dashboard's Terminal tab or
     `seeyourai agent attach`). **An open Terminal tab keeps the agent awake**;
   - nothing happened for the setting's minutes: its own activity marker
     (`.watchdog/sleep-active`, separate from Clear when idle's so a `/clear` is not activity),
     the newest assistant turn, the newest inbound message in its transcript, the newest
     inbound web chat line, and the newest write to a sub-agent transcript;
   - nothing is waiting for it: no mail in its inbox, no schedule waiting; and
     the tick did not fire a schedule or advance a run this minute;
   - its watchdog runs code that can stop it (`.watchdog/sleep-watcher` holds a live pid).
     Otherwise the log says to restart it, and it stays awake.

   Then it writes `sleeping` with `activeUntil`, the newest activity it saw.
2. **The watchdog** (`watchForSleep`, polling every 2 s beside the agent) sees `sleeping`, waits
   one more poll, and calls the sleep off (back to `awake`) if anything came in after
   `activeUntil` (a web line, an inbound turn in its transcript, mail delivered to `seen/` or
   waiting in `inbox/`) or if the pane or the background checks above now say it is working.
   Otherwise it stops the launch: SIGTERM to the shell and every process under it, SIGKILL to the
   shell after 20 s, then it waits until every process of the launch is gone (SIGKILL to any left
   after 10 s more, and only to a pid whose start time and command still match: a reused pid is
   someone else's).
3. When the agent and its processes are gone, the watchdog's loop finds `sleeping` and writes `asleep`. This exit is
   **not a crash**: no fast-exit count, no backoff, no crash-loop alert (`exitOutcome`).

## Waking

Asleep, the watchdog looks every 2 s for a reason (`pendingWake`):

| trigger | how it is seen |
| --- | --- |
| a web chat message | an inbound line in one of its threads newer than `activeUntil` (the watchdog reads the thread files itself, so it works for the dashboard, the app API and a relay from another computer alike) |
| mail | a file in its mail inbox |
| a schedule firing | the tick parks the schedule in its waiting folder and asks for a wake; followed runs (`follows-runs`) ask for a wake while a run is due or open |
| (hand sleep) | `seeyourai agent sleep` / `POST /api/bot/<agent>/sleep` (owner only) writes the same `sleeping` record the tick does, with `why: "put to sleep by hand"` and `activeUntil` = now; the watchdog stops it after its usual busy check. Refused with `sleepRefusal`'s reason. Wakes as below; the idle timer never wakes it |
| (self sleep) | An agent asked to sleep runs `seeyourai agent sleep` (no name, or its own). The CLI takes the caller from the session's `BOT_NAME`; it writes the `sleeping` record with `why: "went to sleep when asked"` and `afterTurn: true`. The watchdog then does not call the sleep off for a busy pane (that is the turn still running); it stops the launch once the pane is free, so the reply goes out. New inbound activity still calls it off, and a record the watchdog never acted on is cleared after 30 minutes instead of 3. The lead agent (`LEAD_BOT`) may run `seeyourai agent sleep <other>`, which is a plain hand sleep; any other agent naming a different agent is refused. `BOT_NAME` can be set by any process, so this is a rule for agents, not a lock |
| the owner | **Wake** on its page (`POST /api/bot/<agent>/wake`, full access), `seeyourai agent wake <agent>`, opening its terminal in the dashboard or `seeyourai agent attach`, or **Start** on an asleep agent |

The first reason found wins; a wake request is used up, so each trigger wakes it once. The
watchdog writes `waking` and launches the agent with the same command as any launch. A woken
agent sends no "back online" message. Once its input box is up (or after 2 minutes at most) the
watchdog writes `awake`, and the tick goes back to typing schedules and notices into it.

## No message is lost

- **While going to sleep** (`sleeping`): the web, mail, scheduler and Telegram channel servers
  hold every delivery (`channels/delivery-gate.ts` `goingToSleep`). A message that lands between
  "decided" and "stopped" stays on disk: a web line unprocessed in its thread, mail in the inbox,
  a schedule in `due/`.
- **While asleep:** nothing is running to take it, so it stays where it landed. Web messages are
  lines in the thread file; mail stays in `inbox/`; a schedule waits in the waiting folder (up to
  an hour, as for a busy agent). Nothing that types into the pane runs for an agent that is not
  awake: the tick skips Clear when idle, reconcile, typed mail notices, waiting schedules and runs.
- **After waking:** the launch is a normal launch, so the queued-delivery rule applies: each
  channel server delivers its backlog only after Claude Code has said `initialized`, plus a short
  settle (`whenClientReady`). Messages sent before that used to be dropped; they are held instead.
  Waiting schedules go in once the watchdog has seen the input box and written `awake`.
- **A race the wake check covers:** the sleep decision records `activeUntil`; any web line newer
  than that, or any mail in the inbox, wakes it, so a message that raced the stop is never left
  behind waiting for the next one.

## What a sleep ends

A sleep ends the agent process, so whatever lived only in it is gone: **session timers such as
`/loop` and CronCreate jobs die on sleep** and do not come back on wake. Use a schedule
(`schedules/*.md`) for anything that must fire while an agent may be asleep. The chat in its head
goes as with a restart; its files and memory stay.

Commands typed at an asleep agent (`/send-command`, a Terminal send) are not typed into the
watchdog's pane: the agent is woken and the request answers `409` "waking, try again". Keys typed
in an open Terminal tab are dropped until it is awake. `seeyourai agent attach` on an asleep agent says so,
wakes it, and attaches once it is awake (or gives up after 2 minutes).

## Failure modes

| what goes wrong | what happens |
| --- | --- |
| the watchdog runs older code with no sleep support | the tick sees no `sleep-watcher` and never writes `sleeping`; the log says to restart it |
| the watchdog died or never acted on `sleeping` | after 3 minutes the tick sets it back to `awake`, so channel servers deliver again |
| the agent started a turn after the tick decided | the watchdog's second pane read calls it off |
| the agent does not exit on SIGTERM | SIGKILL after 20 s |
| a woken agent never shows its input box | `awake` after 2 minutes anyway |
| a woken agent exits or crash-loops | `waking` is left at once: it shows as stuck or stopped, and the crash alerts as usual |
| a process of the launch outlives the stop | killed before `asleep` is written, and logged |
| the watchdog restarts, or the computer reboots | the watchdog starts awake: the state is reset, a stale wake request dropped, the agent launched |
| Stop | stops the session; the record is reset, so a stopped agent never reads as asleep |
| a wake asked for just as it went to sleep, or while waking | the agent is awake by then: the next minute check uses the ask up and counts it as activity |

## Where it shows

- Fleet list and bot picture: **Sleeping** (its session runs, the agent does not).
- The agent's page: state **Sleeping**, with a **Wake** button.
- Settings: **Sleep when idle**, next to Clear when idle, Off or 15 minutes to 4 hours; with
  Telegram, the reason it is not available.
- The agent's page, while sleep is on and it is awake: why it has not gone to sleep ("Not asleep: a terminal is open on it"), from `.watchdog/sleep-why`.
- The agent's log: each reason it does not sleep, once per change, and every sleep and wake (`sleep: …`).

## Not in this version

- Telegram agents. Waking on Telegram would need a poller outside the session (the daemon's), a
  separate change.
- Agents that do not run Claude Code.
- A memory-pressure trigger (sleep sooner when the computer is short of memory).
