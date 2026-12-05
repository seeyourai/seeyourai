// Activity timeline — a unified, chronological "what have my bots been up to"
// feed, reconstructed entirely from state already on disk. No new instrumentation:
//   - mail   : bot↔bot messages, read by gatherMail (src/commands/mail.ts)
//   - chat   : human↔bot web-chat threads (src/commands/chat.ts)
//   - system : the tail of each bot's watchdog log (.watchdog/harness.log) — launches,
//              restarts, crashes, channel failures, git sync, auto-accepted prompts,
//              schedule injections — and its auth watch (.watchdog/auth-health.json)
// Merged and sorted newest-first so you can watch the fleet live. An event that is
// something going wrong carries `problem`, a short label; its text says what happened.

import { readFile } from 'node:fs/promises'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import { botRefs, type RosterOpts } from '../lib/bot/bot-roster.ts'
import { oneLine } from '../lib/core/one-line.ts'
import { readTail } from '../lib/claude/transcript.ts'
import { listThreads, readThread } from './chat.ts'
import { bodyOf, gatherMail, subjectOf } from './mail.ts'

/** Where an event came from. A new source adds its kind here, and its look in the dashboard's
 *  src/ui/activity-rows.ts (an unknown kind still shows, under its own name). */
export type ActivityKind = 'mail' | 'chat' | 'system'
export interface ActivityEvent {
  ts: string // ISO
  bot: string
  kind: ActivityKind
  text: string
  detail?: string // secondary info (peer bot, thread id, …)
  /** mail: the other bot (the recipient; `bot` is the sender). */
  peer?: string
  /** mail: its subject. */
  subject?: string
  /** mail: 'pending' = still in the recipient's inbox, 'processed' = it was delivered. */
  state?: 'pending' | 'processed'
  /** Something went wrong: a short label ("Crashed", "Channel down", "Logged out"). */
  problem?: string
}
export interface Activity {
  generatedAt: string
  events: ActivityEvent[] // newest first
}

export interface ActivityOpts extends RosterOpts {
  limit?: number
  sinceHours?: number
  /** Only this bot: its own chat and system events, and mail from or to it. */
  bot?: string
  /** The clock (tests). */
  now?: Date
}

const trunc = (s: string) => oneLine(s, 140)
/** A problem keeps more of its line: the error is the point of it. */
const PROBLEM_TEXT = 400

/** How much of a watchdog log is read: its newest lines, never the whole file. */
export const LOG_TAIL_BYTES = 256 * 1024
/** Mail still in a bot's inbox this long after it was sent was not picked up. */
export const MAIL_STALE_MS = 30 * 60_000

// Mail from or to these bots, from gatherMail's snapshot (BOT_MAIL_DIR, else <home>/mail;
// deduped by id). Only mail to a bot on this host can be "not picked up": an operator's inbox
// waits for a person.
async function mailEvents(home: string, now: number, local: Set<string>, only?: string): Promise<ActivityEvent[]> {
  const { messages } = await gatherMail(home, { limit: 0 })
  return messages
    .filter(m => m.ts && (!only || m.from === only || m.to === only))
    .map(m => {
      const stale = m.state === 'pending' && local.has(m.to) && now - new Date(m.ts).getTime() > MAIL_STALE_MS
      const subject = subjectOf(m)
      return {
        ts: m.ts,
        bot: m.from,
        kind: 'mail' as const,
        text: stale ? oneLine(`${m.to} has not read it: ${bodyOf(m)}`, PROBLEM_TEXT) : trunc(bodyOf(m)),
        detail: `→ ${m.to}`,
        peer: m.to,
        ...(subject ? { subject: trunc(subject) } : {}),
        state: m.state,
        ...(stale ? { problem: 'Not picked up' } : {}),
      }
    })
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
const INTERESTING =
  /^(launching:|started session|session '|rebased|auto-accepted|auto_accept:|push |\[scheduled|non-git|agent exited|channel check:|delivery: (CHANNEL|channels unavailable|trying channels)|harness auto-updated|restarting its service)|\bFAILED\b|GIVING UP/i

// What went wrong, by the watchdog's own wording (commands/watchdog.ts,
// lib/channels/channel-health.ts, commands/delivery.ts). First match wins.
const PROBLEMS: [RegExp, string | null][] = [
  // "…came up on its own after we gave up — recovered. …the FAILED TO SPAWN alert above is now stale."
  [/\brecovered\b/i, null],
  [/GIVING UP|FAILED TO SPAWN/, 'Channel gave up'],
  [/^channel check: .*(never spawned|STILL absent)/, 'Channel down'],
  [/^delivery: (CHANNEL ERROR|CHANNELS UNAVAILABLE|channels unavailable)/, 'Channel down'],
  [/^auto_accept: (gave up|pressed Enter .*did not see it close|failed)/, 'Stuck on a prompt'],
  [/^agent exited after .*\(fast exit #(?:[2-9]|\d\d+)\)/, 'Crash loop'],
  [/^agent exited after .*\(fast exit #1\)/, 'Crashed'],
  // 0 is a clean exit; 129, 130 and 143 are a hang-up, Ctrl-C and SIGTERM: a stop or a restart.
  // No end anchor: the watchdog may add what was on its screen after the code.
  [/^agent exited with code (?!(?:0|129|130|143)\b)-?\d+\b/, 'Crashed'],
  [/^push .*FAILED/, 'Push failed'],
  [/FAILED to restart/, 'Restart failed'],
  [/\bFAILED\b/, 'Failed'],
]

/** The problem a watchdog log line reports, or null when it is not one. */
export function problemOf(line: string): string | null {
  for (const [re, label] of PROBLEMS) if (re.test(line)) return label
  return null
}

/** The watchdog log's newest lines that say something (a tail read, LOG_TAIL_BYTES at most). */
export function parseHarnessLog(text: string, bot: string, cut = false): ActivityEvent[] {
  const lines = text.split('\n')
  if (cut) lines.shift() // starts mid-line
  const out: ActivityEvent[] = []
  for (const line of lines) {
    const m = LOG_LINE.exec(line)
    if (!m) continue
    const body = m[2]!
    if (!INTERESTING.test(body)) continue
    const dt = new Date(m[1]!.replace(' ', 'T')) // parsed as local time
    if (Number.isNaN(dt.getTime())) continue
    const problem = problemOf(body)
    out.push({ ts: dt.toISOString(), bot, kind: 'system', text: problem ? oneLine(body, PROBLEM_TEXT) : trunc(body), ...(problem ? { problem } : {}) })
  }
  return out
}

function systemEvents(dir: string, bot: string): ActivityEvent[] {
  const tail = readTail(join(dir, '.watchdog', 'harness.log'), LOG_TAIL_BYTES)
  return tail ? parseHarnessLog(tail.text, bot, tail.truncated) : []
}

// The auth watch (commands/auth-health-check.ts) keeps the outage it is in, if any, in a
// small file: Claude answering every turn with an error (logged out, rate-limited) while the
// process looks healthy.
const AUTH_LABEL: Record<string, string> = { authentication_failed: 'Logged out', rate_limit: 'Rate limited' }

async function authEvents(dir: string, bot: string): Promise<ActivityEvent[]> {
  try {
    const s = JSON.parse(await readFile(join(dir, '.watchdog', 'auth-health.json'), 'utf8'))
    const o = s?.outage
    if (!o || typeof o.start !== 'string' || Number.isNaN(new Date(o.start).getTime())) return []
    const kind = String(o.kind ?? 'error')
    const said = o.text ? `: ${String(o.text)}` : ''
    return [{
      ts: new Date(o.start).toISOString(),
      bot,
      kind: 'system',
      text: oneLine(`Claude answers every turn with an error (${kind})${said}`, PROBLEM_TEXT),
      problem: AUTH_LABEL[kind] ?? 'Claude error',
    }]
  } catch {
    return []
  }
}

export async function gatherActivity(opts: ActivityOpts): Promise<Activity> {
  const now = opts.now ?? new Date()
  const home = opts.seeyouraiHome ?? defaultHarnessHome()
  const limit = opts.limit ?? 300
  const cutoff = opts.sinceHours ? now.getTime() - opts.sinceHours * 3600_000 : 0

  const all = await botRefs({ ...opts, includeDeclared: true })
  const bots = opts.bot ? all.filter(b => b.name === opts.bot) : all
  const local = new Set(all.map(b => b.name))

  const parts = await Promise.all([
    mailEvents(home, now.getTime(), local, opts.bot),
    ...bots.map(b => chatEvents(home, b.name)),
    ...bots.map(async b => systemEvents(b.dir, b.name)),
    ...bots.map(b => authEvents(b.dir, b.name)),
  ])
  let events = parts.flat().filter(e => e.ts)
  if (cutoff) events = events.filter(e => new Date(e.ts).getTime() >= cutoff)
  events.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0)) // newest first
  return { generatedAt: now.toISOString(), events: events.slice(0, limit) }
}
