# What seeyourai reads from Claude Code

seeyourai drives the Claude Code terminal program. It reads the screen (the tmux pane), the
transcript files and the settings files to tell whether an agent is busy, idle, waiting on a
question, signed out or out of plan, and it types into the pane. A Claude Code update can change
any of this without notice. This page lists every place that depends on it, what happens today if
it changes, and what tests it.

Written as groundwork. Since then row 1 is mostly closed: the places that type by themselves now
look for the empty input box first (one is still open; see the row).

The recorded screens are in `tests/fixtures/claude-code-screens.ts` (invented content, Claude
Code's own words). `tests/claude-code-screens.test.ts` runs every reader over them. It also checks
that each listed wording really decides a reading. On a new Claude Code version, capture the
screens again (`tmux capture-pane -p -e`), replace every private word with an invented one, paste
them over the old ones, and run that test. A failure names the screen, the reading and the
wording.

## The inventory, worst first

"Silent" means nobody is told: the answer is just wrong.

| # | What we read or send | Where | What it expects | If Claude Code changes it | Tests |
|---|---|---|---|---|---|
| 1 | "Is a question open?" before keys are typed | Every place that types asks the positive question "is the empty input box there?": `paneTypable` (`screen/pane-free.ts:41`, on `inputBox`, `prompt-detect.ts:195`) in `idle-clear.ts:90`, `restart-after-update.ts:121`, `restart-queue.ts:38`, `send-command.ts:55`; `inputBox` alone in `run-schedule.ts:233` (runs not followed) and `reconcile-check.ts:52`. The known wordings (`prompt-detect.ts:42`) still refuse as well, except in those last two | The box of row 4, empty (a draft refuses too) | **Fails closed.** A question in new words takes the box's place, so nothing is typed. idle-clear and the reconcile prompt log once and look again next tick; a schedule waits, logged once, and is dropped after an hour, which is logged and told to the owner through the operator alert; a restart after an update waits, logged once, and is given up after 6 hours; the restart queue waits (an asleep agent is still restarted: its agent is stopped, so there is nothing to type into); a slash command is refused with a reason. Agents on another tool (`BOT_HARNESS`) draw no box and keep the wordings check. `paneFree` now only labels (idle-sleep, a clone's activity) and still reads such a question as free. **Still open:** a local copy's messages and kickoff (`instances.ts:98`, whose copy may run another tool) still type on `paneFree`. Typing that a person starts on purpose (attach, the Terminal tab) is not checked. | `type-only-at-input-box.test.ts`, `claude-code-screens.test.ts`, `idle-clear.test.ts`, `send-command.test.ts`, `restart-*.test.ts` |
| 2 | "Is it on a turn?" | `screen/turn-lines.ts:14` (`esc to interrupt`), `:37` (spinner `✻ Word…`, glyphs `·✢✳✶✻✽*`) | That exact hint, or a spinner line ending in `…` | **Silent, wrong answer.** A busy agent reads as idle. A restart after an update can stop it mid-turn. idle-clear's `/clear` is queued. The dashboard shows it idle. Sleep is safer: it also checks the transcript, sub-agents and running processes. | `busy-readings.test.ts`, `working.test.ts`, `claude-code-screens.test.ts` |
| 3 | Transcript files | `lib/core/transcript.ts:5-19` (`<config>/projects/<cwd with non-alphanumerics as ->/<id>.jsonl`), `auth-health.ts:25` (`type`, `timestamp`, `uuid`, `error`, `isApiErrorMessage`, `message.content`, `message.usage`), `inject.ts:121` | That path and those fields | **Silent.** A signed-out or out-of-plan agent is "unknown", so no alert. Usage and costs are blank. Idle timers stop counting turns. Typed messages get "not sure it arrived" notices. | `transcript*.test.ts`, `auth-health.test.ts` |
| 4 | The input box (paste here?) | `prompt-detect.ts:153-230`: two `─` rules round one `❯` line, a dim (SGR 2) placeholder, ≤ 6 footer lines; `inject.ts` `boxHolds` `[Pasted text #N +M lines]`, `↑ N more` on the rule of a box that scrolls | That drawing | **Loud, fails closed.** No box means nothing is typed (row 1). Every schedule, typed message, reconcile prompt, idle `/clear`, slash command and restart after an update is held with "not at its input box"; schedules are kept (one pending run per schedule, run with their original time once the box is back; dropped only if the agent is off or the schedule removed), restarts after an update given up after 6 hours. Schedules or idle-clear held for no box for 5 minutes on a still screen with no turn tell the owner once per agent and Claude Code version, with the version and the screen's last lines (and one alert for all agents when two or more are held, still, for 10 minutes: the screen may have changed; Home shows the held schedules), and the agent's page says it (`screen/no-input-box.ts`, `no-input-box.test.ts`). If the dim placeholder is drawn another way, an empty box reads as a draft: the same, but not told. After 2 minutes the dashboard says "stuck: slow". If a paste marker changes, a pasted message is left unsent in the box and later ones refuse. A schedule or the save prompt whose Enter was swallowed gets it again each minute, only while the box holds exactly that text; after 10 minutes the owner is told once (`screen/unsent.ts`, `unsent-prompt.test.ts`). | `prompt-detect.test.ts`, `inject-typing*.test.ts`, `claude-code-screens.test.ts` |
| 5 | Questions at launch | `screen/startup-prompts.ts:37` ("WARNING: Loading development channels", "I am using this for local development"); `screen/trust-dialog.ts:11-13` ("Yes, I trust this folder", "Accessing workspace"); `session/readiness.ts` (bypass, theme, login, `.mcp.json`) | Those words and a `❯` cursor | **Loud, every agent stuck.** Nothing is pressed. The watchdog alerts "waiting on a question", and the dashboard says stuck. After an update, every agent waits for a person. | `trust-dialog.test.ts`, `bot-readiness.test.ts`, `startup-prompt-late.test.ts`, `claude-code-screens.test.ts` |
| 6 | Signed out / out of plan on screen | `session/readiness.ts`, `screen/first-run.ts` (also ends the channels check early), `instances/stall-watchdog.ts:26`, `ai-setup/sign-in.ts:22`, `claude-oneshot.ts:81` | "Not logged in · Please run /login", "Select login method" | **Wrong label.** It says "stuck: slow" or "a question" instead of "sign in". The transcript check (row 3) still alerts after the first failed turn. A clone at a reworded login screen is not failed at once. | `bot-readiness.test.ts`, `clone-jobs.test.ts`, `claude-code-screens.test.ts` |
| 7 | Message channels (research preview) | `notifications/claude/channel`, `…/channel/permission(_request)` in `channels/`; `src/channels/health.ts:243` | Claude Code acts on these notifications | **Likely silent (not verified).** The health check only sees that the channel server started, not that a message was taken. | `channel-health.test.ts`, `inject.test.ts` |
| 8 | Work still running in the background | `pane-free.ts:22` ("1 background task", "2 shells", …) | Those footer words | **Silent.** A restart after an update can stop a background job. Sleep also looks at processes. | `claude-code-screens.test.ts` |
| 9 | Command-line flags | `--dangerously-skip-permissions`, `--dangerously-load-development-channels`, `--channels`, `--settings`, `--mcp-config`, `--strict-mcp-config`, `--permission-mode`, `--plugin-dir`, `--no-chrome`, `--model`, `-p --output-format`, `--version`, `claude auth login` | Accepted, same meaning | **Usually loud:** Claude Code exits, the agent keeps exiting, and the dashboard quotes its words. **Silent** if a flag is kept but its meaning changes. This already happened once: split channel flags dropped one list (`watchdog.ts:310`). | `bot-readiness.test.ts` (exits); flags themselves: not checked |
| 10 | Settings files | `.claude.json`: `hasCompletedOnboarding`, `theme`, `projects[dir].hasTrustDialogAccepted` (`provider.ts:334-338`), `enabledMcpServers` / `disabledMcpjsonServers` (`mcp-project-allowlist.ts`); `settings.json` `hooks` shape, `disableAllHooks` | Those keys | **Loud:** the launch questions come back (row 5). | `provider.test.ts`, `mcp-project-allowlist.test.ts` |
| 11 | Hooks (only for agents on another model provider) | `provider.ts:344`: `UserPromptSubmit`, `Stop`, `StopFailure` | Those names, fired once per turn | **Slow, not wrong.** A turn is never closed by hook. `turnSeemsOver` ends it after a still screen (20 s) or at most 30 minutes, so messages wait. | `reply-fallback.test.ts` |
| 12 | Plan meter | `plan-limits.ts:22` (`/api/oauth/usage`, beta header `oauth-2025-04-20`), the credentials file or keychain | That endpoint | **Loud:** the meter says unknown. | `plan-limits.test.ts` |
| 12a | Plan meter of an added Claude account | `ai-setup/claude-account-meter.ts`: `claude -p` with stream-json input, control requests `initialize` and `get_usage` (experimental); `claude auth status` for `loggedIn` and `subscriptionType` | Those requests and fields | **Loud:** the card says what is left is not known. | `claude-accounts.test.ts` (a stand-in, not a real Claude Code) |
| 13 | Feedback survey, Chrome offer, `mcp-logs` folder | `prompt-detect.ts:47,58`; `mcp-logs.ts` | Those words, that path | **Small:** the survey or the offer reads as a question (nothing typed), and a diagnostic hint is missing. | `browser-connect-prompt.test.ts`, `claude-code-screens.test.ts` |

How sure: rows 1 to 6 and 8 are read in code and pinned by the new test. Row 1's holding is run
end to end against a stand-in `tmux` (`type-only-at-input-box.test.ts`), not a real one. Row 7's "silent" is
inferred, not run. Row 9's "loud" assumes Claude Code exits on an unknown flag.

## A safer signal for the top five?

1. **A question is open.** Done for typing: idle-clear, restart-after-update, the restart queue,
   slash commands, unfollowed schedules and the reconcile prompt all need the empty input box
   (`paneTypable` / `inputBox`), which asks "is the box there?", not "is this a question I know?".
   What is left is row 4: if Claude Code redraws the box, all of them hold, loudly. Agents with
   the web channel already get tool questions as structured events (row 7). Claude Code's
   `Notification` hook (and, I believe, a `PermissionRequest` hook) would say it outright. Not
   checked here.
2. **On a turn.** Yes: the `UserPromptSubmit` and `Stop`/`StopFailure` hooks. `turn.ts` already
   keeps a turn open and closed from them, but only for provider agents (row 11). An interrupted
   turn fires no hook, so the screen stays the fallback.
3. **Transcripts.** Yes, for the path: every hook's input carries `transcript_path` and
   `session_id`, so the folder name need not be guessed. The record fields have no other source.
4. **The input box.** No hook says "the box is empty". `Stop` says the turn ended, but not that
   nobody has typed in the box since. The screen stays needed here.
5. **Launch questions.** Partly. Seeding `.claude.json` (row 10) stops the theme and trust
   questions from coming at all. I know no setting for the development-channels question.
   `SessionStart` might show that a launch got past them. Not checked.

## Proposed (not built): notice an unfamiliar screen at run time

**The check.** Once a minute, the watchdog already captures each agent's pane. Classify it into
the known shapes: input box (`ready`/`draft`), on a turn, a known question, a known launch screen,
login. If **no** shape matches for 3 captures in a row (3 minutes), and the screen did not change
in that time, the screen is "unfamiliar".

**Avoiding false alarms.**
- Only a still screen counts: Claude Code redraws while it works.
- No alarm in the first 2 minutes after a launch.
- No alarm while a person has the terminal open (`sessionClients > 0`).
- One alert per Claude Code version and agent, kept on disk like the channel alert latch.
- Also alert on the other direction: the transcript shows a turn ending (or a `Stop` hook ran),
  yet the screen still reads "on a turn" for 5 minutes.

**What it does.** Tell the operator once, with the version, whether it changed since the last
healthy launch (`describeDrift` exists), and the last 10 lines of the screen. It never presses a
key. (Typing already stops on such a screen: it has no input box, row 1.)

## Is there a tested-version range today?

Yes, a loose one: `TESTED_CLAUDE = '2.1.333'` and `MIN_CLAUDE = '2.1.80'`
(`lib/claude/claude-version.ts:22-23`, also in `docs/INSTALL.md`). Only the machine check uses
them (`machine-check.ts:151`): below the minimum fails, and older than the tested version warns.
**Newer** than the tested version says nothing, and that is the case an auto-update creates. The
watchdog also records the last version whose channels came up, and blames a version change when
the channels fail (`watchdog.ts:296,328`). Nothing compares screens with the version.
