// The "last N hours" read behind the Usage page's section, GET /api/usage/window and `seeyourai usage --since`:
// the agents' transcripts cut into turns (lib/claude/turn-trace.ts) and the job and clone lines of the ledgers,
// handed to plan/usage-window.ts. Each transcript is folded once and then only its appended bytes.

import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { defaultClaudeProjects } from '../lib/core/harness-home.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { cwdKeys, isJobSessionDir } from '../lib/core/transcript.ts'
import { traceCache, type TraceTurn } from '../lib/claude/turn-trace.ts'
import { canonicalId } from '../lib/core/board-model.ts'
import { boardOf, finishedJobLines, type UsageLine } from '../board/index.ts'
import { localHost, whereOf } from './usage-where.ts'
import { buildWindowReport, type CardInfo, type WindowItem, type WindowReport } from './usage-window.ts'
import type { Job } from '../workers/index.ts'
import { collectFiles, sessionOfFile } from './usage.ts'
import { cloneSessions } from './usage-sources.ts'

export interface WindowOpts {
  hours: number
  now?: Date
  claudeProjectsDir?: string
  bots: Array<{ name: string; dir: string }>
  /** All job records: the jobs with no card, the clones, and the computer of a ledger line from before that was kept. */
  jobs?: readonly Job[]
  /** The `projects` folders of the other Claude accounts (usage-sources.ts). */
  roots?: readonly string[]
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
  const canons: ((id: string) => string)[] = []
  const lines: UsageLine[] = o.ledger ? [...o.ledger] : []
  if (!o.cards || !o.ledger) {
    const seen = new Set<string>()
    for (const b of o.bots) {
      const tb = boardOf(b)
      const d = tb.folder()
      if (seen.has(d)) continue
      seen.add(d)
      const board = await tb.read().catch(() => null)
      const canon = (id: string) => (id ? canonicalId(id, board?.prefix, board?.prefixAliases ?? []) : id)
      canons.push(canon)
      if (board && !o.cards) for (const t of board.tasks) cards.set(canon(t.id).toUpperCase(), { title: t.title, labels: t.labels, status: t.status, updated: t.updated })
      if (!o.ledger) lines.push(...(await tb.usageLines().catch(() => [] as UsageLine[])).map(l => ({ ...l, card: canon(l.card) })))
    }
  }

  // A card id from a job record, as its board says it now (the board may have had another prefix).
  const canonical = (id: string) => canons.reduce((x, canon) => canon(x), id)

  const items: WindowItem[] = []
  const clones = cloneSessions(o.jobs ?? [])
  // A resumed or forked session starts with a copy of the one before: a message counts once, whatever files it is in.
  const counted = new Set<string>()
  const usdOf = (msgs: TraceTurn['msgs']): number => msgs.reduce((n, [at, usd, key]) => {
    if (at < from || at >= to || (key && counted.has(key))) return n
    if (key) counted.add(key)
    return n + usd
  }, 0)
  const folders: [string, string][] = []
  for (const root of new Set([base, ...(o.roots ?? [])])) for (const dir of await readdir(root).catch(() => [] as string[])) folders.push([root, dir])
  for (const [root, dir] of folders) {
    if (isJobSessionDir(dir)) continue // a job's usage comes from its record
    const agent = byEncoded.get(dir)
    if (!agent) continue // only an agent's own project; a clone or job has its own records
    const leads = new Map<string, TraceTurn[]>()
    const subs = new Map<string, TraceTurn['msgs']>()
    for (const f of await collectFiles(join(root, dir))) {
      const st = await stat(f.path).catch(() => null)
      if (!st || st.mtimeMs < from) continue // untouched since the window began: nothing in it
      const trace = await traceCache.read(f.path, undefined)
      if (!trace) continue
      if (f.sub) {
        const session = sessionOfFile(f)
        subs.set(session, [...(subs.get(session) ?? []), ...trace.turns.flatMap(t => t.msgs)])
      } else leads.set(basename(f.path, '.jsonl'), trace.turns)
    }
    const known = (ids: string[]) => (cards.size ? ids.filter(i => cards.has(i.toUpperCase())) : ids)
    for (const session of new Set([...leads.keys(), ...subs.keys()])) {
      const turns = (leads.get(session) ?? []).slice().sort((a, b) => a.start - b.start)
      const extra = new Map<TraceTurn, number>()
      let orphan = 0
      for (const m of subs.get(session) ?? []) {
        const c = usdOf([m])
        if (!c) continue
        const at = m[0]
        // A sub-agent's spend belongs to the turn that was running when it ran.
        let owner: TraceTurn | undefined
        for (const t of turns) if (t.start <= at) owner = t
        if (owner) extra.set(owner, (extra.get(owner) ?? 0) + c)
        else orphan += c
      }
      const clone = clones.get(session)
      // A clone of this computer is told by its transcript; it works for its card.
      const asClone = (usd: number): WindowItem => ({ agent, session: clone!.id, where: { kind: 'clone', host }, kind: 'worker', label: '', cards: clone!.card ? [canonical(clone!.card)] : [], usd })
      for (const t of turns) {
        const usd = usdOf(t.msgs) + (extra.get(t) ?? 0)
        if (usd > 0 && clone && t.start >= clone.since) items.push(asClone(usd))
        else if (usd > 0) items.push({ agent, session, where: { kind: 'session', host }, kind: t.trigger.kind, label: t.trigger.label, cards: known(t.cards), usd })
      }
      if (orphan > 0 && clone) items.push(asClone(orphan))
      else if (orphan > 0) items.push({ agent, session, where: { kind: 'session', host }, kind: 'other', label: 'sub-agent', cards: [], usd: orphan })
    }
  }

  // Jobs, and clones that ran on workers, come from the ledgers and the job records, each once; what ran in a session here is the transcript's.
  for (const l of finishedJobLines(lines, o.jobs ?? [], host)) {
    const w = whereOf(l, host)
    const at = Date.parse(l.at)
    if (!(at >= from && at < to)) continue
    const id = w.clone ?? /^job:(.+)$/.exec(l.key)?.[1] ?? l.key
    items.push({ agent: l.agent || 'unknown', session: id, where: { kind: w.kind, host: w.host }, kind: 'worker', label: '', cards: l.card ? [canonical(l.card)] : [], usd: l.costUsd!, ...(l.approx ? { approx: true } : {}) })
  }
  return buildWindowReport(items, cards, { from, to })
}
