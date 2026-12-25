// Activity timeline — a unified, chronological "what have my bots been up to"
// feed, reconstructed entirely from state already on disk. No new instrumentation:
//   - mail   : bot↔bot messages, read by gatherMail (src/mail/store.ts)
//   - chat   : human↔bot web-chat threads (src/chat/store.ts)
//   - schedule: each fire of a schedule, from the tick log (.watchdog/tick.log in the home)
//   - system : the tail of each bot's watchdog log (.watchdog/harness.log) — launches,
//              restarts, crashes, channel failures, git sync, auto-accepted prompts,
//              schedule injections — and its auth watch (.watchdog/auth-health.json)
//   - tool   : a tool call that failed (the tool and the first line of its error), from the transcripts
//   - learning: what an agent learned and how its memory changed (activity-learning.ts)
//   - fleet  : a model / effort / restart change the lead bot asked for and the owner answered
//              (agents/fleet-change.ts), shown as a system line on each bot it touched
// Merged and sorted newest-first so you can watch the fleet live. An event that is
// something going wrong carries `problem`, a short label; its text says what happened.

import { planUsage } from '../plan/index.ts'
import { readdir, readFile } from 'node:fs/promises'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import { botRefs, type RosterOpts } from '../agents/index.ts'
import { oneLine } from '../lib/core/one-line.ts'
import { readTail } from '../lib/core/transcript.ts'
import { chatOf } from '../chat/index.ts'
import { bodyOf, letterOf, mailAt, subjectOf } from '../mail/index.ts'
import { fleetChangeEvents } from '../agents/app.ts'
import { learningEvents } from '../brain-care/index.ts'
import { gapWithout, skippedGaps } from '../clock/app.ts'
import { gapText } from '../clock/gap-text.ts'
import { maintainerOf, readMaintainerRecord } from '../host/index.ts'
import { stewardMadeText } from '../host/view.ts'
import { reconnectedAt, RECONNECTED } from '../keep-tailscale/index.ts'
import { scheduleLabel } from '../schedules/names.ts'

/** Where an event came from. A new source adds its kind here, and its look in the dashboard's
 *  src/ui/activity-rows.ts (an unknown kind still shows, under its own name). */
export type ActivityKind = 'mail' | 'chat' | 'system' | 'schedule' | 'tool' | 'learning'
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
  /** schedule: its name and cron, and what became of the run (a failure also carries `problem`). */
  schedule?: string
  cron?: string
  outcome?: 'delivered' | 'skipped' | 'failed'
  /** learning: what became of it (proposed, learned, declined, flagged, held, dream). */
  change?: 'proposed' | 'learned' | 'declined' | 'withdrawn' | 'flagged' | 'held' | 'dream' | 'edited'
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
  /** Where the transcripts are (tests; default the real ones). */
  claudeProjectsDir?: string
}

const trunc = (s: string) => oneLine(s, 140)
/** A problem keeps more of its line: the error is the point of it. */
const PROBLEM_TEXT = 400

/** How much of a watchdog log is read: its newest lines, never the whole file. */
export const LOG_TAIL_BYTES = 256 * 1024
/** Mail still in a bot's inbox this long after it was sent was not picked up. */
export const MAIL_STALE_MS = 30 * 60_000

// Mail from or to these bots, from gatherMail's snapshot (BOT_MAIL_DIR, else <home>/mail;
// deduped by id). Only mail to a bot on this computer can be "not picked up": an operator's inbox
// waits for a person.
async function mailEvents(home: string, now: number, local: Set<string>, only?: string, leaveOut?: string): Promise<ActivityEvent[]> {
  const messages = await mailAt(home).history()
  return messages
    .filter(m => m.ts && !(leaveOut && letterOf(m, n => n === leaveOut)) && (!only || m.from === only || m.to === only))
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
  const threads = await chatOf(home, bot).threads().catch(() => [])
  for (const t of threads) {
    const msgs = await chatOf(home, bot).read(t.id, 60).catch(() => [])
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
  /^(launching:|started session|session '|rebased|auto-accepted|auto_accept:|push |\[scheduled|non-git|agent exited|channel check:|delivery: (CHANNEL|channels unavailable|trying channels)|harness auto-updated|restarting its service|interrupt:)|\bFAILED\b|GIVING UP/i

// What went wrong, by the watchdog's own wording (session/watchdog.ts,
// channels/health.ts, channels/delivery-record.ts). First match wins.
const PROBLEMS: [RegExp, string | null][] = [
  // "…came up on its own after we gave up — recovered. …the FAILED TO SPAWN alert above is now stale."
  [/\brecovered\b/i, null],
  [/GIVING UP|FAILED TO SPAWN/, 'Channel gave up'],
  [/^channel check: .*(never spawned|STILL absent|went away mid-session)/, 'Channel down'],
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

// The tick log (commands/tick.ts, schedules/run.ts, schedules/channel.ts) is one file for every bot.
// A fire is its `firing:` line; the lines after it that name the same schedule say what became of
// it. Variants (each handled in parseTickLog):
//   firing: NAME (CRON) for BOT          one fire (older logs: no ` for BOT`)
//   injecting schedule: NAME (…) → tmux(BOT)        delivered, typed (names the bot)
//   schedule NAME → channel (run ID, …)             delivered, as a channel message
//   schedule NAME is due (run ID)                   the run's id, so later lines find their fire
//   schedule NAME is in the session | processed | delivered after a wait    delivered
//   schedule NAME is waiting already | skipped: the last one was still pending | waits again (…) | waits: WHY          skipped, for now
//   tmux session 'BOT' not running — skipping NAME                           skipped
//   schedule NAME NOT delivered[ (run ID)]: WHY | FAILED: WHY | (run ID): WHY    failed
//   tmux not on PATH — cannot inject NAME | waiting schedule NAME failed: …     failed
const FIRING = /^firing: (\S+) \(([^)]*)\)(?: for (\S+))?\s*$/
const RUN_ID = /\(run ([^,)\s]+)/

type Outcome = NonNullable<ActivityEvent['outcome']>
const TICK_OUTCOMES: { re: RegExp; name: number; outcome: Outcome | null; bot?: number }[] = [
  { re: /^injecting schedule: (\S+) .*→ tmux\(([^)]+)\)/, name: 1, bot: 2, outcome: 'delivered' },
  { re: /^schedule (\S+) → channel /, name: 1, outcome: 'delivered' },
  { re: /^schedule (\S+) (?:is in the session|processed|delivered after a wait)\b/, name: 1, outcome: 'delivered' },
  { re: /^schedule (\S+) NOT delivered\b/, name: 1, outcome: 'failed' },
  { re: /^schedule (\S+) FAILED\b/, name: 1, outcome: 'failed' },
  { re: /^waiting schedule (\S+) failed\b/, name: 1, outcome: 'failed' },
  { re: /^tmux not on PATH — cannot inject (\S+)/, name: 1, outcome: 'failed' },
  { re: /^tmux session '([^']*)' not running — skipping (\S+)/, name: 2, bot: 1, outcome: 'skipped' },
  { re: /^schedule (\S+) (?:is waiting already|skipped: the last one was still pending|waits again|waits:)/, name: 1, outcome: 'skipped' },
  // The run's own alerts (lost, unknown, waited an hour…): `schedule NAME (run ID): WHAT HAPPENED`.
  { re: /^schedule (\S+) \(run [^)]+\): /, name: 1, outcome: 'failed' },
  { re: /^schedule (\S+) is due \(run /, name: 1, outcome: null },
]

/**
 * The schedule fires in the tick log's text, as events (one per fire, oldest first). A fire's bot
 * is its `for BOT`, else the tmux session its injection names, else the one bot that has a
 * schedule of that name (`owners`); a fire no bot can be given to is left out.
 */
export function parseTickLog(text: string, owners: (schedule: string) => string[], cut = false): ActivityEvent[] {
  const lines = text.split('\n')
  if (cut) lines.shift()
  const fires: ActivityEvent[] = []
  const byName = new Map<string, ActivityEvent>() // the newest fire of each schedule
  const byRun = new Map<string, ActivityEvent>()
  const guessed = new Set<ActivityEvent>() // bot not named by the log
  for (const line of lines) {
    const m = LOG_LINE.exec(line)
    if (!m) continue
    const dt = new Date(m[1]!.replace(' ', 'T'))
    if (Number.isNaN(dt.getTime())) continue
    const body = m[2]!
    const f = FIRING.exec(body)
    if (f) {
      const e: ActivityEvent = { ts: dt.toISOString(), bot: f[3] ?? '', kind: 'schedule', text: '', schedule: f[1]!, cron: f[2]!, outcome: 'delivered' }
      if (!f[3]) guessed.add(e)
      fires.push(e)
      byName.set(f[1]!, e)
      continue
    }
    for (const o of TICK_OUTCOMES) {
      const x = o.re.exec(body)
      if (!x) continue
      const name = x[o.name]!
      const run = RUN_ID.exec(body)?.[1]
      const e = (run && byRun.get(run)) || byName.get(name)
      if (!e) break
      if (run) byRun.set(run, e)
      if (o.bot && !e.bot) e.bot = x[o.bot]!
      if (o.outcome) {
        // A failure is not undone by a later "delivered": the worst word stands.
        if (e.outcome !== 'failed' || o.outcome === 'failed') e.outcome = o.outcome
        if (o.outcome === 'failed') e.problem = 'Schedule failed'
        if (o.outcome !== 'delivered') e.detail = oneLine(body, PROBLEM_TEXT)
      }
      break
    }
  }
  const out: ActivityEvent[] = []
  for (const e of fires) {
    if (!e.bot) {
      const who = owners(e.schedule!)
      if (who.length !== 1) continue
      e.bot = who[0]!
    }
    const verb = e.outcome === 'failed' ? 'did not run' : e.outcome === 'skipped' ? 'was skipped' : 'ran'
    e.text = `${scheduleLabel(e.schedule!)} ${verb} (${e.cron})`
    if (e.detail && e.outcome !== 'delivered') e.text = oneLine(`${e.text}: ${e.detail}`, PROBLEM_TEXT)
    out.push(e)
  }
  return out
}

async function scheduleEvents(home: string, bots: { name: string; dir: string }[], only?: string): Promise<ActivityEvent[]> {
  const tail = readTail(join(home, '.watchdog', 'tick.log'), LOG_TAIL_BYTES)
  if (!tail) return []
  const names = new Map<string, string[]>()
  for (const b of bots) {
    try {
      for (const f of await readdir(join(b.dir, 'schedules'))) if (f.endsWith('.md')) names.set(f.slice(0, -3), [...(names.get(f.slice(0, -3)) ?? []), b.name])
    } catch { /* no schedules */ }
  }
  const known = new Set(bots.map(b => b.name))
  return parseTickLog(tail.text, s => names.get(s) ?? [], tail.truncated).filter(e => known.has(e.bot) && (!only || e.bot === only))
}

function systemEvents(dir: string, bot: string): ActivityEvent[] {
  const tail = readTail(join(dir, '.watchdog', 'harness.log'), LOG_TAIL_BYTES)
  return tail ? parseHarnessLog(tail.text, bot, tail.truncated) : []
}

// The auth watch (ai-setup/answering-check.ts) keeps the outage it is in, if any, in a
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

/** Failed tool calls shown at most (newest first): a bad hour can fail hundreds. */
export const TOOL_FAILURE_LIMIT = 40

// A tool call that failed, read from the bot's transcripts (the same read the usage pages use, cached):
// "Bash failed: command not found". A failure looks into the last 24 hours unless a window is asked for.
async function toolFailureEvents(bots: { name: string; dir: string }[], now: Date, sinceHours: number, claudeProjectsDir?: string): Promise<ActivityEvent[]> {
  try {
    const t = await planUsage.events({ bots, now, sinceHours, maxEvents: 100_000, ...(claudeProjectsDir ? { claudeProjectsDir } : {}) })
    return t.events
      .filter(e => e.ok === false)
      .slice(0, TOOL_FAILURE_LIMIT * Math.max(1, bots.length))
      .map(e => {
        const name = e.mcpServer ? `${e.mcpServer} ${e.tool}` : e.tool
        const what = e.error || e.title
        return { ts: e.ts, bot: e.bot, kind: 'tool' as const, text: oneLine(`${name} failed${what ? `: ${what}` : ''}`, PROBLEM_TEXT), problem: 'Tool failed' }
      })
  } catch {
    return []
  }
}

// The Steward is made by itself (host/make.ts), so its arrival is said: one line, from the record of the one that is here.
function stewardEvents(home: string, bots: { name: string }[]): ActivityEvent[] {
  const rec = readMaintainerRecord(home)
  const here = rec?.made ? maintainerOf(home) : null
  if (!rec || !here || here.id !== rec.id || !bots.some(b => b.name === here.name)) return []
  return [{ ts: rec.made, bot: here.name, kind: 'system', text: oneLine(stewardMadeText(here.name), PROBLEM_TEXT) }]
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
    mailEvents(home, now.getTime(), local, opts.bot, opts.leaveOut),
    ...bots.map(b => chatEvents(home, b.name)),
    ...bots.map(async b => systemEvents(b.dir, b.name)),
    ...bots.map(b => authEvents(b.dir, b.name)),
    scheduleEvents(home, all.map(b => ({ name: b.name, dir: b.dir })), opts.bot),
    fleetChangeEvents(home, opts.bot).filter(e => local.has(e.bot)),
    stewardEvents(home, bots),
    ...bots.map(b => learningEvents(home, b.name)),
    // The computer's own long gaps (clock/gap-notice.ts): not any one agent's, so not in an agent's own list.
    opts.bot ? [] : skippedGaps(home).flatMap(g => gapWithout(g, a => a === opts.leaveOut) ?? []).map((g): ActivityEvent => ({ ts: new Date(g.to).toISOString(), bot: '', kind: 'system', text: gapText(g) })),
    // The computer's own too: Tailscale came back switched off and was reconnected (keep-tailscale).
    opts.bot ? [] : reconnectedAt(home).map((at): ActivityEvent => ({ ts: new Date(at).toISOString(), bot: '', kind: 'system', text: RECONNECTED })),
    toolFailureEvents(bots.map(b => ({ name: b.name, dir: b.dir })), now, opts.sinceHours ?? 24, opts.claudeProjectsDir),
  ])
  let events = parts.flat().filter(e => e.ts)
  if (cutoff) events = events.filter(e => new Date(e.ts).getTime() >= cutoff)
  events.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0)) // newest first
  return { generatedAt: now.toISOString(), events: events.slice(0, limit) }
}
