// What another computer answers for a bot's Board, Schedules and Activity tabs, checked before this
// host passes it to the page (remote-chat-proxy.ts reads). Each answer is cut down to the shape
// and fields the local tabs draw, with every string and list size-capped: the page renders a
// remote answer with the same components as a local one, so a malformed or oversized one must
// not reach them. Bot names the other host uses for this bot are rewritten to `bot@host`, so a
// link on the page (a card, a schedule row) stays on that bot and never lands on a local one.
// Pure: no I/O, so the tests call it directly.

import { FEED_KINDS, type FeedEvent } from '../board/view.ts'
import type { Board, BoardTask } from '../lib/core/board-model.ts'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const strs = (v: unknown, maxItems: number, maxLen: number): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, maxItems).map(s => s.slice(0, maxLen)) : []
/** Each item that `f` accepts, at most `max` of them, the first ones. */
const list = <T>(v: unknown, max: number, f: (o: Obj) => T | null): T[] => {
  if (!Array.isArray(v)) return []
  const out: T[] = []
  for (const x of v) {
    if (out.length >= max) break
    const o = obj(x)
    const t = o && f(o)
    if (t) out.push(t)
  }
  return out
}

/** The sizes a remote answer is cut to. */
export const REMOTE_READ_CAPS = {
  tasks: 2000,
  statuses: 40,
  /** A card's description or notes. */
  text: 64 * 1024,
  comments: 200,
  feedEvents: 200,
  days: 31,
  dayEvents: 400,
  recurring: 200,
  schedules: 200,
  recentRuns: 60,
  activityEvents: 1000,
} as const

// ---------------------------------------------------------------- the board

function task(o: Obj): BoardTask | null {
  const id = str(o.id, 80)
  const title = str(o.title, 400)
  const status = str(o.status, 80)
  if (!id || title === undefined || status === undefined) return null
  const t: BoardTask = {
    id, title, status,
    assignee: strs(o.assignee, 20, 80),
    labels: strs(o.labels, 30, 80),
    dependencies: strs(o.dependencies, 50, 80),
    created: str(o.created, 40) ?? '',
    updated: str(o.updated, 40) ?? '',
    description: str(o.description, REMOTE_READ_CAPS.text) ?? '',
    notes: str(o.notes, REMOTE_READ_CAPS.text) ?? '',
    comments: list(o.comments, REMOTE_READ_CAPS.comments, c => {
      const body = str(c.body, 16 * 1024)
      return body === undefined ? null : { author: str(c.author, 80) ?? '', created: str(c.created, 40) ?? '', body }
    }),
  }
  const ordinal = num(o.ordinal)
  if (ordinal !== undefined) t.ordinal = ordinal
  const priority = str(o.priority, 20)
  if (priority) t.priority = priority
  const acceptance = list(o.acceptance, 100, c => {
    const n = num(c.n)
    const text = str(c.text, 2000)
    return n === undefined || text === undefined ? null : { n, text, checked: c.checked === true }
  })
  if (acceptance.length) t.acceptance = acceptance
  // Only web addresses: a link is drawn as a link here, so nothing else may become one.
  const links = list(o.links, 50, l => {
    const url = str(l.url, 2000)
    if (!url || !/^https?:\/\//i.test(url)) return null
    const label = str(l.label, 200)
    return label ? { url, label } : { url }
  })
  if (links.length) t.links = links
  return t
}

/** A remote bot's board (GET /api/bot/<bot>/board there), as the Board tab and a card's page read it. */
export function remoteBoard(raw: unknown, address: string): Board & { bot: string } {
  const o = obj(raw) ?? {}
  const statuses = strs(o.statuses, REMOTE_READ_CAPS.statuses, 80)
  const board: Board & { bot: string } = {
    bot: address,
    exists: o.exists !== false,
    statuses: statuses.length ? statuses : ['To Do', 'In Progress', 'Done'],
    defaultStatus: str(o.defaultStatus, 80) ?? statuses[0] ?? 'To Do',
    doneStatus: str(o.doneStatus, 80) ?? statuses[statuses.length - 1] ?? 'Done',
    tasks: list(o.tasks, REMOTE_READ_CAPS.tasks, task),
  }
  if (Array.isArray(o.ideas)) board.ideas = list(o.ideas, REMOTE_READ_CAPS.tasks, task)
  const prefix = str(o.prefix, 20)
  if (prefix) board.prefix = prefix
  const aliases = strs(o.prefixAliases, 20, 20)
  if (aliases.length) board.prefixAliases = aliases
  return board
}

const BY = new Set(['bot', 'person', 'unknown'])

/** A page of a remote bot's board feed (GET /api/bot/<bot>/board/feed there): each line relabelled to the address. */
export function remoteFeed(raw: unknown, address: string): { bot: string; events: FeedEvent[]; next?: string } {
  const o = obj(raw) ?? {}
  const events = list(o.events, REMOTE_READ_CAPS.feedEvents, e => {
    const ts = str(e.ts, 40)
    const id = str(e.id, 80)
    const title = str(e.title, 400)
    if (!ts || !id || title === undefined || !FEED_KINDS.includes(e.kind as FeedEvent['kind'])) return null
    const ev: FeedEvent = { ts, bot: address, id, title, kind: e.kind as FeedEvent['kind'], by: BY.has(e.by as string) ? (e.by as FeedEvent['by']) : 'unknown' }
    for (const k of ['from', 'to', 'who'] as const) {
      const s = str(e[k], 400)
      if (s !== undefined) ev[k] = s
    }
    for (const k of ['text', 'why'] as const) {
      const s = str(e[k], 8000)
      if (s !== undefined) ev[k] = s
    }
    return ev
  })
  const next = str(o.next, 40)
  return { bot: address, events, ...(next ? { next } : {}) }
}

// ---------------------------------------------------------------- schedules

const PROBLEMS = new Set(['missed', 'error', 'no-reply', 'check-error'])
const upkeep = (x: Obj) => (x.upkeep === true ? { upkeep: true as const } : {})

/**
 * A remote calendar (GET /api/calendar?bot=<bot> there), kept to that one bot (an older host
 * ignores `?bot=` and sends all of its own) and relabelled. A firing's instruction text is not
 * passed on: the Schedules tab does not draw it.
 */
export function remoteCalendar(raw: unknown, bot: string, address: string) {
  const o = obj(raw) ?? {}
  const mine = (x: Obj) => x.bot === bot
  const days = list(o.days, REMOTE_READ_CAPS.days, d => {
    const key = str(d.key, 20)
    if (!key) return null
    return {
      key, label: str(d.label, 40) ?? key, weekday: str(d.weekday, 20) ?? '', day: num(d.day) ?? 0, month: str(d.month, 20) ?? '',
      events: list(d.events, REMOTE_READ_CAPS.dayEvents, e => {
        const iso = str(e.iso, 40)
        const schedule = str(e.schedule, 120)
        return !mine(e) || !iso || !schedule ? null : { iso, bot: address, schedule, cron: str(e.cron, 120) ?? '', human: str(e.human, 300) ?? '', body: '', ...upkeep(e), ...(PROBLEMS.has(e.problem as string) ? { problem: e.problem as string } : {}) }
      }),
    }
  })
  const recurring = list(o.recurring, REMOTE_READ_CAPS.recurring, r => {
    const schedule = str(r.schedule, 120)
    if (!mine(r) || !schedule) return null
    const failed = list(r.failed, REMOTE_READ_CAPS.days, f => {
      const day = str(f.day, 20)
      const last = str(f.last, 40)
      return day && last && PROBLEMS.has(f.outcome as string) ? { day, count: num(f.count) ?? 1, last, outcome: f.outcome as string } : null
    })
    return {
      bot: address, schedule, cron: str(r.cron, 120) ?? '', human: str(r.human, 300) ?? '', next: str(r.next, 40) ?? null,
      perDay: num(r.perDay) ?? 0, sampleDay: str(r.sampleDay, 20) ?? '', sampleIsToday: r.sampleIsToday === true,
      firstAt: str(r.firstAt, 20) ?? null, lastAt: str(r.lastAt, 20) ?? null, intervalMin: num(r.intervalMin) ?? null,
      times: strs(r.times, 200, 20), daysActive: strs(r.daysActive, 31, 20), ...upkeep(r), ...(failed.length ? { failed } : {}),
    }
  })
  const unfinished = list(o.unfinished, 100, u => {
    const schedule = str(u.schedule, 120)
    const at = str(u.at, 40)
    return !mine(u) || !schedule || !at ? null : { bot: address, schedule, at, text: str(u.text, 500) ?? '' }
  })
  const generatedAt = str(o.generatedAt, 40)
  const zone = str(o.zone, 80)
  return { days, recurring, unfinished, ...(generatedAt ? { generatedAt } : {}), ...(zone ? { zone } : {}) }
}

const OUTCOMES = new Set(['ran', 'running', 'no-reply', 'error', 'missed'])
const tally = (v: unknown) => {
  const t = obj(v) ?? {}
  return { ran: num(t.ran) ?? 0, running: num(t.running) ?? 0, noReply: num(t.noReply) ?? 0, error: num(t.error) ?? 0, missed: num(t.missed) ?? 0 }
}
const run = (r: Obj) => {
  const at = str(r.at, 40)
  if (!at || !OUTCOMES.has(r.outcome as string)) return null
  const v: { outcome: string; at: string; due?: string; durationMs?: number; error?: string; errorKind?: string; way?: 'typed' | 'channel' } = { outcome: r.outcome as string, at }
  const due = str(r.due, 40)
  if (due) v.due = due
  const ms = num(r.durationMs)
  if (ms !== undefined) v.durationMs = ms
  const error = str(r.error, 500)
  if (error) v.error = error
  const kind = str(r.errorKind, 60)
  if (kind) v.errorKind = kind
  if (r.way === 'typed' || r.way === 'channel') v.way = r.way
  return v
}

/** Did a remote bot's schedules run (GET /api/schedules/runs?bot=<bot> there): that one bot, relabelled. */
export function remoteScheduleRuns(raw: unknown, bot: string, address: string) {
  const o = obj(raw) ?? {}
  const bots = list(o.bots, 50, b => {
    if (b.bot !== bot) return null
    return {
      bot: address, running: b.running === true,
      schedules: list(b.schedules, REMOTE_READ_CAPS.schedules, s => {
        const name = str(s.name, 120)
        if (!name) return null
        const last = obj(s.last)
        return {
          name, cron: str(s.cron, 120) ?? null, human: str(s.human, 300) ?? '', ...(s.paused === true ? { paused: true } : {}),
          last: last ? run(last) : null, counts: tally(s.counts), lastDay: tally(s.lastDay),
          recent: list(s.recent, REMOTE_READ_CAPS.recentRuns, run),
        }
      }),
    }
  }).slice(0, 1)
  // The day's totals are that bot's own, not the other host's whole fleet's.
  const lastDay = tally({})
  for (const s of bots[0]?.schedules ?? []) for (const k of Object.keys(lastDay) as (keyof typeof lastDay)[]) lastDay[k] += s.lastDay[k]
  const zone = str(o.zone, 80)
  return { generatedAt: str(o.generatedAt, 40) ?? '', ...(zone ? { zone } : {}), days: num(o.days) ?? 7, lastDay, bots }
}

// ---------------------------------------------------------------- activity

const STATES = new Set(['pending', 'processed'])

/** A remote bot's activity log (GET /api/activity?bot=<bot> there): its own lines relabelled to the address. */
export function remoteEvents(raw: unknown, bot: string, address: string) {
  const o = obj(raw) ?? {}
  const as = (name: string) => (name === bot ? address : name)
  const events = list(o.events, REMOTE_READ_CAPS.activityEvents, e => {
    const ts = str(e.ts, 40)
    const who = str(e.bot, 80)
    const kind = str(e.kind, 40)
    const text = str(e.text, 4000)
    if (!ts || !who || !kind || text === undefined) return null
    const ev: { ts: string; bot: string; kind: string; text: string; detail?: string; peer?: string; subject?: string; state?: 'pending' | 'processed'; problem?: string; routine?: boolean; schedule?: string; cron?: string; outcome?: 'delivered' | 'skipped' | 'failed' } = { ts, bot: as(who), kind, text }
    const detail = str(e.detail, 4000)
    if (detail) ev.detail = detail
    const peer = str(e.peer, 80)
    if (peer) ev.peer = as(peer)
    const subject = str(e.subject, 300)
    if (subject) ev.subject = subject
    if (STATES.has(e.state as string)) ev.state = e.state as 'pending' | 'processed'
    const problem = str(e.problem, 120)
    if (problem) ev.problem = problem
    if (e.routine === true) ev.routine = true
    // A schedule's run (newer hosts); an older host sends none of these.
    const schedule = str(e.schedule, 200)
    if (schedule) ev.schedule = schedule
    const cron = str(e.cron, 120)
    if (cron) ev.cron = cron
    if (e.outcome === 'delivered' || e.outcome === 'skipped' || e.outcome === 'failed') ev.outcome = e.outcome
    return ev
  })
  return { generatedAt: str(o.generatedAt, 40) ?? '', events }
}

// ---------------------------------------------------------------- when it cannot be read

/** Why a remote read did not work, for the page: the other host is too old, refuses, or does not answer. */
export type ReachProblem = 'update' | 'refused' | 'down' | 'gone' | 'other'

/**
 * The one plain line a page shows when a remote tab cannot be read, from what the proxy saw:
 * this computer's own status for the call, the other host's status (when it answered), and its
 * error text. An older host does not know the route: it answers 404, sends its page instead of
 * JSON, or, with sign-in on, refuses it as a route no host may call ("sign-in is required",
 * its gate's words for a path that is not a host route).
 */
export function reachProblem(status: number, remoteStatus: number | undefined, detail: string): ReachProblem {
  if (remoteStatus === 401 || remoteStatus === 403) return detail.trim() === 'sign-in is required' ? 'update' : 'refused'
  // Older computers say "unknown bot"; this one says "unknown agent (unknown bot)" so computers not yet updated still read it.
  if (remoteStatus === 404) return /unknown (bot|agent)/.test(detail) ? 'gone' : 'update'
  if (status === 504 || (status === 404 && remoteStatus === undefined) || (remoteStatus !== undefined && remoteStatus >= 500)) return 'down'
  if (status === 502 && /unreachable/.test(detail)) return 'down'
  if (status === 502 && /not JSON|redirect/.test(detail)) return 'update'
  return 'other'
}

/** The line for a reach problem. */
export function reachLine(problem: ReachProblem, bot: string, host: string): string {
  switch (problem) {
    case 'update': return `${host} needs an update to show this.`
    case 'refused': return `${host} does not let this computer read this.`
    case 'down': return `${host} is not answering.`
    case 'gone': return `${host} has no agent named ${bot} any more.`
    case 'other': return `${host} could not show this just now.`
  }
}
