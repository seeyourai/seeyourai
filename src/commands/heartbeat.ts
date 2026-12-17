// Puts the heartbeat schedule (lib/bot/heartbeat.ts) into an agent's folder, and reads what `auto` needs:
// how many messages the owner sent in the last 7 days. Called at each launch and by the tick.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { listSegmentsSync } from '../lib/core/segments.ts'
import { HEARTBEAT_KEY, HEARTBEAT_NAME, heartbeatAction, heartbeatCron, heartbeatMinute, heartbeatText, planHeartbeat, type HeartbeatPlan } from '../lib/bot/heartbeat.ts'
import { threadsDir } from './chat.ts'

const WEEK_MS = 7 * 24 * 3600_000

/** The owner's messages to this agent in its web chat threads since `sinceMs`. */
export function ownerMessageCount(home: string, bot: string, sinceMs: number): number {
  let dir: string
  let names: string[]
  try {
    dir = threadsDir(home, bot)
    names = [...new Set(readdirSync(dir).filter(f => f.endsWith('.jsonl') || f.endsWith('.archive')).map(f => `${f.replace(/\.(jsonl|archive)$/, '')}.jsonl`))]
  } catch {
    return 0
  }
  let n = 0
  for (const name of names) {
    for (const file of listSegmentsSync(join(dir, name))) {
      let text: string
      try {
        if (statSync(file).mtimeMs < sinceMs) continue
        text = readFileSync(file, 'utf8')
      } catch { continue }
      for (const line of text.split('\n')) {
        if (!line.includes('"in"')) continue
        try {
          const rec = JSON.parse(line) as { direction?: string; ts?: string; kind?: string }
          const ts = rec.ts ? Date.parse(rec.ts) : NaN
          if (rec.direction === 'in' && Number.isFinite(ts) && ts >= sinceMs) n++
        } catch { /* a cut or other line */ }
      }
    }
  }
  return n
}

const cachePath = (ctx: Pick<BotContext, 'stateDir'>) => join(ctx.stateDir, 'heartbeat-auto.json')
const dayOf = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`

/**
 * What the heartbeat is for this agent. `auto` counts once a day (the answer is kept in the agent's state folder),
 * so the cron changes at most daily; a fixed setting needs no count.
 */
export function heartbeatPlanFor(ctx: Pick<BotContext, 'raw' | 'stateDir' | 'seeyouraiHome' | 'botName'>, now = new Date(), count = ownerMessageCount): HeartbeatPlan {
  const value = ctx.raw[HEARTBEAT_KEY]
  const fixed = planHeartbeat(value, 0)
  if (fixed.setting !== 'auto') return fixed
  try {
    const c = JSON.parse(readFileSync(cachePath(ctx), 'utf8')) as { day?: string; count?: number }
    if (c.day === dayOf(now) && typeof c.count === 'number') return planHeartbeat(value, c.count)
  } catch { /* no cache yet */ }
  const n = count(ctx.seeyouraiHome, ctx.botName, now.getTime() - WEEK_MS)
  try {
    mkdirSync(ctx.stateDir, { recursive: true })
    writeFileSync(cachePath(ctx), JSON.stringify({ day: dayOf(now), count: n }))
  } catch { /* counted again next time */ }
  return planHeartbeat(value, n)
}

/**
 * Write, change or remove `schedules/heartbeat.md`. Only a file we wrote (it has our marker) is ever changed,
 * and only when its cron differs. Returns what was done. A locked-down agent or one on a local model gets none.
 */
export async function provisionHeartbeat(ctx: BotContext, now = new Date(), count = ownerMessageCount): Promise<'write' | 'remove' | 'keep'> {
  if (ctx.restricted || ctx.provider) return 'keep'
  const file = join(ctx.schedulesDir, `${HEARTBEAT_NAME}.md`)
  const existing = existsSync(file) ? await readFile(file, 'utf8') : null
  const plan = heartbeatPlanFor(ctx, now, count)
  const cron = plan.cadence ? heartbeatCron(plan.cadence, heartbeatMinute(ctx.botName)) : null
  const action = heartbeatAction(existing, cron)
  if (action === 'write' && cron) {
    await mkdir(ctx.schedulesDir, { recursive: true })
    await writeFileAtomic(file, heartbeatText(cron))
  } else if (action === 'remove') {
    await unlink(file).catch(() => {})
  }
  return action
}
