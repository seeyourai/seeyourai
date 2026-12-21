// `seeyourai schedule|schedules`: what runs on its own (a schedule is a file in an agent's schedules/ folder).

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { parseArgs } from '../lib/core/args.ts'
import { makeLogger } from '../lib/core/log.ts'
import { hasSession } from '../lib/system/tmux.ts'
import { addScheduleCommand, removeScheduleCommand } from './add.ts'
import { gatherScheduleChecks, formatScheduleChecksText, gatherSchedules } from './list.ts'
import { isPlainName } from './detail.ts'
import { parseWhen, whenTimeoutSec } from './file.ts'
import { checkApprovalStatus, recordCheckDecision } from './check-approval.ts'
import { formatSchedulesText } from './view.ts'
import { runSchedule } from './run.ts'
import { alertsSent } from './channel.ts'
import { setScheduleDelivery } from './delivery.ts'
import { askOnce } from '../cli/prompt.ts'
import { BOTS_DIR, die, resolveBot, SEEYOURAI_HOME, SELF_HARNESS } from '../cli/context.ts'
import type { Command } from '../cli/command.ts'

/** What `schedule` does (its words and help: ./commands.ts). */
export const schedule: Command['run'] = cmdSchedule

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

/** What `schedules` does (its words and help: ./commands.ts). */
export const schedules: Command['run'] = cmdSchedules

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
