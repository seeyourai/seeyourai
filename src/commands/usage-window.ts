// The "last N hours" read behind the Usage page's section, GET /api/usage/window and `seeyourai usage --since`:
// the agents' transcripts cut into turns (lib/claude/turn-trace.ts) and the job and clone lines of the ledgers,
// handed to lib/bot/usage-window.ts. Each transcript is folded once and then only its appended bytes.

import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { defaultClaudeProjects } from '../lib/core/harness-home.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { cwdKeys } from '../lib/claude/transcript.ts'
import { traceCache, turnCostIn, type TraceTurn } from '../lib/claude/turn-trace.ts'
import { loadBoard } from '../lib/bot/board.ts'
import { canonicalId } from '../lib/bot/board-model.ts'
import { boardDir } from '../lib/bot/board-spaces.ts'
import { readUsageLines, withJobRecords, type UsageLine } from '../lib/bot/board-usage.ts'
import { localHost, whereOf } from '../lib/bot/usage-where.ts'
import { buildWindowReport, type CardInfo, type WindowItem, type WindowReport } from '../lib/bot/usage-window.ts'
import type { Job } from '../lib/jobs/job-store.ts'
import { collectFiles } from './usage.ts'

export interface WindowOpts {
  hours: number
  now?: Date
  claudeProjectsDir?: string
  bots: Array<{ name: string; dir: string }>
  /** All job records: a ledger line from before the host was kept takes it from there. */
  jobs?: () => Promise<Job[]>
  /** Tests: the cards and ledger lines, instead of reading the boards. */
  cards?: ReadonlyMap<string, CardInfo>
  ledger?: readonly UsageLine[]
  host?: string
}

export async function gatherWindow(o: WindowOpts): Promise<WindowReport> {
  const to = (o.now ?? new Date()).getTime()
  const from = to - o.hours * 3_600_000
  const host = o.host ?? localHost()
  const base = expandTilde(o.claudeProjectsDir ?? defaultClaudeProjects())
  const byEncoded = new Map<string, string>()
  for (const b of o.bots) for (const k of cwdKeys(b.dir)) byEncoded.set(k, b.name)

  // Cards and ledgers, read once per distinct board folder.
  const cards = new Map<string, CardInfo>(o.cards ?? [])
  const lines: UsageLine[] = o.ledger ? [...o.ledger] : []
  if (!o.cards || !o.ledger) {
    const seen = new Set<string>()
    for (const b of o.bots) {
      const d = boardDir(b.dir)
      if (seen.has(d)) continue
      seen.add(d)
      const board = await loadBoard(b.dir, b.name).catch(() => null)
      const canon = (id: string) => (id ? canonicalId(id, board?.prefix, board?.prefixAliases ?? []) : id)
      if (board && !o.cards) for (const t of board.tasks) cards.set(canon(t.id).toUpperCase(), { title: t.title, labels: t.labels, status: t.status, updated: t.updated })
      if (!o.ledger) lines.push(...(await readUsageLines(b.dir).catch(() => [] as UsageLine[])).map(l => ({ ...l, card: canon(l.card) })))
    }
  }

  const items: WindowItem[] = []
  let dirs: string[] = []
  try { dirs = await readdir(base) } catch { /* no transcripts */ }
  for (const dir of dirs) {
    const agent = byEncoded.get(dir)
    if (!agent) continue // only an agent's own project; a clone or job has its own records
    const leads = new Map<string, TraceTurn[]>()
    const subs = new Map<string, [number, number][]>()
    for (const f of await collectFiles(join(base, dir))) {
      const st = await stat(f.path).catch(() => null)
      if (!st || st.mtimeMs < from) continue // untouched since the window began: nothing in it
      const trace = await traceCache.read(f.path, undefined)
      if (!trace) continue
      if (f.sub) {
        const session = basename(dirname(dirname(f.path)))
        subs.set(session, [...(subs.get(session) ?? []), ...trace.turns.flatMap(t => t.msgs)])
      } else leads.set(basename(f.path, '.jsonl'), trace.turns)
    }
    const known = (ids: string[]) => (cards.size ? ids.filter(i => cards.has(i.toUpperCase())) : ids)
    for (const session of new Set([...leads.keys(), ...subs.keys()])) {
      const turns = (leads.get(session) ?? []).slice().sort((a, b) => a.start - b.start)
      const extra = new Map<TraceTurn, number>()
      let orphan = 0
      for (const [at, c] of subs.get(session) ?? []) {
        if (at < from || at >= to) continue
        // A sub-agent's spend belongs to the turn that was running when it ran.
        let owner: TraceTurn | undefined
        for (const t of turns) if (t.start <= at) owner = t
        if (owner) extra.set(owner, (extra.get(owner) ?? 0) + c)
        else orphan += c
      }
      for (const t of turns) {
        const usd = turnCostIn(t, from, to) + (extra.get(t) ?? 0)
        if (usd > 0) items.push({ agent, session, where: { kind: 'session', host }, kind: t.trigger.kind, label: t.trigger.label, cards: known(t.cards), usd })
      }
      if (orphan > 0) items.push({ agent, session, where: { kind: 'session', host }, kind: 'other', label: 'sub-agent', cards: [], usd: orphan })
    }
  }

  // Jobs and clones that ran elsewhere come from the ledgers (and job records); an agent's own session is the transcript's.
  const filled = o.jobs ? withJobRecords(lines, await o.jobs().catch(() => [] as Job[]), host) : lines
  const seenKeys = new Set<string>()
  for (const l of filled) {
    const w = whereOf(l, host)
    const at = Date.parse(l.at)
    if (w.kind === 'session' || l.costUsd === null || !(at >= from && at < to) || seenKeys.has(l.key)) continue
    seenKeys.add(l.key)
    const id = w.clone ?? /^job:(.+)$/.exec(l.key)?.[1] ?? l.key
    items.push({ agent: l.agent || 'unknown', session: id, where: { kind: w.kind, host: w.host }, kind: 'worker', label: '', cards: l.card ? [l.card] : [], usd: l.costUsd, ...(l.approx ? { approx: true } : {}) })
  }
  return buildWindowReport(items, cards, { from, to })
}
