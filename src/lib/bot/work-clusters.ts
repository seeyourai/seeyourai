// Skills from repeated work: find one kind of task an agent keeps doing the same way, on three or more separate days,
// so the nightly dream can propose a skill made from those examples (commands/dream-skills.ts). The memory-note
// clusters (skill-clusters.ts) stay a second signal; when there is repeated work, it wins. No model here.
//
// What counts as a piece of work (a "unit"):
//   - a job the agent sent or that carries its brain (`<home>/jobs/j-*.json`, the ones still kept, about 30 days):
//     its title (the brief's first line, without a card id), the start of its brief, the folders its commits touched
//     (the diff stat, never contents) and, for the model only, the start of its result;
//   - a window of the agent's own session work the dream read (dream-session.ts): the files it worked on and the
//     commands it ran. The dream keeps a short line per window in `<data>/dream/work-log.jsonl` as it reads the day,
//     so no transcript is read twice and none is read here.
//
// How repeated work is found:
//   1. Each unit's TOPIC words come from its title (a job) or the names of the files it touched (a session window).
//      General words are dropped (skill-clusters.ts termsOf), and so is a word in more than half of the units once
//      there are 8 (the words every brief repeats).
//   2. Every topic word 3 or more units share is a candidate. Two of those units are TIED when they share another
//      topic word, a word from the start of their briefs, or a folder they touched. Units tied to fewer than two
//      others are dropped, loosest first (as for notes).
//   3. What is left is repeated work only when it falls on 3 or more separate days: three jobs sent the same afternoon
//      are one piece of work, not a habit. A one-off task never makes a cluster.
//   4. Clusters are scored by days, size and ties; one that mostly repeats a better one is dropped. A skill that already
//      covers it, or a cluster proposed before (the same word, or half the same units), is skipped.

import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { localDay } from '../jobs/learning-review.ts'
import { dreamDir } from './dream-log-file.ts'
import type { DreamItem } from './dream-read.ts'
import { coveringSkill, isCraftNote, proposedBefore, termsOf, type MemNote, type OwnSkill, type PastCluster } from './skill-clusters.ts'

export interface WorkUnit {
  /** `job:<id>` or `session:<session>:<window start>`. */
  id: string
  source: 'job' | 'session'
  at: number
  /** The job's title (its brief's first line, card id cut); empty for a session window. */
  title: string
  /** Topic words (the title's, or the touched files' names). */
  terms: string[]
  /** Words from the start of the brief: they tie two units, never name a topic. */
  extra: string[]
  /** Folders it touched (`src/game/levels`), the last two parts of each. */
  areas: string[]
  /** What the model is shown of it: the brief's start and the result's start (a job), or the steps (a session window). */
  text: string
  /** A job's outside label and the computer it ran on, from its record (whether a skill made from it may be saved on its own). */
  outside?: string
  worker?: string
  /** The job could reach outside text (web, hosts, a repo, a browser): set from its record. */
  opens?: true
}

export interface WorkCluster {
  term: string
  label: string[]
  /** The units, most tied first, at most WORK_MAX. */
  units: WorkUnit[]
  /** The separate local days they fall on, oldest first. */
  days: string[]
  ties: number
  score: number
}

/** Repeated work: the same kind of task on this many separate days. */
export const REPEAT_DAYS = 3
export const WORK_MIN = 3
export const WORK_MAX = 8
/** A word in more than this share of the units is a word every brief repeats (once there are BOILERPLATE_FROM units). */
const MAX_SHARE = 0.5
const BOILERPLATE_FROM = 8
const BRIEF_HEAD = 600
const TEXT_MAX = 1500
const RESULT_MAX = 600
const LOG_KEEP = 400
const LOG_DAYS = 45

// Path and command words that say nothing about the kind of work.
const PATH_STOP = new Set(`src lib test tests spec specs ts tsx js jsx mjs cjs json md txt yml yaml toml lock index main app dist build node_modules
tmp temp var private user users home usr bin etc opt library volumes development dev repo repos git github www public assets static
readme changelog package bun npm npx node pnpm yarn cat ls cd grep rg sed awk echo head tail find wc mkdir rm mv cp ok fail failed`.split(/\s+/).filter(Boolean))

const words = (text: string): string[] => [...termsOf(text)].filter(w => !PATH_STOP.has(w))

/** The title of a brief: its first line, without a card's "Task ABC-123:" and cut to 120 characters. */
export function briefTitle(prompt: string): string {
  const first = (prompt.split('\n').find(l => l.trim()) ?? '').trim()
  return first.replace(/^task\s+[A-Za-z]+-\d+:\s*/i, '').replace(/^#+\s*/, '').slice(0, 120)
}

/** A file path's folder as its last two parts (`src/game/levels/one.ts` -> `game/levels`), or null for a file at the top. */
export function areaOf(path: string): string | null {
  const parts = path.replace(/\\/g, '/').split('/').filter(p => p && p !== '.' && p !== '..')
  parts.pop()
  const kept = parts.filter(p => !PATH_STOP.has(p.toLowerCase()) && !p.startsWith('.'))
  return kept.length ? kept.slice(-2).join('/').toLowerCase() : null
}

/** The topic words of file paths: the folder names and the file's name, no extension. */
export function pathWords(paths: readonly string[]): string[] {
  const out = new Set<string>()
  for (const p of paths) {
    const parts = p.replace(/\\/g, '/').split('/').filter(Boolean).slice(-3)
    for (const w of words(parts.join(' ').replace(/\.[a-z0-9]+$/i, ''))) out.add(w)
  }
  return [...out]
}

// ---------------------------------------------------------------- jobs

/** The agent's jobs as units: every job it started or that carries its brain, with a brief, still in the jobs folder. */
export function jobUnits(jobsDir: string, agent: string): WorkUnit[] {
  let names: string[] = []
  try { names = readdirSync(jobsDir).filter(n => /^j-[0-9a-z]+\.json$/.test(n)) } catch { return [] }
  const out: WorkUnit[] = []
  for (const n of names) {
    let j: { id?: unknown; agent?: unknown; startedBy?: unknown; prompt?: unknown; createdAt?: unknown; result?: unknown; outside?: unknown; worker?: unknown; web?: unknown; allowHosts?: unknown; repo?: unknown; needs?: unknown; diffStat?: { top?: { path?: unknown }[] } }
    try { j = JSON.parse(readFileSync(join(jobsDir, n), 'utf8')) as typeof j } catch { continue }
    if (typeof j.id !== 'string' || typeof j.prompt !== 'string' || typeof j.createdAt !== 'number') continue
    if (j.agent !== agent && j.startedBy !== agent) continue
    const title = briefTitle(j.prompt)
    if (!title) continue
    const paths = (j.diffStat?.top ?? []).map(f => (typeof f?.path === 'string' ? f.path : '')).filter(Boolean)
    const rest = j.prompt.slice(j.prompt.indexOf(title) + title.length, BRIEF_HEAD)
    const result = typeof j.result === 'string' ? j.result.trim().slice(0, RESULT_MAX) : ''
    out.push({
      id: `job:${j.id}`, source: 'job', at: j.createdAt, title,
      terms: words(title), extra: words(rest),
      areas: [...new Set(paths.map(areaOf).filter((a): a is string => !!a))],
      // The card id is not part of the work: the first line is shown as its title.
      text: `${j.prompt.replace(/^\s*task\s+[A-Za-z]+-\d+:\s*/i, '').slice(0, TEXT_MAX)}${result ? `\n\nWhat it reported: ${result}` : ''}`,
      ...(typeof j.outside === 'string' ? { outside: j.outside } : {}), ...(typeof j.worker === 'string' ? { worker: j.worker } : {}),
      ...(j.web === true || (Array.isArray(j.allowHosts) && j.allowHosts.length > 0) || (typeof j.repo === 'string' && j.repo !== '') || (Array.isArray(j.needs) && j.needs.includes('browser')) ? { opens: true as const } : {}),
    })
  }
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

// ---------------------------------------------------------------- session windows (the dream's work log)

export const workLogPath = (home: string, agent: string): string => join(dreamDir(home, agent), 'work-log.jsonl')

/** The file paths a session window's lines name: Read/Write/Edit targets and path-like words of commands. */
export function sessionPaths(text: string): string[] {
  const out = new Set<string>()
  for (const line of text.split(' · ')) {
    const m = /^(\w+): (.*) \[(?:ok|failed)\]$/.exec(line.trim())
    if (!m) continue
    if (m[1] === 'Bash') { for (const w of m[2]!.split(/\s+/)) if (/^[\w.~-]*\/[\w./-]+\.\w+$/.test(w)) out.add(w) } else if (m[2]!.includes('/')) out.add(m[2]!)
  }
  return [...out]
}

/** The session windows the dream read tonight, one unit per window (its parts joined). */
export function sessionUnits(items: readonly DreamItem[]): WorkUnit[] {
  const byWindow = new Map<string, DreamItem[]>()
  for (const it of items) {
    if (it.source !== 'session') continue
    const key = it.id.replace(/:\d+$/, '')
    byWindow.set(key, [...(byWindow.get(key) ?? []), it])
  }
  const out: WorkUnit[] = []
  for (const [key, parts] of byWindow) {
    const text = parts.sort((a, b) => a.id.localeCompare(b.id)).map(p => p.text).join(' · ')
    const paths = sessionPaths(text)
    if (!paths.length) continue
    out.push({ id: `session:${key}`, source: 'session', at: Date.parse(parts[0]!.ts), title: '', terms: pathWords(paths), extra: [], areas: [...new Set(paths.map(areaOf).filter((a): a is string => !!a))], text: text.slice(0, TEXT_MAX) })
  }
  return out
}

export function readWorkLog(home: string, agent: string): WorkUnit[] {
  let raw = ''
  try { raw = readFileSync(workLogPath(home, agent), 'utf8') } catch { return [] }
  const out = new Map<string, WorkUnit>()
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue
    try {
      const u = JSON.parse(l) as WorkUnit
      if (typeof u?.id === 'string' && typeof u.at === 'number' && Array.isArray(u.terms) && Array.isArray(u.areas)) out.set(u.id, { ...u, extra: Array.isArray(u.extra) ? u.extra : [], title: u.title ?? '', text: u.text ?? '' })
    } catch { /* a torn line */ }
  }
  return [...out.values()]
}

/** Keeps tonight's session windows in the work log (a window seen before is not added twice); old lines are dropped. */
export function recordSessionWork(home: string, agent: string, items: readonly DreamItem[], now: number): number {
  const fresh = sessionUnits(items)
  if (!fresh.length) return 0
  const have = readWorkLog(home, agent)
  const known = new Set(have.map(u => u.id))
  const add = fresh.filter(u => !known.has(u.id))
  if (!add.length) return 0
  mkdirSync(dreamDir(home, agent), { recursive: true, mode: 0o700 })
  const cutoff = now - LOG_DAYS * 24 * 3600_000
  const all = [...have, ...add]
  if (all.length > LOG_KEEP || have.some(u => u.at < cutoff)) {
    const kept = all.filter(u => u.at >= cutoff).slice(-LOG_KEEP)
    writeFileSync(workLogPath(home, agent), kept.map(u => JSON.stringify(u)).join('\n') + (kept.length ? '\n' : ''), { mode: 0o600 })
  } else appendFileSync(workLogPath(home, agent), add.map(u => `${JSON.stringify(u)}\n`).join(''), { mode: 0o600 })
  return add.length
}

// ---------------------------------------------------------------- clusters

const jaccard = (a: readonly string[], b: readonly string[]): number => {
  const sa = new Set(a)
  const inter = b.filter(x => sa.has(x)).length
  const union = new Set([...a, ...b]).size
  return union === 0 ? 0 : inter / union
}

/** Every repeated-work cluster in the units, best first. */
export function findWorkClusters(units: readonly WorkUnit[]): WorkCluster[] {
  const df = new Map<string, number>()
  for (const u of units) for (const t of new Set([...u.terms, ...u.extra])) df.set(t, (df.get(t) ?? 0) + 1)
  const maxDf = units.length >= BOILERPLATE_FROM ? Math.max(WORK_MIN, Math.floor(units.length * MAX_SHARE)) : Infinity
  const ok = (x: string) => (df.get(x) ?? 0) <= maxDf
  const topicDf = new Map<string, number>()
  for (const u of units) for (const t of new Set(u.terms)) topicDf.set(t, (topicDf.get(t) ?? 0) + 1)
  const tied = (a: WorkUnit, b: WorkUnit, t: string): boolean => {
    if (a.areas.some(x => b.areas.includes(x))) return true
    const bw = new Set([...b.terms, ...b.extra])
    for (const x of new Set([...a.terms, ...a.extra])) if (x !== t && bw.has(x) && ok(x)) return true
    return false
  }
  const found: WorkCluster[] = []
  for (const [t, count] of topicDf) {
    if (count < WORK_MIN || !ok(t)) continue
    let kept = units.filter(u => u.terms.includes(t))
    const tiesIn = (set: readonly WorkUnit[]): Map<string, number> => {
      const m = new Map<string, number>()
      for (let i = 0; i < set.length; i++) for (let j = i + 1; j < set.length; j++) {
        if (!tied(set[i]!, set[j]!, t)) continue
        m.set(set[i]!.id, (m.get(set[i]!.id) ?? 0) + 1)
        m.set(set[j]!.id, (m.get(set[j]!.id) ?? 0) + 1)
      }
      return m
    }
    let tieCount = tiesIn(kept)
    const need = (set: readonly WorkUnit[]) => Math.min(2, set.length - 1)
    while (kept.some(u => (tieCount.get(u.id) ?? 0) < need(kept))) {
      kept = kept.filter(u => (tieCount.get(u.id) ?? 0) >= need(kept))
      tieCount = tiesIn(kept)
    }
    if (kept.length < WORK_MIN) continue
    const days = [...new Set(kept.map(u => localDay(u.at)))].sort()
    if (days.length < REPEAT_DAYS) continue
    // The most tied first, and a spread over days: the newest of each day first, so the examples are not one afternoon.
    kept.sort((a, b) => (tieCount.get(b.id) ?? 0) - (tieCount.get(a.id) ?? 0) || b.at - a.at || a.id.localeCompare(b.id))
    const top = kept.slice(0, WORK_MAX).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
    const ties = [...tieCount.values()].reduce((a, b) => a + b, 0) / 2
    const share = new Map<string, number>()
    for (const u of top) for (const x of new Set(u.terms)) if (x !== t && ok(x)) share.set(x, (share.get(x) ?? 0) + 1)
    const more = [...share].filter(([, c]) => c >= Math.max(2, Math.ceil(top.length / 2))).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([x]) => x)
    const pairs = top.length * (top.length - 1) / 2
    found.push({ term: t, label: [t, ...more], units: top, days, ties, score: days.length * 3 + top.length + more.length + (4 * Math.min(ties, pairs)) / pairs })
  }
  found.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term))
  const out: WorkCluster[] = []
  for (const c of found) {
    const ids = c.units.map(u => u.id)
    if (!out.some(o => jaccard(o.units.map(u => u.id), ids) >= 0.6 || o.label.includes(c.term))) out.push(c)
  }
  return out
}

/** The best repeated-work cluster no skill covers and the dream did not propose before, or null. */
export function pickWorkCluster(units: readonly WorkUnit[], skills: readonly OwnSkill[], past: readonly PastCluster[]): WorkCluster | null {
  for (const c of findWorkClusters(units)) if (!coveringSkill(c, skills) && !proposedBefore({ term: c.term, slugs: c.units.map(u => u.id) }, past)) return c
  return null
}

/** The craft notes on the same kind of work (they share one of its words), the closest first, at most `max`. */
export function relatedNotes(c: Pick<WorkCluster, 'term' | 'label'>, notes: readonly MemNote[], max = 5): MemNote[] {
  const scored: { n: MemNote; s: number }[] = []
  for (const n of notes) {
    if (!isCraftNote(n)) continue
    const t = termsOf(`${n.slug.replace(/-/g, ' ')} ${n.title} ${n.description}`)
    const s = c.label.filter(x => t.has(x)).length
    if (s === 0) continue
    scored.push({ n, s: s + (t.has(c.term) ? 1 : 0) })
  }
  return scored.sort((a, b) => b.s - a.s || a.n.slug.localeCompare(b.n.slug)).slice(0, max).map(x => x.n)
}

/** "12-03, 12-09 and 12-14": the days, as the owner reads them. */
export function dayList(days: readonly string[]): string {
  const short = days.map(d => d.slice(5))
  return short.length <= 1 ? short.join('') : `${short.slice(0, -1).join(', ')} and ${short[short.length - 1]}`
}
