// CALL SPEED, KEPT: how fast each Live turn was answered (packages/talk-sdk call-speed.ts), one
// small append-only file per bot on the host the call ran on, so a release can be compared with
// the one before it. The page posts a turn when it is over (POST /api/voice/speed); the host adds
// when, and its own version.
//
//   $SEEYOURAI_HOME/call-speed/<bot>.jsonl    one turn a line, oldest first
//
// BOUNDED: once the file is past MAX_BYTES it is rewritten with its newest KEEP_LINES lines (a turn
// is ~250 bytes, so a few thousand turns at most). Nothing in it is private: times, a chat line's
// id, a version and where the call ran. A line that does not parse is skipped, never fatal.

import { appendFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { STAGES, type KeptSpeed, type SpeedRecord, type Stage } from '../../../packages/talk-sdk/src/browser/call-speed.ts'

export { speedReport, type KeptSpeed, type SpeedReport } from '../../../packages/talk-sdk/src/browser/call-speed.ts'

/** The file is cut back to KEEP_LINES once it is past this. */
export const MAX_BYTES = 512 * 1024
export const KEEP_LINES = 1000
/** A stage or total longer than this is not a measurement (a page left open): not kept. */
export const MAX_MS = 10 * 60_000


/** A bot's name as a file name: `<bot>` or `<bot>@<host>`, nothing that could leave the folder. */
export const SPEED_BOT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(@[A-Za-z0-9][A-Za-z0-9.-]{0,252})?$/

export function speedFile(home: string, bot: string): string {
  if (!SPEED_BOT.test(bot)) throw new Error(`not an agent name: '${bot}'`)
  return join(home, 'call-speed', `${bot}.jsonl`)
}

const ms = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= MAX_MS ? Math.round(x) : null)

/** What a page sent, made safe to keep; null when it is not a turn at all. */
export function cleanSpeed(raw: unknown): SpeedRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const st = (r.stages && typeof r.stages === 'object' ? r.stages : {}) as Record<string, unknown>
  const stages = Object.fromEntries(STAGES.map(s => [s, ms(st[s])])) as Record<Stage, number | null>
  const totalMs = ms(r.totalMs), heardMs = ms(r.heardMs)
  // Nothing measured: nothing to keep.
  if (totalMs === null && heardMs === null && STAGES.every(s => stages[s] === null)) return null
  const replyId = typeof r.replyId === 'string' && /^[A-Za-z0-9._:-]{1,120}$/.test(r.replyId) ? r.replyId : null
  return { totalMs, heardMs, stages, replyId, surface: r.surface === 'app-call' ? 'app-call' : 'browser' }
}

/** Keep one turn; cut the file back if it has grown past MAX_BYTES. */
export async function appendSpeed(file: string, rec: SpeedRecord, at: { ts: string; v: string }, o: { maxBytes?: number; keepLines?: number } = {}): Promise<void> {
  const maxBytes = o.maxBytes ?? MAX_BYTES, keep = o.keepLines ?? KEEP_LINES
  await mkdir(join(file, '..'), { recursive: true })
  const kept: KeptSpeed = { ts: at.ts, v: at.v, ...rec }
  await appendFile(file, JSON.stringify(kept) + '\n')
  const size = (await stat(file)).size
  if (size <= maxBytes) return
  const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean)
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, lines.slice(-keep).join('\n') + '\n')
  await rename(tmp, file)
}

/** The kept turns, oldest first (none when there is no file). */
export async function readSpeeds(file: string): Promise<KeptSpeed[]> {
  let text: string
  try { text = await readFile(file, 'utf8') } catch { return [] }
  const out: KeptSpeed[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const raw = JSON.parse(line) as Record<string, unknown>
      const rec = cleanSpeed(raw)
      if (rec && typeof raw.ts === 'string' && typeof raw.v === 'string') out.push({ ts: raw.ts, v: raw.v, ...rec })
    } catch { /* a torn line: skipped */ }
  }
  return out
}
