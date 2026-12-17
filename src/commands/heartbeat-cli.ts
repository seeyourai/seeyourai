// `seeyourai heartbeat`: an agent owns its heartbeat like a calendar.
//   show                                      the setting, how often, why, the agenda and the next beats
//   agenda add "HH:MM[-HH:MM]" [--days D] "text"   a line in schedules/heartbeat-agenda.md (D: weekdays, weekends, mon,tue,...)
//   agenda remove <n>                         take entry n (as `show` numbers them) out
//   every off|1h|2h|4h|6h|auto               the agent's own HEARTBEAT setting
// Changes act on the agent whose session or folder this is; only `show` takes --bot. Never another agent's.

import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { HEARTBEAT_KEY, HEARTBEAT_SETTINGS, heartbeatError } from '../lib/bot/heartbeat.ts'
import { AGENDA_NAME, addAgendaLine, parseDays, removeAgendaEntry } from '../lib/bot/heartbeat-agenda.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { boardBot, CliError, type BoardCliDeps } from './board-cli.ts'
import { configSet } from './bots.ts'
import { heartbeatView } from './heartbeat.ts'

export type HeartbeatCliDeps = Pick<BoardCliDeps, 'home' | 'env' | 'cwd' | 'now'>

const USAGE = 'usage: seeyourai heartbeat show | agenda add "HH:MM[-HH:MM]" [--days weekdays|weekends|mon,tue,...] "text" | agenda remove <n> | every off|1h|2h|4h|6h|auto'

/** Splits `--bot X` / `--days X` out of the words. */
function takeFlag(args: string[], flag: string): { value?: string; rest: string[] } {
  const i = args.indexOf(`--${flag}`)
  if (i < 0) return { rest: args }
  const v = args[i + 1]
  if (v === undefined) throw new CliError(`--${flag} needs a value`)
  return { value: v, rest: [...args.slice(0, i), ...args.slice(i + 2)] }
}

function rawOf(home: string, name: string): Record<string, string> {
  try { return parseEnvFile(readFileSync(botEnvPath(botsDirOf(home), name), 'utf8')) as Record<string, string> } catch { return {} }
}

export async function runHeartbeat(args: string[], d: HeartbeatCliDeps): Promise<{ text: string; code: number }> {
  try {
    const bot = takeFlag(args, 'bot')
    const [verb, ...more] = bot.rest
    if (verb === 'show') {
      const b = await boardBot(bot.value, d)
      const raw = rawOf(d.home, b.name)
      const v = heartbeatView(d.home, b.name, declaredBotDir(d.home, b.name, raw) || b.dir, raw, d.now())
      const lines = [
        `Heartbeat for ${b.name}: ${v.setting}${v.cadence ? ` (${v.cadence})` : ''}`,
        v.why,
        ...(v.ownFile ? ['schedules/heartbeat.md is your own file, so the setting and agenda do not change its beats.'] : []),
        '',
        v.agenda.length ? 'Agenda (times are this computer\'s local time):' : 'Agenda: empty. Add a line with: seeyourai heartbeat agenda add "07:00" "Morning kickoff"',
        ...v.agenda.map((a, i) => `  ${i + 1}. ${a}`),
        ...v.warnings.map(w => `warning: ${w}`),
        '',
        v.next.length ? `Next beats: ${v.next.join(', ')}` : 'Next beats: none',
      ]
      return { text: lines.join('\n'), code: 0 }
    }
    if (bot.value) throw new CliError('--bot works only with show: you change your own heartbeat, not another agent\'s')
    const b = await boardBot(undefined, d)
    const file = join(b.dir, 'schedules', `${AGENDA_NAME}.md`)
    const read = () => { try { return readFileSync(file, 'utf8') } catch { return '' } }
    const write = async (t: string) => { mkdirSync(join(b.dir, 'schedules'), { recursive: true }); await writeFileAtomic(file, t) }
    if (verb === 'every') {
      const v = more[0]
      if (!v || more.length > 1) throw new CliError(`usage: seeyourai heartbeat every ${HEARTBEAT_SETTINGS.join('|')}`)
      const bad = heartbeatError(v)
      if (bad) throw new CliError(bad)
      await configSet(botsDirOf(d.home), b.name, HEARTBEAT_KEY, v.trim().toLowerCase())
      return { text: `${b.name}: heartbeat is now ${v.trim().toLowerCase()} (the schedule follows at the next tick)`, code: 0 }
    }
    if (verb === 'agenda' && more[0] === 'add') {
      const days = takeFlag(more.slice(1), 'days')
      const [time, ...words] = days.rest
      if (!time || !words.length) throw new CliError('usage: seeyourai heartbeat agenda add "HH:MM[-HH:MM]" [--days weekdays|weekends|mon,tue,...] "text"')
      const set = days.value === undefined ? null : parseDays(days.value)
      if (days.value !== undefined && !set) throw new CliError(`--days: "${days.value}" is not weekdays, weekends, daily or a list like mon,wed,fri`)
      await write(addAgendaLine(read(), time, set, words.join(' ')))
      return { text: `added to schedules/${AGENDA_NAME}.md (the beat for it is scheduled at the next tick)`, code: 0 }
    }
    if (verb === 'agenda' && more[0] === 'remove') {
      const n = Number(more[1])
      if (!Number.isInteger(n) || n < 1) throw new CliError('usage: seeyourai heartbeat agenda remove <n> (n as `heartbeat show` numbers them)')
      const r = removeAgendaEntry(read(), n)
      if (!r) throw new CliError(`no agenda entry ${n}`)
      await write(r.text)
      return { text: `removed entry ${n}`, code: 0 }
    }
    throw new CliError(USAGE)
  } catch (e) {
    if (e instanceof CliError || e instanceof Error) return { text: e.message, code: 1 }
    throw e
  }
}
