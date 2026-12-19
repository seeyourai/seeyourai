// `seeyourai internal note-picks <agent>`: what the note picker (lib/bot/note-picker.ts) wrote down.
// Internal: not in the main help.

import { join } from 'node:path'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { BOT_NAME_RE } from '../lib/bot/bot-name.ts'
import { readMonthUsd, readPickLog, readToday, summarize, type PickSummary } from '../lib/bot/note-picker.ts'

const WAY_NAMES = { api: 'API (key file, billed)', claude: 'Claude Code (the plan, no bill)', ollama: 'Ollama (own computer)' } as const
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export function formatSummary(s: PickSummary): string {
  const t = s.today
  const todayLine = t && (t.calls || t.busy || t.firstLoads)
    ? [`Today, ways with no bill: ${plural(t.calls, 'call')}${t.busy ? `, ${plural(t.busy, 'message')} skipped while a call ran` : ''}${t.firstLoads ? `, ${plural(t.firstLoads, 'model load')}` : ''}`]
    : []
  if (!s.total) return [`No picks written down yet. This month's cost: $${s.monthUsd.toFixed(4)}`, ...todayLine].join('\n')
  const pct = (n: number) => `${Math.round((n / s.total) * 100)}%`
  const out = [
    `${s.total} message${s.total === 1 ? '' : 's'} looked at; picked nothing for ${s.empty} (${pct(s.empty)})`,
    ...(s.shown || s.late ? [`Shown to the agent with the message: ${plural(s.shown, 'message')}; came too late to go with it: ${plural(s.late, 'pick')}`] : []),
    s.repeatedNotes.length ? `Picked more than once: ${s.repeatedNotes.map(r => `${r.name} x${r.count}`).join(', ')}` : 'No note was picked more than once',
    `This month's cost: $${s.monthUsd.toFixed(4)}`,
    ...todayLine,
    '',
    'By way (picks, median time):',
    ...s.byWay.map(w => `  ${WAY_NAMES[w.via]}: ${w.count}, median ${w.medianMs}ms`
      + (w.usdEstimate ? `, about $${w.usdEstimate.toFixed(4)} on the API (an estimate, not billed)` : '')
      + (w.firstLoads ? `, ${plural(w.firstLoads, 'model load')} (not in the median)` : '')),
    '',
    'Last picks (time, way, message, notes, already picked this session, ms, $):',
    ...s.last.map(l => `${l.ts}  ${l.via ?? 'api'}  ${l.id}  ${l.picked.length ? l.picked.join(', ') : '(none)'}  repeat ${l.repeated}  ${l.ms}ms  $${l.usd.toFixed(5)}`
      + (l.usdEstimate !== undefined ? ` (estimate $${l.usdEstimate.toFixed(5)})` : '')
      + (l.shown?.length ? `  shown: ${l.shown.join(', ')}` : '')
      + (l.late ? '  late' : '')),
  ]
  return out.join('\n')
}

export async function cmdNotePicks(args: string[], seeyouraiHome: string, botsDir: string, die: (m: string) => never): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai internal note-picks <agent>')
  if (!BOT_NAME_RE.test(name)) die(`'${name}' is not an agent name`)
  const envFile = Bun.file(join(botsDir, `${name}.env`))
  if (!(await envFile.exists())) die(`unknown agent '${name}'`)
  const botDir = declaredBotDir(seeyouraiHome, name, parseEnvFile(await envFile.text()))
  console.log(formatSummary(summarize(readPickLog(botDir), readMonthUsd(botDir), 10, readToday(botDir))))
}
