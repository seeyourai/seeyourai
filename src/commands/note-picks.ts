// `seeyourai internal note-picks <agent>`: what the note picker (lib/bot/note-picker.ts) wrote down.
// Internal: not in the main help.

import { join } from 'node:path'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { BOT_NAME_RE } from '../lib/bot/bot-name.ts'
import { readMonthUsd, readPickLog, summarize, type PickSummary } from '../lib/bot/note-picker.ts'

export function formatSummary(s: PickSummary): string {
  if (!s.total) return `No picks written down yet. This month's cost: $${s.monthUsd.toFixed(4)}`
  const pct = (n: number) => `${Math.round((n / s.total) * 100)}%`
  const out = [
    `${s.total} message${s.total === 1 ? '' : 's'} looked at; picked nothing for ${s.empty} (${pct(s.empty)})`,
    s.repeatedNotes.length ? `Picked more than once: ${s.repeatedNotes.map(r => `${r.name} x${r.count}`).join(', ')}` : 'No note was picked more than once',
    `This month's cost: $${s.monthUsd.toFixed(4)}`,
    '',
    'Last picks (time, message, notes, already picked this session, ms, $):',
    ...s.last.map(l => `${l.ts}  ${l.id}  ${l.picked.length ? l.picked.join(', ') : '(none)'}  repeat ${l.repeated}  ${l.ms}ms  $${l.usd.toFixed(5)}`),
  ]
  return out.join('\n')
}

export async function cmdNotePicks(args: string[], seeyouraiHome: string, botsDir: string, die: (m: string) => never): Promise<void> {
  const name = args[0] ?? die('usage: seeyourai internal note-picks <agent>')
  if (!BOT_NAME_RE.test(name)) die(`'${name}' is not an agent name`)
  const envFile = Bun.file(join(botsDir, `${name}.env`))
  if (!(await envFile.exists())) die(`unknown agent '${name}'`)
  const botDir = declaredBotDir(seeyouraiHome, name, parseEnvFile(await envFile.text()))
  console.log(formatSummary(summarize(readPickLog(botDir), readMonthUsd(botDir))))
}
