// `seeyourai board summary`: what is going on across every bot's board, short enough to say aloud.
// Answers "what's up?": what each bot has In Progress, what was finished in the last 24 hours, and
// what is waiting on the person. This computer's bots are read from their boards; the other
// computers' bots come from the dashboard's /api/board/work (the same read Home uses), passed in as
// `remote`, so a computer that does not answer is named in one line and never stops the summary.

import { readFile } from 'node:fs/promises'
import { botEnvPath, botRefs, botsDirOf } from '../lib/bot/bot-roster.ts'
import { loadSpaces } from '../lib/bot/board-all.ts'
import { mayUse } from '../lib/bot/board-access.ts'
import { isDone, waitingOnHuman, type Board } from '../lib/bot/board.ts'
import { isCommitment } from '../lib/bot/commitment-model.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { displayNameOf, labelOf } from '../lib/bot/display-name.ts'
import type { PeerBotWork, PeerHostStatus } from '../lib/bot/board-work.ts'

/** Titles listed per section; the counts stay true and the rest is "+N more". */
export const SUMMARY_CAP = 5
const DAY_MS = 24 * 60 * 60 * 1000

export interface SummaryCard { id: string; title: string }
export interface SummaryBot {
  /** What a person sees: the display name, else the id. Bots on another computer are `<name>@<computer>`. */
  bot: string
  inProgress: SummaryCard[]
  /** Finished in the last 24 hours. */
  done: SummaryCard[]
  /** Assigned to the person and not finished. */
  waiting: SummaryCard[]
}
export interface Summary {
  bots: SummaryBot[]
  /** Computers that did not answer, one line each. */
  unreachable: { host: string; error: string }[]
  totals: { inProgress: number; done: number; waiting: number }
}
export interface RemoteWork { bots: PeerBotWork[]; hosts: PeerHostStatus[] }
export interface SummaryDeps {
  home: string
  now: () => Date
  /** Set when an agent asks (its session): boards restricted to other agents are left out. The owner leaves it unset. */
  asAgent?: string
  /** The other computers' work (the dashboard's /api/board/work); absent = this computer only; null = could not be asked. */
  remote?: () => Promise<RemoteWork | null>
}

/** A card's `updated` stamp ("2026-12-05 10:30", local time) as a time; NaN when it has none. */
function stampMs(s: string | undefined): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(s ?? '')
  return m ? new Date(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0)).getTime() : NaN
}

async function labelFor(home: string, id: string): Promise<string> {
  try {
    return labelOf(id, displayNameOf(parseEnvFile(await readFile(botEnvPath(botsDirOf(home), id), 'utf8'))))
  } catch {
    return id
  }
}

export async function gatherSummary(d: SummaryDeps): Promise<Summary> {
  const since = d.now().getTime() - DAY_MS
  const refs = await botRefs({ seeyouraiHome: d.home, includeDeclared: true })
  const boards = (await loadSpaces(refs).catch(() => [] as Awaited<ReturnType<typeof loadSpaces>>)).filter(s => !d.asAgent || mayUse(s.board.agents ?? [], d.asAgent)).map(s => ({ bot: s.label, board: s.board as Board | null }))
  const live = boards.flatMap(b => (b.board ? [{ bot: b.bot, board: b.board }] : []))
  const waitingBy = new Map<string, SummaryCard[]>()
  for (const w of waitingOnHuman(live)) {
    const list = waitingBy.get(w.bot) ?? []
    list.push({ id: w.task.id, title: w.task.title })
    waitingBy.set(w.bot, list)
  }
  const bots: SummaryBot[] = []
  for (const { bot, board } of live) {
    const stamp = (t: { updated: string; created: string }) => stampMs(t.updated || t.created)
    bots.push({
      bot: await labelFor(d.home, bot),
      // A commitment is not plain work: it has its own line on Home ("You said you'd…").
      inProgress: board.tasks.filter(t => t.status.trim().toLowerCase() === 'in progress' && !isCommitment(t)).map(t => ({ id: t.id, title: t.title })),
      done: board.tasks.filter(t => isDone(t.status, board.statuses) && stamp(t) >= since).sort((a, b) => stamp(b) - stamp(a)).map(t => ({ id: t.id, title: t.title })),
      waiting: waitingBy.get(bot) ?? [],
    })
  }
  const unreachable: Summary['unreachable'] = []
  if (d.remote) {
    const remote = await d.remote().catch(() => null)
    if (!remote) unreachable.push({ host: 'the other computers', error: 'they could not be asked (is the dashboard running?)' })
    for (const h of remote?.hosts ?? []) if (!h.reachable) unreachable.push({ host: h.host, error: h.error ?? 'did not answer' })
    for (const r of remote?.bots ?? []) {
      // A peer's lists carry a `waiting` flag (assigned to the person) on Now and Queue cards only.
      bots.push({
        bot: `${r.bot}@${r.host}`,
        inProgress: r.now.filter(c => !c.commitment).map(c => ({ id: c.id, title: c.title })),
        done: (r.done ?? []).filter(c => stampMs(c.updated) >= since).map(c => ({ id: c.id, title: c.title })),
        waiting: [...r.now, ...r.queue].filter(c => c.waiting).map(c => ({ id: c.id, title: c.title })),
      })
    }
  }
  const shown = bots.filter(b => b.inProgress.length || b.done.length || b.waiting.length)
  const sum = (k: 'inProgress' | 'done' | 'waiting') => shown.reduce((n, b) => n + b[k].length, 0)
  return { bots: shown, unreachable, totals: { inProgress: sum('inProgress'), done: sum('done'), waiting: sum('waiting') } }
}

/** Plain text, short: a section per question, one line per bot, lists capped at SUMMARY_CAP with "+N more". No card ids. */
export function summaryText(s: Summary): string {
  const out: string[] = []
  const section = (title: string, key: 'inProgress' | 'done' | 'waiting', total: number) => {
    if (!total) return
    out.push(`${title} (${total}):`)
    let left = SUMMARY_CAP
    let more = 0
    for (const b of s.bots) {
      const cards = b[key]
      if (!cards.length) continue
      const take = cards.slice(0, left)
      left -= take.length
      if (!take.length) { more += cards.length; continue }
      out.push(`  ${b.bot}: ${take.map(c => c.title).join('; ')}${cards.length > take.length ? ` (+${cards.length - take.length} more)` : ''}`)
    }
    if (more) out.push(`  +${more} more on other agents`)
  }
  section('Waiting on you', 'waiting', s.totals.waiting)
  section('In progress', 'inProgress', s.totals.inProgress)
  section('Done in the last 24 hours', 'done', s.totals.done)
  if (!out.length) out.push('Nothing in progress, nothing finished in the last 24 hours, nothing waiting on you.')
  for (const u of s.unreachable) out.push(`Could not reach ${u.host}: ${u.error}`)
  return out.join('\n')
}

/** For machines: the same numbers with the card ids, each list capped at SUMMARY_CAP (the counts stay true). */
export function summaryJson(s: Summary): unknown {
  const cap = (xs: SummaryCard[]) => ({ count: xs.length, cards: xs.slice(0, SUMMARY_CAP) })
  return {
    totals: s.totals,
    bots: s.bots.map(b => ({ bot: b.bot, inProgress: cap(b.inProgress), done: cap(b.done), waiting: cap(b.waiting) })),
    unreachable: s.unreachable,
  }
}
