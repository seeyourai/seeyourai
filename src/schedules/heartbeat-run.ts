// Puts the heartbeat schedule (schedules/heartbeat.ts) into an agent's folder, and reads what `auto` needs:
// how many messages the owner sent in the last 7 days. Called at each launch and by the tick.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { listSegmentsSync } from '../lib/core/segments.ts'
import { HEARTBEAT_KEY, HEARTBEAT_NAME, heartbeatAction, heartbeatMinute, heartbeatText, isManagedHeartbeat, parseHeartbeat, planHeartbeat, type HeartbeatPlan } from './heartbeat.ts'
import { triggerOf } from '../calendar/index.ts'
import { AGENDA_NAME, agendaFor, agendaPromptBlock, describeEntry, heartbeatCrons, parseAgenda } from './heartbeat-agenda.ts'
import { WEEKLY_INSIGHT_NAME, weeklyInsightAction, weeklyInsightCron, weeklyInsightText } from './weekly-insight.ts'
import { chatOf } from '../chat/index.ts'

const WEEK_MS = 7 * 24 * 3600_000

/** The owner's messages to this agent in its web chat threads since `sinceMs`. */
export function ownerMessageCount(home: string, bot: string, sinceMs: number): number {
  let dir: string
  let names: string[]
  try {
    dir = chatOf(home, bot).paths.threads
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

/** The agent's agenda entries; none when there is no file. */
export function readAgenda(schedulesDir: string) {
  try { return parseAgenda(readFileSync(join(schedulesDir, `${AGENDA_NAME}.md`), 'utf8')) } catch { return { entries: [], warnings: [] } }
}

/** The extra beats' files: `heartbeat-m30.md`, `heartbeat-m0-d1_2_3.md`. */
const EXTRA = /^heartbeat-m\d+(-d[\d_]+)?\.md$/

/** Is this schedule one of the heartbeat's own beats (heartbeat, or an agenda beat) that we wrote. */
export const isHeartbeatBeat = (name: string, text: string): boolean =>
  (name === HEARTBEAT_NAME || EXTRA.test(`${name}.md`)) && isManagedHeartbeat(text)

/** What goes above a heartbeat's instructions: what is on the calendar at `at`. '' for any other schedule. */
export function agendaPrefix(ctx: Pick<BotContext, 'schedulesDir'>, name: string, text: string, at: Date): string {
  if (!isHeartbeatBeat(name, text)) return ''
  return agendaPromptBlock(agendaFor(readAgenda(ctx.schedulesDir).entries, at))
}

/**
 * Write, change or remove `schedules/heartbeat.md` and the extra beats the agenda needs. Only a file we wrote
 * (it has our marker) is ever changed, and only when heartbeatAction says so. Returns what was done to `heartbeat.md`.
 * A locked-down agent or one on a local model gets none.
 */
export async function provisionHeartbeat(ctx: BotContext, now = new Date(), count = ownerMessageCount): Promise<'write' | 'remove' | 'keep'> {
  if (ctx.restricted || ctx.provider) return 'keep'
  const file = join(ctx.schedulesDir, `${HEARTBEAT_NAME}.md`)
  const existing = existsSync(file) ? await readFile(file, 'utf8') : null
  const plan = heartbeatPlanFor(ctx, now, count)
  const crons = plan.cadence ? heartbeatCrons(plan.cadence, heartbeatMinute(ctx.botName), readAgenda(ctx.schedulesDir).entries) : []
  const action = heartbeatAction(existing, crons[0]?.cron ?? null)
  if (action === 'write' && crons[0]) {
    await mkdir(ctx.schedulesDir, { recursive: true })
    await writeFileAtomic(file, heartbeatText(crons[0].cron))
  } else if (action === 'remove') {
    await unlink(file).catch(() => {})
  }
  // The agenda's own beats follow the same rule, and only while the heartbeat file is ours (or absent).
  const ours = existing === null || isManagedHeartbeat(existing)
  if (!ours) return action
  const want = new Map(crons.slice(1).map(c => [c.name, c.cron]))
  let names: string[] = []
  try { names = (await readdir(ctx.schedulesDir)).filter(f => EXTRA.test(f)).map(f => f.slice(0, -3)) } catch { /* no folder yet */ }
  for (const n of names) {
    const path = join(ctx.schedulesDir, `${n}.md`)
    const text = await readFile(path, 'utf8').catch(() => '')
    if (!isManagedHeartbeat(text)) continue
    const a = heartbeatAction(text, want.get(n) ?? null)
    if (a === 'remove') await unlink(path).catch(() => {})
  }
  for (const [n, cron] of want) {
    const path = join(ctx.schedulesDir, `${n}.md`)
    const text = existsSync(path) ? await readFile(path, 'utf8') : null
    if (heartbeatAction(text, cron) === 'write') {
      await mkdir(ctx.schedulesDir, { recursive: true })
      await writeFileAtomic(path, heartbeatText(cron))
    }
  }
  return action
}

export interface HeartbeatView {
  setting: string
  cadence: string | null
  count?: number
  why: string
  ownFile: boolean
  /** The agenda, as each entry reads in a list. */
  agenda: string[]
  warnings: string[]
  /** The next beats (local ISO-like `YYYY-MM-DD HH:MM`), cadence and agenda together. */
  next: string[]
}

const stamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** The heartbeat of an agent as the dashboard and `seeyourai heartbeat show` tell it. Reads files; writes nothing. */
export function heartbeatView(home: string, bot: string, botDir: string, raw: Record<string, string>, now: Date, nextCount = 3): HeartbeatView {
  const value = raw[HEARTBEAT_KEY]
  const count = parseHeartbeat(value) === 'auto' ? ownerMessageCount(home, bot, now.getTime() - WEEK_MS) : 0
  const plan = planHeartbeat(value, count)
  const schedulesDir = join(botDir, 'schedules')
  let ownFile = false
  try {
    const file = join(schedulesDir, `${HEARTBEAT_NAME}.md`)
    ownFile = existsSync(file) && !isManagedHeartbeat(readFileSync(file, 'utf8'))
  } catch { /* none */ }
  const { entries, warnings } = readAgenda(schedulesDir)
  let next: string[] = []
  if (plan.cadence && !ownFile) {
    const all = heartbeatCrons(plan.cadence, heartbeatMinute(bot), entries).flatMap(c => triggerOf({ cron: c.cron }).next(now, nextCount, 8))
    next = [...new Set(all.sort((a, b) => a.getTime() - b.getTime()).map(stamp))].slice(0, nextCount)
  }
  return { setting: plan.setting, cadence: plan.cadence, ...(plan.count === undefined ? {} : { count: plan.count }), why: plan.why, ownFile, agenda: entries.map(describeEntry), warnings, next }
}

/**
 * Write or remove `schedules/weekly-insight.md`: Sunday evening, owner's local time. It follows the heartbeat: an agent whose
 * heartbeat is off gets none. Only a file we wrote (it has our marker) is ever changed. A locked-down or local-model agent gets none.
 */
export async function provisionWeeklyInsight(ctx: BotContext): Promise<'write' | 'remove' | 'keep'> {
  if (ctx.restricted || ctx.provider) return 'keep'
  const file = join(ctx.schedulesDir, `${WEEKLY_INSIGHT_NAME}.md`)
  const existing = existsSync(file) ? await readFile(file, 'utf8') : null
  const cron = planHeartbeat(ctx.raw[HEARTBEAT_KEY], 0).cadence ? weeklyInsightCron(ctx.botName) : null
  const action = weeklyInsightAction(existing, cron)
  if (action === 'write' && cron) {
    await mkdir(ctx.schedulesDir, { recursive: true })
    await writeFileAtomic(file, weeklyInsightText(cron))
  } else if (action === 'remove') {
    await unlink(file).catch(() => {})
  }
  return action
}
