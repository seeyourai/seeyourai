// Activity timeline — a unified, chronological "what have my bots been up to"
// feed, reconstructed entirely from state already on disk. No new instrumentation:
//   - mail   : bot↔bot messages, read by gatherMail (src/commands/mail.ts)
//   - chat   : human↔bot web-chat threads (src/commands/chat.ts)
//   - system : each bot's watchdog log (.watchdog/harness.log) — launches,
//              restarts, git sync, auto-accepted prompts, schedule injections
// Merged and sorted newest-first so you can watch the fleet live.

import { readFile } from 'node:fs/promises'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import { botRefs, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { oneLine } from '../lib/core/one-line.ts'
import { listThreads, readThread } from './chat.ts'
import { bodyOf, gatherMail } from './mail.ts'

export type ActivityKind = 'mail' | 'chat' | 'system'
export interface ActivityEvent {
  ts: string // ISO
  bot: string
  kind: ActivityKind
  text: string
  detail?: string // secondary info (peer bot, thread id, …)
}
export interface Activity {
  generatedAt: string
  events: ActivityEvent[] // newest first
}

export interface ActivityOpts extends RosterOpts {
  limit?: number
  sinceHours?: number
}

const trunc = (s: string) => oneLine(s, 140)

// Every bot↔bot message, from gatherMail's snapshot (BOT_MAIL_DIR, else <home>/mail; deduped by id).
async function mailEvents(home: string): Promise<ActivityEvent[]> {
  const { messages } = await gatherMail(home, { limit: 0 })
  return messages.filter(m => m.ts).map(m => ({ ts: m.ts, bot: m.from, kind: 'mail' as const, text: trunc(bodyOf(m)), detail: `→ ${m.to}` }))
}

async function chatEvents(home: string, bot: string): Promise<ActivityEvent[]> {
  const out: ActivityEvent[] = []
  const threads = await listThreads(home, bot).catch(() => [])
  for (const t of threads) {
    const msgs = await readThread(home, bot, t.id, 60).catch(() => [])
    for (const m of msgs) {
      out.push({
        ts: m.ts,
        bot,
        kind: 'chat',
        text: `${m.direction === 'in' ? 'you →' : `${bot} →`} ${trunc(m.text)}`,
        detail: `thread ${t.id}`,
      })
    }
  }
  return out
}

// A watchdog log line looks like: `[2026-01-09 15:50:36] launching: claude …`.
// The bracket timestamp is local time; parse a handful of interesting lines.
const LOG_LINE = /^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\]\s+(.*)$/
const INTERESTING = /^(launching:|started session|session '|rebased|auto-accepted|auto_accept:|push |\[scheduled|non-git)/i

async function systemEvents(dir: string, bot: string): Promise<ActivityEvent[]> {
  let text: string
  try {
    text = await readFile(join(dir, '.watchdog', 'harness.log'), 'utf8')
  } catch {
    return []
  }
  const out: ActivityEvent[] = []
  for (const line of text.split('\n')) {
    const m = LOG_LINE.exec(line)
    if (!m) continue
    const body = m[2]!
    if (!INTERESTING.test(body)) continue
    const dt = new Date(m[1]!.replace(' ', 'T')) // parsed as local time
    if (Number.isNaN(dt.getTime())) continue
    out.push({ ts: dt.toISOString(), bot, kind: 'system', text: trunc(body) })
  }
  return out
}

export async function gatherActivity(opts: ActivityOpts): Promise<Activity> {
  const now = new Date()
  const home = opts.seeyouraiHome ?? defaultHarnessHome()
  const limit = opts.limit ?? 300
  const cutoff = opts.sinceHours ? now.getTime() - opts.sinceHours * 3600_000 : 0

  const bots = await botRefs({ ...opts, includeDeclared: true })

  const parts = await Promise.all([
    mailEvents(home),
    ...bots.map(b => chatEvents(home, b.name)),
    ...bots.map(b => systemEvents(b.dir, b.name)),
  ])
  let events = parts.flat().filter(e => e.ts)
  if (cutoff) events = events.filter(e => new Date(e.ts).getTime() >= cutoff)
  events.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0)) // newest first
  return { generatedAt: now.toISOString(), events: events.slice(0, limit) }
}
