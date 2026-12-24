# Schedules

Recurring tasks are markdown files in `schedules/`, each with YAML frontmatter:

```markdown
---
name: morning-brief
cron: "0 7 * * *"
enabled: false   # optional: paused. Leave the line out for on.
---
The prompt body — what the agent should do when this fires.
```

## How it fires

- **One** machine-wide tick runs `<seeyourai> tick` every minute. The dashboard daemon runs it itself, from its own timer, at the start of each minute, as its own process (killed after 5 minutes, so a stuck tick never takes the daemon down). The daemon is installed as a service (macOS LaunchAgent, Linux systemd user unit): it starts at login and is started again if it dies, so there is no separate every-minute job and nothing is written to your crontab. `seeyourai background on` (alias `install-cron`; the one-line install runs it) installs that service, starts it, and only then removes an every-minute job an earlier version installed (macOS LaunchAgent `ai.seeyour.tick`, or the managed crontab block on Linux): only this home's own job, never another home's, never any other crontab line. The job is also removed by `seeyourai update` and by the daemon itself, but only when the daemon runs as an installed service and has ticked in the last 90 s; otherwise it stays, with one line saying why. If the service cannot be installed, the job stays and `background on` says schedules need the service. `seeyourai background status` says what is ticking now, and `seeyourai doctor` and Home warn when schedules stopped for over 5 minutes (judged by the ticks; nothing is put back automatically). Going back to an older version works: the older code installs its own job again. The tick never changes when schedules or agents do: add or remove schedule *files* freely. After an update restarts the dashboard, `seeyourai update` waits up to 150 s for one tick newer than the restart and says "Schedules are running."; if none comes it prints a warning (also in the update record the dashboard shows) with the fix, `seeyourai background on`. It never fails or rolls back the update, is skipped when schedules were not running before it, and does not wait when the update was itself started by a tick.
- Every minute `seeyourai tick` ([src/commands/tick.ts](https://github.com/seeyourai/seeyourai/blob/main/src/commands/tick.ts)) walks every declared agent, routes a flagged conflict to the live session (see [SYNC.md](SYNC.md)), and reads each `schedules/*.md` and tests its `cron:`, its one-time `at:`, or its `repeat:` rule against the current minute. Then it commits and pushes each agent's brain changes ([sync.ts](https://github.com/seeyourai/seeyourai/blob/main/src/brain/sync.ts)), a few repos at once, so a slow push never holds another agent's schedules.
- **A tick that runs long.** Nothing fires twice and nothing due is lost. Only one tick at a time fires schedules (an OS file lock, `.watchdog/tick.lock`, which goes away when the tick ends, even when it crashes); a tick that finds it taken only saves. The tick writes down the minute it fired (`.watchdog/tick-minute`), and the next one fires each minute since then that no tick reached, once and late (the log says `due <time>`), up to 10 minutes back. A push or fetch that hangs is given up after 30 seconds, and the agents left are saved on the next tick. A tick that is still firing schedules after 10 minutes is reported as failed.
- On a match, [schedules/run.ts](https://github.com/seeyourai/seeyourai/blob/main/src/schedules/run.ts) pastes the schedule's **whole body** into the already-running agent's tmux session, under a header line:

  > `[scheduled-tick <time>] Time to run the "<name>" schedule — its full instructions follow (also saved in schedules/<name>.md). Execute them now.`

No fresh `claude` processes are spawned: the schedule reuses the live, authenticated session with its full tool surface. If the agent's session isn't running, that fire is skipped and logged. (Not for an agent whose [runs are followed](#following-the-runs): it gets them when it is idle.) Keep bodies short and link to files in the brain for detail.

`seeyourai schedules` lists what is declared (a paused one says so); `seeyourai schedule <agent> <name>`
runs one now.

An agent (or you, from a shell) can make and drop a schedule without editing files:

```sh
seeyourai schedules add helperbot --title "Water the tomatoes" --cron "0 8 * * 1-5" --starts 2026-12-10 --ends 2027-01-31 --prompt "Remind Alex to water the tomatoes."
seeyourai schedules add helperbot dentist --at "2026-12-10 08:00" --prompt "Remind Alex about the dentist appointment."
seeyourai schedules add helperbot --title "Club meeting" --repeat "FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00" --starts 2026-12-08 --until 11:00 --prompt "Hold the club meeting from 9 to 11."
seeyourai schedules remove helperbot water-the-tomatoes   # moved to schedules/.trash/, not erased
```

`add` checks the cron line, the `at` date-time (refusing a past `at`), or the `repeat` rule, makes the name from the title (or positional name) and never overwrites a file of that name. It is
what an agent uses when it offers to [make something a routine](https://github.com/seeyourai/seeyourai/blob/main/.agents/skills/seeyourai/SKILL.md)
and the owner says yes, or when asked for a one-time reminder; the schedule then shows in the dashboard's Schedules tab. A window (`--until` or `--duration`) can go with any of the three.

Every agent that keeps a `memory/` folder also has a built-in nightly schedule with no file, listed as
"Nightly memory tidy-up" (`built-in-dreaming`). See [Dreaming](DREAMING.md).

## The idle check

An agent can end up idle with a full board, for example after an update restarted it. The minute tick looks for
that. It is built in: no schedule file, nothing to approve. The agent gets one line, such as "you have 3 cards you can
start and no job running, so go on with HELP-12 now", when all of this is true:

- It has a card it could start: in To Do or In Progress, assigned to it (or to nobody, on its own board), and not
  waiting on you, blocked, stopped by you, depending on an open card, or a clone's own card.
- No job of its own is queued or running, and no schedule waits for it.
- It has been idle for 10 minutes since its last turn, its last message and its start, is at its empty input box, and has
  nothing running in the background. An agent that sleeps is woken.
- It is outside your quiet hours (`ALERT_QUIET_HOURS`, 22:00-07:00 unless you set it), under 90% of the weekly plan is
  used, and its Claude can answer.

A nudge that changes nothing (the same cards in the same lanes, no new job) makes the next one wait longer: 30
minutes, 2 hours, 8 hours, then once a day. There are never more than 12 in 24 hours. This is kept in the agent's
folder (`.watchdog/idle-check.json`), so a restart does not start it over. Each nudge is a line in the agent's log.

It is on for an agent with a [heartbeat](USING.md#proactive-agents-heartbeat-soulmd-and-act-then-tell), and does nothing for one that has no
cards. Turn it off for one agent with `seeyourai agent config helperbot set IDLE_CHECK=off` (`on` turns it on for an
agent whose `HEARTBEAT` is `off`). It stands down for an agent with a repeating schedule of its own that is named
for this job (`idle-check`, `idle-nudge`, `work-the-queue` or `work-the-backlog`), and is not given to local-model or locked-down agents, or to an
agent that does not run Claude Code.

## A filtered answer

When the AI provider's safety filter stops one answer, you get one message saying so and that nothing is needed (after three in a row, that a fresh session helps); it waits out quiet hours and no "answering again" follows. Once the agent is idle it also gets one line, built in like the idle check, to leave that item unretried, tell you which item stays open and go on (at most three an hour; the stopped message is never resent or reworded).

## After a long gap

The tick replays the last 10 minutes it missed, no more. When a computer stops ticking for longer (sleep, an
outage), a schedule that fires at most once a day (daily, weekly, monthly, and the built-in nightly dreaming)
is caught up once: its most recent missed slot, if it was within the last 12 hours and the schedule has not
fired since. The tick logs `caught up <name> (missed 03:00 during a 6.2h gap)`. Paused schedules, `starts:` /
`ends:` / `count:` limits and `when:` checks apply as usual. Schedules that fire more often than daily (hourly,
every N minutes, `repeat:`) are not replayed, so there is no burst after a gap. A slot older than 12 hours is
left missed.

### One note about the gap

When a gap lasts 30 minutes or more, the first tick after it keeps one record for the whole computer: when it
began and ended, which runs were due in it and were not run, and how many were caught up. Home shows it as one
quiet line above the agents, and Activity has one line:

> This computer was off from 1:10 AM to 5:25 AM (4 h). 4 runs were skipped: helperbot morning-brief (3:00 AM), helperbot hourly-check (4 times) and 2 more. 1 was run late.

- A schedule that fires more than once a day is one entry with a count. Paused and ended schedules, and a
  built-in one that is off, are left out, and so is any run before the schedule existed.
- "Was off" is said only when the computer's boot time falls inside the gap. Otherwise the line says
  "Schedules were not running on this computer": asleep and stopped are not told apart, and nothing is guessed.
- After a restart the line shows when anything was skipped or run late. After sleep, or when seeyourai was stopped, it
  shows only when a daily-or-slower or one-time run was missed, so a laptop that sleeps every night does not say it
  every morning about an hourly schedule.
- The Home line has a ×; it also goes by itself 24 hours after the gap ended. Only the newest gap is shown.
  It is never sent to Telegram, as a push or to an agent.
- The line is for this computer's owner (full access). Members and other computers do not get it.
- The last 20 gaps are kept in `.watchdog/gaps.json` in the home folder; the list names 5 schedules, then "and N more".

## One-time schedules (`at:`)

A schedule can have `at:` instead of `cron:` (never both) to run once:

```markdown
---
at: "2026-12-10T08:00"
---
Remind Alex about the dentist appointment.
```

- `at:` accepts a local ISO-like date-time (`2026-12-10T08:00` or `2026-12-10 08:00`) in the computer's time zone, or one with an explicit offset / `Z`.
- At or after that time, the tick fires it once through the same delivery path as cron schedules and stamps `ran: <iso>` in the file. It never fires again and shows as **done** (kept for history; delete it whenever you like).
- If the computer was off or asleep when it came due: the next tick still fires it if it is late by at most 12 hours; past that grace window, the tick stamps `missed: <iso>` and alerts you the same way other schedule failures are reported.
- In the dashboard's **New schedule** form, pick **Does not repeat** in the **Repeat** menu (date + time picker).

## A time window (`until:`)

A schedule can name the clock the work ends, as well as when it starts. `until:` is a local time of day (`17:00`). It can sit on a `cron:`, a one-time `at:`, or a `repeat:`.

```markdown
---
cron: "0 9 * * 1-5"
until: "17:00"
---
Work the desk.
```

- At the start, the usual prompt also says when the window ends (`The window ends at 5:00 PM.`).
- At that clock the agent gets one short line: the window for that schedule has ended, wrap up and note where you got to. It uses the same delivery as a start, and waits if the agent is busy. It is said once (`window_ended:` is stamped first), and only for a start that was delivered: each one is stamped `window_start:`, and a `when:` check stamps it only when it finds work. A schedule made or resumed after its slot, a start the machine slept through, or a check that said no gets no wrap-up. Editing the end or the dates does not say it again; changing the time starts over. It does not count as another run.
- A clock at or before the start means the next day (9:00 PM until 6:00 AM). A window is under 24 hours, and the same clock as the start is refused.
- The command line can say a length instead: `--duration 2h`, `90m`, or `2h30m`. That is saved as `until:`. It needs one start hour and minute (not `9,17` or `*/5`).
- A one-time run that was missed does not get a wrap-up.
- A schedule that starts again before its window ends (every five minutes, or twice a day) is refused an end time: a window needs one start per window.

## Calendar repeat (`repeat:`)

Some repeats are not a cron line: monthly on the second Tuesday, the last Friday, every two weeks on Monday and Thursday. Those are `repeat:`, a small piece of an RFC 5545 RRULE. The time is in the rule (`BYHOUR`, `BYMINUTE`). Exactly one of `cron:`, `at:`, or `repeat:`.

```markdown
---
repeat: "FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00"
starts: "2026-12-08"
until: "11:00"
---
Hold the club meeting.
```

- `FREQ` is `WEEKLY` or `MONTHLY`. `INTERVAL` is optional (weekly 1–52, monthly 1–12; leave it out when it is 1).
- `BYDAY` is `SU` `MO` `TU` `WE` `TH` `FR` `SA`. Weekly: one or more, no ordinal, Sunday first. Monthly: exactly one, with an ordinal `1`–`4` or `-1` for the last (`2TU`, `-1FR`). A fifth weekday is only "last".
- `BYHOUR` and `BYMINUTE` are one clock, written as two digits.
- The parts go in this order: `FREQ`, `INTERVAL`, `BYDAY`, `BYHOUR`, `BYMINUTE`.
- Every N weeks or months needs `starts:` so the count does not drift. Weeks are Sunday-based and do not move when the clocks change. A local time that does not exist that day (the spring-forward hour) is skipped.
- `starts:`, `ends:`, and `count:` work the same as on a cron schedule.

```sh
seeyourai schedules add helperbot --title "Club meeting" --repeat "FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00" --starts 2026-12-08 --until 11:00 --prompt "Hold the club meeting from 9 to 11."
```

In the form, pick a date and the Repeat menu offers "Monthly on the second Tuesday" (and, when that date is also the last of its weekday, "Monthly on the last Friday"). Every N weeks is under Custom. End time sits next to the time.

## Start, end, and run count (`starts:`, `ends:`, `count:`)

A repeating `cron:` or `repeat:` schedule can also bound when it runs:

```markdown
---
cron: "0 8 * * 1-5"
starts: "2026-12-10"
ends: "2027-01-31"
count: 20
---
Remind Alex to water the tomatoes.
```

- `starts:` (`YYYY-MM-DD`, optional): does not fire before this local date.
- `ends:` (optional): a local date (`YYYY-MM-DD`), which runs through the whole of that day, or a local date and time (`2026-12-11T07:00` or `2026-12-11 07:00`, written as `at:` is), which stops the schedule at that moment: nothing starts at or after it, not even a run that was due earlier and is late.
- `count:` (integer `>= 1`, optional): stops after N runs. Each time it fires, `runs: <n>` is stamped in the file before the agent is handed the prompt. A `when:` check that finds nothing does not count.
- Both `ends:` and `count:` may be set together; whichever comes first ends the schedule.
- Once the end date has passed or `runs` reaches `count`, the schedule never fires again and shows as **Ended** (the file is kept for history).
- In the CLI: `seeyourai schedules add <agent> --title "..." --cron "..." --starts D --ends D --count N --prompt "..."`. `--ends "2026-12-11 07:00"` takes a time. An end in the past, or at or before `--starts`, is refused.
- In the form, "End date" has an optional "Stop at" time under it. Leave it empty for the whole day.

  ![An end date with a time](media/schedule-ends-time-phone.webp)

- An older seeyourai does not know the time form: it skips such a schedule and logs `invalid ends`, so it never runs past the end, but it does not run before it either. Update every computer the agent runs on first.

### Example: work through a list until 7:00 AM

An agent told "keep going through this list until 7 tomorrow morning" makes one schedule that wakes it every 25 minutes and stops by itself. The prompt holds the goal, the end time, and a notes file to read first, so each wake-up picks up where the last stopped:

```sh
seeyourai schedules add helperbot --title "Overnight list" --cron "*/25 * * * *" --ends "2026-12-11 07:00" --prompt "Goal: work through the list in notes/overnight.md. Read that file first, do one checked improvement, write what you did and what is next at the end of it, then stop. This schedule ends at 7:00 AM; do not start anything that will not finish by then."
```

The built-in `work-session` skill has the whole method, so you can also just tell an agent "work on this until 7 tomorrow morning".

It shows as **Ended** after 7:00 AM. Add `--count 20` to stop sooner: whichever comes first wins.

## Only when there is work

A schedule can run a check before it wakes the agent, so tokens are spent only when there is something to do. The check is a shell command, with the agent's folder as its working directory:

```markdown
---
name: pr-watch
cron: "*/15 * * * *"
when: ./scripts/new-prs.sh
---
New pull requests are listed above. Review each one and tell Alex what needs a look.
```

`scripts/new-prs.sh` keeps its own "already reported" file, prints the new ones and exits 0, or exits 1 when there is nothing new:

```sh
#!/bin/sh
seen=scripts/seen-prs.txt
touch "$seen"
current=$(printf '%s\n' '12 Add a watering reminder' '13 Fix the gate latch')
new=$(printf '%s\n' "$current" | grep -vxF -f "$seen" || true)
if [ -z "$new" ]; then exit 1; fi
printf '%s\n' "$new"
printf '%s\n' "$new" >> "$seen"
```

On a cron match the tick runs that command first. No model is involved.

- Exit 0 wakes the agent. The command's output is saved under the seeyourai home at `data/<agent>/runs/<run-id>.txt` (never in the agent's folder). The pasted prompt stays short: a line that the check found work, that path, then the schedule body. Output of at most about 20 lines and 2 KB is also included, marked as data from the check. Larger output is not pasted; the prompt gives the file size so the agent reads it in pieces. The file is capped at 64 MB.
- Any other exit code skips the run. Nothing is pasted. The run is "checked, nothing new".
- If the command cannot start, crashes, or runs past its time limit, that is a check error, shown in the run list and in `seeyourai schedules`. The limit is 60 seconds unless `when_timeout:` says otherwise (in seconds, at most 3600).
- The command's environment is `PATH`, `HOME`, `SEEYOURAI_AGENT` and `SEEYOURAI_RUN_ID`. Nothing else is added.
- A slow check does not hold up the other agents, and the same schedule is not checked twice at once.
- Those output files older than 7 days are removed.
- A one-time `at:` schedule with `when:` is checked once, when it comes due (within the same 12-hour grace), and then marked done whether or not the check finds work. It is not checked again every minute.
- On a repeating schedule, `count:` goes up only when the check finds work and the agent is woken.

Run now does not run the check. It wakes the agent as written.

Because a `when:` command runs as a shell command outside the agent's permission checks, it does not run until you approve that exact command and its timeout. Unapproved checks wait with "check waiting for your OK" and do not wake the agent. You can review and approve or decline a check on the schedule's page in the dashboard, or with `seeyourai schedule checks` and `seeyourai schedule approve <agent> <schedule>`. Changing the command or its timeout requires a new approval.

A schedule whose check is waiting for your OK does not run at all, so it says so in three places:

- **The agent is told at once.** When the tick first sees a new or changed check that is not approved, it mails the agent: saved, but NOT running until you approve it, and what to tell you. Once per version of the check, not every minute.
- **Home, under Waiting on you.** Each waiting schedule shows its agent, what it is for, the exact command in full, and an **Approve** button. Characters that draw nothing (control characters, zero-width or direction marks) are shown as their codes, such as `⟨U+202E⟩`.
- **`seeyourai agent brain-check`** warns when an enabled schedule has waited more than three hours, with its name and since when.

Approving is yours alone. The button needs your own signed-in Owner session on a computer where sign-in is required. This computer on its own does not count, because every agent, job and clone runs on it too. Members, Full devices and other computers do not count either. With sign-in off, approve at your own terminal. `seeyourai schedule approve` refuses inside an agent's session. The button approves exactly the version you were shown: if the command or its time limit changed in between, nothing is approved and the new version is shown instead.

## The calendar

The Schedules page opens on the week. **Day**, **Week**, **Month**, and **List** each have an address (`/schedules?view=day&date=2026-12-02`, and the same query on an agent's Schedules tab). **Today**, and the previous and next arrows, move that date. Tapping a day in the week or the month opens that day. A window is drawn as a block from its start to its end, and a repeat rule's runs show on the days they happen. Month puts a dot on each day that has a run. List is the agenda.

What the week and the day show:

- **Upkeep is one line.** Heartbeats and the nightly memory pass (the built-in one, or an agent's own schedule that does it) are counted in one line at the top of a day, such as "Upkeep · 38 runs". Tap it to open the day with them shown. The day has a **Show upkeep** switch, remembered on that browser. A heartbeat file you took over (you deleted its "Managed by" line) is yours, so it is shown like any schedule. An agent that has nothing but upkeep shows it on its own Schedules tab.
- **The same schedule of several agents in the same half hour is one block**, such as "weekly-insight", "8 agents". Tap it for the list, each a link to that agent's schedule. A block of one agent opens its schedule.
- **At most two blocks side by side in a week.** The rest are a "+3", and a tap opens the day, which shows all of them.
- **A run that failed or was missed is always shown**, upkeep or not, in red with what went wrong. This is known for the last 7 days. A schedule that runs all day gets one red line, such as "heartbeat · 3 missed".
- **Empty hours are thin**, and an hour with runs is as tall as they need.

Where seven columns do not fit (a phone, a narrow window), the week is its days one under the other.

![The week on a phone: a 9-to-5 window, a meeting, and an every-two-weeks run](media/calendar-week-phone.webp)

![One day: the window, with the meeting beside it](media/calendar-day-desktop.webp)

![The month: a dot on each day that has a run](media/calendar-month-phone.webp)

## Did they run?

The dashboard's Schedule page shows each schedule's last run, and above them a line such as "Last 24 h: 4 of 5 ran" (the last 7 days). A run that reached the agent is read from its transcript, so it needs no setting; a check that found nothing, or failed, is read from the check log. Each pasted run is found by its header line, and what came after it decides:

| | |
| --- | --- |
| ✓ ran | answered, and its turn finished; the time it took is shown |
| … running now | it reached the session less than 30 minutes ago, or its turn is still going |
| ⚠ no reply | it reached the session, and no answer came in 30 minutes, or the session went on to something else |
| ✕ error | the answer was an error (logged out, over a usage limit), it was interrupted, or it stopped before it finished |
| ○ missed | a time its `cron:` was due, more than 15 minutes ago, with no header line in any transcript: the agent or its computer was off, or the text was lost on the way |
| – checked, nothing new | the check exited non-zero, so nothing was pasted and the agent was not woken |
| ✕ check error | the check could not start, crashed, or timed out. The reason is on the row |

A slot from before the schedule file existed is never counted as missed. A run started by hand counts too. `GET /api/schedules/runs?days=1-7&agent=<name>` answers the same as JSON.

![Did they run?](media/schedule-runs.webp)

Each row opens that schedule's own page, and so does a schedule named anywhere
else on the Schedules page. Above the list, on the page for all agents, you can
show one agent's schedules (the choice is remembered in the browser), put the ones
with a problem on top, and filter by name. An agent's own Schedules tab has no agent filter.

![Schedules for one agent, problems first](media/schedule-list-desktop.webp)

## One schedule's page

`/schedules/<agent>/<name>` shows a schedule read-only: which agent it is on, when it
runs in words (and the raw cron, with the next five times), how it is sent, the
options in its file, the whole prompt with a Copy button, its recent runs
(newest 50 of the last 7 days) and where the file is. The prompt has a first line
shown as a lead; the file format has no description of its own. Anything that
looks like a secret in the prompt is masked, and a prompt over 64 KB is cut, with
a note. Its actions are described in [Changing schedules from the dashboard](#changing-schedules-from-the-dashboard).

`GET /api/schedules/detail?bot=<name>&name=<schedule>` answers the same as JSON.
The name must be one of the files in the agent's `schedules/` folder.

![A schedule's page](media/schedule-detail-desktop.webp)

## Changing schedules from the dashboard

You can still edit the files by hand; the page does the same thing for you, signed in, for the agents on
the computer the dashboard runs on (an agent on another computer shows no actions).

- **New schedule** (a button on the Schedules page): pick the agent, give a title (it makes the file
  name: `Morning brief` is `schedules/morning-brief.md`, and an existing file is never overwritten),
  pick **Starts** (defaults to today), **Time**, an optional **End time** (a window such as 9:00 to 17:00), **Repeat** (**Does not repeat**, **Daily**, **Every weekday (Mon–Fri)**,
  **Weekly on \<weekday\>**, **Monthly on day \<N\>**, **Monthly on the second Tuesday** and **Monthly on the last Friday** when the start date is that day, or **Custom…** for chosen days, every N weeks, every N days, every few minutes,
  every hour, or a raw cron expression), and **Ends** (**Never**, **On date**, or **After N times**), then write the prompt.
  It says the time in words with the next three run times, on the computer's clock. The prompt stays under 15 KB (it warns from 12 KB).
- On a schedule's page: **Edit**, **Run now** (the agent must be running), a **Pause / Resume** switch,
  and **Delete** in the ⋯ menu. Delete moves the file to `schedules/.trash/` in the agent's folder; it is not erased.
- **Paused** is `enabled: false` in the file's frontmatter. The tick skips it, it has no next run, and the list marks it
  `paused`. Take the line out (or Resume) to turn it on again. Run now still works on a paused one.
- Every other line in the file, and the prompt when you do not change it, are kept as they were.
- The agent is mailed one short line from the dashboard for each change (added, changed, paused,
  resumed, removed, run now), so it knows its schedules moved.

![New schedule](media/schedule-new-desktop.webp)

![A paused schedule's page, on a phone](media/schedule-actions-phone.webp)

`POST /api/schedules/change` (`action`: create, update, pause, resume, delete, run), `GET /api/schedules/source`
and `GET /api/schedules/preview?cron=` do this; all need a signed-in device.

## Cron expression support

Standard 5 fields: `minute hour day-of-month month day-of-week`. Supports `*`,
lists (`1,2,3`), ranges (`1-5`), and steps (`*/5`). Day-of-week `0` and `7` are
both Sunday. When both day-of-month and day-of-week are restricted, a match on
*either* fires (standard cron semantics). Times are local wall-clock. The second Tuesday, the last Friday, and every two weeks on two weekdays are a `repeat:` rule, above, not a cron line.

## An agent that is waiting at a prompt

The text is typed and Enter pressed without checking the screen. If the agent is at a
permission prompt, that can answer it. In auto mode (the default) an agent shows one only
for an `ask` rule, or after its check has blocked several actions in a row; agents launched
with `--dangerously-skip-permissions` rarely show one.

An agent whose runs are followed (below) does not have this problem.

## Following the runs

Typing has weak spots: two schedules in the same second can lose one, a body of more than about 16 KB may never run, and nothing shows whether the session read it. Two settings per agent help. `tracked` is already on for an agent with a heartbeat (below); `channel` is off unless you turn it on:

```sh
seeyourai schedules tracked mybot on     # typed as before, and followed
seeyourai schedules channel mybot on     # sent as channel messages, and followed
seeyourai agent restart mybot              # only for channel: it loads at the next start
```

| `SCHEDULE_DELIVERY` | |
| --- | --- |
| `type` | typed at once; nothing is known about it. The default only for an agent whose `HEARTBEAT` is `off` |
| `tracked` (default for an agent with a heartbeat) | typed when the agent is idle, with a run id in the header line; followed |
| `channel` | a channel message when the agent is idle; followed. Typed, as with `tracked`, what cannot go that way |

Unset, `SCHEDULE_DELIVERY` follows the heartbeat: an agent whose `HEARTBEAT` is anything but `off` (blank is `auto`) gets `tracked`, so a tick waits until the agent is idle instead of landing in the middle of a turn. Set `SCHEDULE_DELIVERY=type` (`seeyourai schedules tracked <agent> off`) to keep typing at once; what you set is never overridden.

`tracked` is one line in the agent's declaration. `channel` also adds the `scheduler` server to its `.mcp.json` and BOT_CMD; `off` takes exactly that out again.

What happens to a schedule that is due:

1. It is **queued** until the agent is idle (at its input box, on no turn, no prompt open). If the same schedule is due again by then, it is still one run: no second copy is queued, and the log says `skipped: the last one was still pending`. If it waits for an hour you get an alert, and again every 12 hours; 12 hours after it was last due it is dropped, and you get another.
2. It is **delivered**: typed (with the same care as [a web message to an agent on Ollama](OLLAMA.md#how-a-web-message-arrives)), or a file in `~/.seeyourai/scheduler/<agent>/inbox/` which the channel hands to the session. One at a time per agent.
3. It is **in the session** when Claude Code's transcript shows it, by its run id.
4. It is **processed** when the transcript shows that its turn finished, without an error. This says the turn ended, not that the task went well.

| Otherwise | |
| --- | --- |
| the channel did not take it in 5 minutes | it is taken back, and sent or typed once more |
| the agent restarted after it was handed over, and the transcript does not show it | once more, at once |
| neither, and not in the session after 5 minutes | no second copy: **lost** (if the agent is not idle, only after an hour) |
| the typing is refused, or the Enter does not go through | it waits, and the same text is tried again each minute |
| the turn ended early: an error, an interruption, a restart, or the session went on to something else | **failed**; not sent again |
| idle for an hour without a finished turn, or 3 hours in the session; or the transcript shows something the harness does not know | **unknown**; not sent again |

The second copy has the same id and says what it is. There is never a third. What was lost, failed, unknown or dropped is told in one message per agent, at most every half hour, and not in `ALERT_QUIET_HOURS` (22:00-07:00 unless you set it); while the agent's Claude does not answer (logged out, over its limit) they wait. What cannot be sent is tried again after 5 minutes, then 10, 20 and so on up to 6 hours. After two in a row that the session never showed, the schedules of that agent are typed until it restarts, each one once, and stay **typed**: not proven. The transcript format is Claude Code's own and can change with an update: then runs become unknown or lost, never processed.

With `channel` some schedules are still typed, and the run says why: a body that starts with `/`; while the channel is not connected; after two in a row that the session never showed; and every one of an agent on Ollama (use `tracked`). Neither setting works where the harness cannot tell which transcript is the agent's: a BOT_CMD that sets `CLAUDE_CONFIG_DIR` or `HOME`, changes the folder, or starts anything but `claude` itself; `on` refuses then.

`seeyourai schedules` (also `--json`) shows the last run of each schedule; the dashboard's Schedule page lists the ones that are not done. `seeyourai agent remove` deletes what was kept about that agent's runs.

### `ack: required`

A schedule can ask the agent to say that it is done:

```markdown
---
cron: "0 7 * * *"
ack: required
---
```

The message then asks for a call of `schedule_done` with the run id and one line. The
tool only records it. If it does not come within an hour after the run reached the
session, you get an alert. It works by channel only; for a
run that had to be typed there is one alert that says so. An agent that asks for permissions
needs `mcp__scheduler__schedule_done` in its allowed tools.

### Who can write there

The folder is private to your user (0700), and the channel takes only files of that user
that nobody else can write. It has no tool to send. But the agents run as your user too: a
agent with a shell could write there, as it could type into another agent's pane.

## Custom filtering (quiet hours, etc.)

Put the guard in the cron expression (`0 8-21 * * *`) or in the schedule's own
text ("if it is after 9:30 pm, do nothing"), **not** in the crontab, which the
harness rewrites as one managed block.

## Keeping the session lean

For heavy schedules (browser scrapes, multi-file scans), have the schedule body
tell the agent to **delegate to a sub-agent** (the `Agent` tool) and return only
a short summary. That keeps the long-running session's context from bloating with
every fire. Each fire is logged to the agent's log: `seeyourai agent logs <agent>`.

## Two schedules for one job

`seeyourai agent brain-check` warns when two enabled schedules of an agent fire within the same hour and their prompts are mostly the same words, such as a "work the queue" nudge next to the heartbeat. It only warns (it is a word-overlap guess). The fix is to pause one: put `enabled: false` in its front matter.
