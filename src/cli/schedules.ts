// `seeyourai schedule|schedules|journal|tick|background`: what runs on its own, and the
// machine tick that runs it.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { parseArgs } from '../lib/core/args.ts'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { makeLogger } from '../lib/core/log.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { declaredBotDir, resolveBotContext, type BotContext } from '../lib/bot/config.ts'
import { claudeOneshot, killOneshotsOnExit } from '../lib/claude/claude-oneshot.ts'
import { BOT_NAME_RE } from '../lib/bot/bot-name.ts'
import { runSchedule } from '../commands/run-schedule.ts'
import { alertsSent } from '../commands/schedule-channel.ts'
import { setScheduleDelivery } from '../commands/schedule-delivery.ts'
import { autosync } from '../commands/sync.ts'
import { tickAll } from '../commands/tick.ts'
import { journalCommand, journalTokenPath, journalWorker, type JournalRunDeps } from '../commands/talk-journal.ts'
import { registerTick } from '../commands/register-cron.ts'
import { opsAlert, checkTickLiveness, stampTick } from '../commands/ops-alert.ts'
import { addScheduleCommand, removeScheduleCommand } from '../commands/schedule-add.ts'
import { gatherScheduleChecks, formatScheduleChecksText, gatherSchedules } from '../commands/schedules.ts'
import { isPlainName } from '../lib/bot/schedule-detail.ts'
import { parseWhen, whenTimeoutSec } from '../lib/bot/schedule-file.ts'
import { checkApprovalStatus, recordCheckDecision } from '../lib/bot/schedule-check-approval.ts'
import { formatSchedulesText } from '../lib/bot/schedule-view.ts'
import { askOnce } from './prompt.ts'
import { BOTS_DIR, WATCHDOG_COMMAND, die, pathIsDir, resolveBot, SEEYOURAI_HOME, SELF_HARNESS, SELF_RUN, SELF_SCRIPT, SELF_SHELL } from './context.ts'
import type { Command } from './command.ts'

const schedule: Command = {
  name: 'schedule',
  help: [
    '  seeyourai schedule <agent> <name>               [this agent\'s folder] run one schedule now',
    '  seeyourai schedule approve <agent> <name> [--yes]   [whole computer] approve a schedule\'s when: check command',
    '  seeyourai schedule checks [--bots-dir DIR] [--json]   [whole computer] list pending and approved when: checks',
  ],
  run: cmdSchedule,
}

async function cmdSchedule(args: string[]): Promise<void> {
  if (args[0] === 'checks') {
    const { values, bools } = parseArgs(args.slice(1), { valueFlags: ['bots-dir'], boolFlags: ['json'] })
    const checks = await gatherScheduleChecks({ botsDir: values['bots-dir'], seeyouraiHome: SEEYOURAI_HOME, includeDeclared: true, hasSession })
    if (bools.json) process.stdout.write(JSON.stringify(checks, null, 2) + '\n')
    else process.stdout.write(formatScheduleChecksText(checks))
    return
  }
  if (args[0] === 'approve') {
    // An agent runs as the owner, so it could approve its own check from its shell. The harness sets BOT_NAME in
    // every agent session: refuse there, so approving stays a person at their own terminal or the dashboard.
    if (process.env.BOT_NAME || process.env.CLAUDECODE) die('approve a check from your own terminal or the dashboard, not from inside an agent session')
    const { positionals, bools } = parseArgs(args.slice(1), { boolFlags: ['yes'] })
    const [agent, name] = positionals
    if (!agent || !name || !isPlainName(name)) die('usage: seeyourai schedule approve <agent> <schedule> [--yes]')
    const ctx = await resolveBot(agent)
    const file = join(ctx.schedulesDir, `${name}.md`)
    if (!existsSync(file)) die(`no schedule file: ${file}`)
    const text = readFileSync(file, 'utf8')
    const command = parseWhen(text)
    if (!command) die(`${agent}/${name} has no when: check`)
    const timeoutSec = whenTimeoutSec(text)
    const status = checkApprovalStatus(SEEYOURAI_HOME, ctx.botName, name, command, timeoutSec)
    process.stdout.write(`${ctx.botName}/${name} (${status})\n  command: ${command}\n  timeout: ${timeoutSec}s\n`)
    if (!bools.yes) {
      const answer = (await askOnce('Approve this check? [y/N] ').catch(() => '')).trim().toLowerCase()
      if (answer !== 'y' && answer !== 'yes') {
        process.stdout.write('Not approved.\n')
        return
      }
    }
    const entry = recordCheckDecision(SEEYOURAI_HOME, { agent: ctx.botName, schedule: name, command, timeoutSec, decision: 'approved' })
    process.stdout.write(`Approved ${ctx.botName}/${name} (${entry.hash.slice(0, 12)}).\n`)
    return
  }
  if (args.length < 2) die('usage: seeyourai schedule <agent> <name>')
  const ctx = await resolveBot(args[0]!)
  const file = join(ctx.schedulesDir, `${args[1]}.md`)
  if (!existsSync(file)) die(`no schedule file: ${file}`)
  const log = makeLogger(ctx.logFile, true)
  await runSchedule(ctx, args[1]!, log)
  await alertsSent()
}

const schedules: Command = {
  name: 'schedules',
  help: [
    "  seeyourai schedules [--bots-dir DIR] [--json]   [whole computer] list every agent's cron schedules, and the last run of those that are followed",
    '  seeyourai schedules add <agent> (<name> | --title T) (--cron "M H D Mo W" [--starts D] [--ends D|"D HH:MM"] [--count N] | --at "YYYY-MM-DD HH:MM" | --repeat "FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00" [--starts D] [--ends D|"D HH:MM"] [--count N]) [--until HH:MM | --duration 2h] --prompt P   [this agent\'s folder] make a schedule (a file in the agent\'s schedules/); refuses a taken name',
    '  seeyourai schedules remove <agent> <name>   [this agent\'s folder] move a schedule to schedules/.trash/ (kept, not erased)',
    '  seeyourai schedules tracked <agent> on|off   [this agent\'s config] rewrites <agent>.env outside its folder; follow its typed schedules in its transcript (no restart needed)',
    '  seeyourai schedules channel <agent> on|off   [this agent\'s config] rewrites <agent>.env outside its folder and .mcp.json; send schedules by channel when idle and follow them; needs a restart',
    '     How schedules work: each schedule is schedules/<name>.md in the agent\'s folder with YAML frontmatter (name:,',
    '     cron: 5-field local wall-clock, optional enabled: false to pause, optional ack: required) and prompt body (<15 KB).',
    '     One machine-wide tick (seeyourai tick, every minute) injects due prompts into the running session (skipped if stopped).',
    '     Delivery modes (SCHEDULE_DELIVERY in <agent>.env): type (typed at once), tracked (typed when idle, followed; the default for an agent with a heartbeat),',
    '     channel (via scheduler MCP channel when idle, followed; needs a restart).',
  ],
  run: cmdSchedules,
}

async function cmdSchedules(args: string[]): Promise<void> {
  const verb = args[0]
  if (verb === 'channel' || verb === 'tracked') {
    const { positionals } = parseArgs(args.slice(1), {})
    const [bot, to, ...more] = positionals
    if (!bot || (to !== 'on' && to !== 'off') || more.length) die(`usage: seeyourai schedules ${verb} <agent> on|off`)
    const lines = await setScheduleDelivery(BOTS_DIR, bot, to === 'on' ? verb : 'type', SELF_HARNESS).catch(e => die(e instanceof Error ? e.message : String(e)))
    process.stdout.write(lines.join('\n') + '\n')
    return
  }
  if (verb === 'add' || verb === 'remove') {
    const { positionals, values } = parseArgs(args.slice(1), { valueFlags: ['title', 'cron', 'at', 'repeat', 'starts', 'ends', 'count', 'until', 'duration', 'prompt'] })
    const bot = positionals[0]
    if (!bot) die(`usage: seeyourai schedules ${verb} <agent> ...`)
    const ctx = await resolveBot(bot)
    const line = verb === 'add'
      ? await addScheduleCommand(ctx.botDir, { ...values, name: positionals[1] }).catch(e => die(e instanceof Error ? e.message : String(e)))
      : await removeScheduleCommand(ctx.botDir, positionals[1] ?? die('usage: seeyourai schedules remove <agent> <name>')).catch(e => die(e instanceof Error ? e.message : String(e)))
    process.stdout.write(line + '\n')
    return
  }
  const { values, bools } = parseArgs(args, { valueFlags: ['bots-dir'], boolFlags: ['json'] })
  const data = await gatherSchedules({
    botsDir: values['bots-dir'],
    seeyouraiHome: SEEYOURAI_HOME,
    includeDeclared: true,
    hasSession,
  })
  if (bools.json) {
    process.stdout.write(JSON.stringify(data, null, 2) + '\n')
  } else {
    process.stdout.write(formatSchedulesText(data) + '\n')
  }
}

const journal: Command = {
  name: 'journal',
  startsDaemon: false,
  help: [
    '  seeyourai journal <agent> --consolidate [--dry-run]   [this agent\'s folder] gather what is new by topic, as the daily pass does',
    '  seeyourai journal <agent> --rebuild --since YYYY-MM-DD (--dry-run | --confirm-calls N)   [this agent\'s folder] archive the notes and write them again from the conversations',
    '  seeyourai journal <agent> [--dry-run] [--since YYYY-MM-DD] [--show]   [this agent\'s folder] gist notes of past conversations: run what is due / backfill / print',
  ],
  run: cmdJournal,
}

async function cmdJournal(args: string[]): Promise<void> {
  const { positionals, values, bools } = parseArgs(args, { valueFlags: ['since', 'confirm-calls'], boolFlags: ['dry-run', 'show', 'rebuild', 'consolidate'] })
  const name = positionals[0] ?? die('usage: seeyourai journal <agent> [--dry-run] [--since YYYY-MM-DD] [--show] [--consolidate [--dry-run]] [--rebuild --since YYYY-MM-DD (--dry-run | --confirm-calls N)]')
  const ctx = await journalContext(name)
  killOneshotsOnExit()
  const r = await journalCommand(ctx, makeLogger(ctx.logFile), journalDeps(ctx), { dryRun: bools['dry-run'], show: bools.show, since: values.since, rebuild: bools.rebuild, consolidate: bools.consolidate, confirmCalls: values['confirm-calls'] })
  process.stdout.write(r.text)
  if (!r.ok) process.exitCode = 1
}

// No clone and no harness pinning, unlike resolveBot(): this only reads a
// declaration that must already have a folder.
async function journalContext(name: string): Promise<BotContext> {
  if (!BOT_NAME_RE.test(name)) die(`'${name}' is not an agent name`)
  const botEnvPath = join(BOTS_DIR, `${name}.env`)
  if (!(await Bun.file(botEnvPath).exists())) die(`unknown agent '${name}' (no ${botEnvPath})`)
  const declared = parseEnvFile(await Bun.file(botEnvPath).text())
  const botDir = declaredBotDir(SEEYOURAI_HOME, name, declared)
  if (!(await pathIsDir(botDir))) die(`${name}: its folder does not exist yet: ${botDir}`)
  return resolveBotContext({ selfHarnessDir: SELF_HARNESS, botEnvPath, botNameOverride: name })
}

const journalDeps = (ctx: BotContext): JournalRunDeps => ({
  ask: claudeOneshot({ path: ctx.childEnv.PATH, tokenFile: journalTokenPath(SEEYOURAI_HOME) }),
  alert: m => opsAlert(SEEYOURAI_HOME, SELF_HARNESS, m, { dedupKey: `journal_${ctx.botName}` }),
})

export async function runJournalWorker(name: string): Promise<void> {
  const ctx = await journalContext(name)
  const log = makeLogger(ctx.logFile)
  killOneshotsOnExit()
  // Each call has its own timeout; this is for everything else. Exiting drops the
  // machine lock, and an unfinished conversation is simply done again.
  setTimeout(() => {
    void log(`journal(${name}): worker still running after 8 min — exiting`).finally(() => process.exit(1))
  }, 8 * 60_000).unref()
  try {
    await journalWorker(ctx, log, journalDeps(ctx))
  } catch (err) {
    await log(`journal(${name}): worker FAILED: ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}

// Detached (own session and process group) so launchd, which kills a job's group when it
// restarts the daemon, leaves it alone. systemd needs KillMode=process, or the worker
// stops with its claude and the conversation is redone.
export function spawnJournalWorker(bot: string): void {
  Bun.spawn([...SELF_RUN, 'internal', 'journal', bot], {
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
    detached: true,
  }).unref()
}

const tick: Command = {
  name: 'tick',
  unattended: true,
  help: ['  seeyourai tick                       [whole computer] machine tick (walk agents, fire due schedules)'],
  run: cmdTick,
}

async function cmdTick(): Promise<void> {
  // An update this tick starts must not wait for this tick's stamp. The tick's pid, not a flag: an agent started here
  // keeps the variable for its whole life, long after the tick ended.
  process.env.SEEYOURAI_IN_TICK = String(process.pid)
  if (!(await pathIsDir(BOTS_DIR))) return
  const log = makeLogger(join(SEEYOURAI_HOME, '.watchdog', 'tick.log'), false)
  // The background job is the fallback: while the daemon ticked in the last 90 s, only say it ran. That keeps
  // the two from firing the same minute twice and from running autosync, the plan meter and checks twice a minute.
  if (process.env.SEEYOURAI_TICK_SOURCE !== 'daemon') {
    const { daemonTickedWithin, stampTick } = await import('../commands/ops-alert.ts')
    if (daemonTickedWithin(SEEYOURAI_HOME, 90_000)) { await stampTick(SEEYOURAI_HOME, 'job').catch(() => {}); return }
  }
  // Alert if cron went silent since the last tick, so an outage is reported once ticks resume.
  await checkTickLiveness(SEEYOURAI_HOME, SELF_HARNESS, { log })
  try {
    await tickAll(SEEYOURAI_HOME, SELF_HARNESS, log, ctx => autosync(ctx, log), {
      // The plan meter's history, for burn rate and cost as a share of the plan.
      planMeter: async () => {
        const { recordPlanMeter } = await import('../commands/plan-meter-record.ts')
        const { shortHostName } = await import('../lib/system/system-info.ts')
        return recordPlanMeter({ home: SEEYOURAI_HOME, computer: shortHostName })
      },
      // An update asked agents to restart onto the new code when idle (lib/bot/restart-after-update.ts).
      restart: async ctx => {
        const { restartService, freshly } = await import('../commands/restart.ts')
        await restartService(ctx, { fresh: freshly(ctx, resolveBot), watchdogCommand: WATCHDOG_COMMAND }, makeLogger(ctx.logFile, false))
      },
    })
  } catch (err) {
    // Make a failing tick loud on the operator's channel, deduped so a per-minute failure alerts once per window.
    const msg = err instanceof Error ? err.message : String(err)
    await opsAlert(SEEYOURAI_HOME, SELF_HARNESS, `⚠️ seeyourai: cron tick FAILED — ${msg}`, {
      dedupKey: 'tick_fail',
      log,
    })
    throw err
  } finally {
    // Stamp even on failure: the gap check is about the runtime being alive.
    await stampTick(SEEYOURAI_HOME, process.env.SEEYOURAI_TICK_SOURCE === 'daemon' ? 'daemon' : 'job').catch(() => {})
  }
}

const installCron: Command = {
  name: 'background',
  aliases: ['install-cron'],
  // Writing a crontab line or a LaunchAgent needs no dashboard; the first tick starts it.
  startsDaemon: false,
  help: ['  seeyourai background on|status       [whole computer] turn background running on: schedules and updates (macOS: a LaunchAgent; Linux: a crontab line), or say what is ticking now; install-cron is the old name'],
  run: cmdInstallCron,
}

async function cmdInstallCron(args: string[]): Promise<void> {
  if (args[0] && args[0] !== 'on' && args[0] !== 'status') die('usage: seeyourai background on | status')
  if (args[0] === 'status') {
    const { tickedBy, lastTickAt, TICK_STALE_MS } = await import('../commands/ops-alert.ts')
    const by = tickedBy(SEEYOURAI_HOME)
    const legacy = by === null && lastTickAt(SEEYOURAI_HOME) !== null && Date.now() - lastTickAt(SEEYOURAI_HOME)! < TICK_STALE_MS
    const says = legacy ? 'ticking (which one is not recorded yet)'
      : by === 'both' ? 'ticking now: the dashboard daemon, with the background job as the fallback'
      : by === 'daemon' ? 'ticking now: the dashboard daemon only; the background job is not running (seeyourai background on)'
      : by === 'job' ? 'ticking now: the background job (the dashboard daemon is not running or not ticking)'
      : lastTickAt(SEEYOURAI_HOME) === null ? 'not ticking: it has never run, so schedules do not fire (seeyourai background on)' : 'not ticking: schedules are paused (seeyourai background on)'
    process.stdout.write(`Schedules need the dashboard daemon or the background job. ${says}\n`)
    return
  }
  // Use the stable launcher so the tick survives a dev-to-compiled swap.
  const tickBin = isCompiledPath(SELF_SCRIPT) ? SELF_SHELL : join(SELF_HARNESS, 'bin', 'seeyourai')
  // Not ticking although it is installed: load it again, its file being current is not enough.
  const { tickedBy } = await import('../commands/ops-alert.ts')
  const by = tickedBy(SEEYOURAI_HOME)
  process.stdout.write((await registerTick(tickBin, { reload: by !== 'job' && by !== 'both' }).catch(e => die(e instanceof Error ? e.message : String(e)))) + '\n')
}

export const scheduleCommands: Command[] = [schedule, schedules, journal, tick, installCron]
