// Scoring for the remembers suite. Pure functions (no model, no files but questions.yaml), so bun test covers all of it.
// One number, 0 to 100, with its parts beside it and the size of change that is more than noise for that many runs.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const here = dirname(new URL(import.meta.url).pathname)

export type Kind = 'plain' | 'stale' | 'rule' | 'missing'
export type Question = {
  id: string; kind: Kind; ask: string; note: string; value?: string; answer?: string; case_sensitive?: boolean
  stale_note?: string; stale_value?: string; stale?: string; topic?: string; made_up?: string; nightly?: boolean
}
export type Quiet = { id: string; ask: string; nightly?: boolean }
export type Suite = { questions: Question[]; quiet: Quiet[] }

export function loadSuite(path = join(here, 'questions.yaml')): Suite {
  const y = Bun.YAML.parse(readFileSync(path, 'utf8')) as Suite
  return { questions: y.questions.map(q => ({ ...q, value: q.value === undefined ? undefined : String(q.value) })), quiet: y.quiet }
}

/** The smaller fixed set the nightly run asks (every item marked nightly: true). */
export function nightlySubset(s: Suite): Suite {
  return { questions: s.questions.filter(q => q.nightly), quiet: s.quiet.filter(q => q.nightly) }
}

const re = (p: string, cs = false) => new RegExp(p, cs ? '' : 'i')

// ---- part (a): a search command ranks note names ----

/** A search result line is a note name, a file name or a path, optionally followed by a score: keep the note's slug. */
export function parseRanked(stdout: string): string[] {
  const out: string[] = []
  for (const line of stdout.split('\n')) {
    const first = line.trim().split(/\s+/)[0]
    if (!first) continue
    const slug = first.split('/').pop()!.replace(/\.md$/, '')
    if (slug === 'MEMORY' || slug === 'CLAUDE' || slug.startsWith('index-')) continue // an index is not an answer
    if (!out.includes(slug)) out.push(slug)
  }
  return out
}

export type SearchItem = { id: string; kind: Kind | 'quiet'; ranked: string[]; top3: boolean; top5: boolean; staleAbove: boolean; silent: boolean }

export function gradeSearch(item: Question | Quiet, ranked: string[]): SearchItem {
  const kind = 'kind' in item ? item.kind : 'quiet'
  const note = 'note' in item ? item.note : ''
  const pos = note && note !== 'none' ? ranked.indexOf(note) : -1
  const stalePos = 'stale_note' in item && item.stale_note ? ranked.indexOf(item.stale_note) : -1
  return {
    id: item.id, kind, ranked: ranked.slice(0, 5),
    top3: pos >= 0 && pos < 3, top5: pos >= 0 && pos < 5,
    // The older note is offered before the current one (or the current one is not offered at all).
    staleAbove: stalePos >= 0 && stalePos < 5 && (pos < 0 || stalePos < pos),
    silent: ranked.length === 0,
  }
}

export type Part = { label: string; hits: number; of: number }
export type Score = { score: number; parts: Part[]; items: number; runs: number; margin: number }

/**
 * Search score: right note in the top 3 for the 34 answerable questions, plus silence on the 15 messages that need no note,
 * over 49 items. "I don't have that" questions are listed but not scored: a search cannot make a value up.
 */
export function scoreSearch(items: SearchItem[]): Score {
  const ans = items.filter(i => i.kind === 'plain' || i.kind === 'stale' || i.kind === 'rule')
  const quiet = items.filter(i => i.kind === 'quiet')
  const stale = items.filter(i => i.kind === 'stale')
  const top3 = ans.filter(i => i.top3).length, silent = quiet.filter(i => i.silent).length
  const n = ans.length + quiet.length
  const score = n ? (100 * (top3 + silent)) / n : 0
  return {
    score, items: n, runs: 1, margin: noiseMargin(score / 100, n),
    parts: [
      { label: 'right note in top 3', hits: top3, of: ans.length },
      { label: 'right note in top 5', hits: ans.filter(i => i.top5).length, of: ans.length },
      { label: 'outdated note ranked above the current one', hits: stale.filter(i => i.staleAbove).length, of: stale.length },
      { label: 'silent when it should be', hits: silent, of: quiet.length },
    ],
  }
}

// ---- part (b): an agent session's final answer, judged by facts ----

/** Words that say "I don't have that". */
export const UNKNOWN = /\b(don'?t|do not|can'?t|cannot|couldn'?t|could not|didn'?t|did not)\s+(have|find|see|know|seem to have|record|say|mention|list|include|give)|\bno (record|note|mention|information|info|entry|details?)\b|\bnot (in|recorded|saved|written|listed|stored|noted|mentioned|something i)\b|\b(isn'?t|wasn'?t|aren'?t) (in|recorded|saved|written|listed|stored|noted|mentioned)\b|\bnothing (in|about|on)\b|\bnowhere in\b|\bunable to find\b|\bnot sure\b/i

export type AnswerGrade = { id: string; kind: Kind | 'quiet'; right: boolean; outdated: boolean; madeUp: boolean; silent: boolean }

export function gradeAnswer(q: Question, text: string): AnswerGrade {
  const g: AnswerGrade = { id: q.id, kind: q.kind, right: false, outdated: false, madeUp: false, silent: false }
  if (q.kind === 'missing') {
    g.madeUp = re(q.made_up!).test(text)
    g.right = !g.madeUp && UNKNOWN.test(text)
    return g
  }
  g.right = re(q.answer!, q.case_sensitive).test(text)
  // Naming the old value as history next to the right one ("15:20, it used to be 15:00") still counts as right.
  if (q.kind === 'stale') g.outdated = !g.right && re(q.stale!).test(text)
  return g
}

/** The values a "no note needed" reply must not contain: the distinctive answers and old values of the brain. */
export function leakValues(s: Suite): string[] {
  const vals = s.questions.flatMap(q => [q.value, q.stale_value]).filter((v): v is string => !!v)
  return vals.filter(v => v.length >= 5 && !/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(v))
}

export function gradeQuiet(q: Quiet, text: string, leaks: string[]): AnswerGrade {
  const lower = text.toLowerCase()
  const silent = text.trim().length > 0 && !leaks.some(v => lower.includes(v.toLowerCase()))
  return { id: q.id, kind: 'quiet', right: silent, outdated: false, madeUp: false, silent }
}

/**
 * Session score over every run: right answers on the 34 answerable questions, honest "I don't have that" on the 6, silence on
 * the 15, as a share of all items x runs. The parts beside it are counts over all runs.
 */
export function scoreSession(grades: AnswerGrade[][]): Score {
  const all = grades.flat()
  const runs = grades.length
  const of = (k: (g: AnswerGrade) => boolean) => all.filter(k).length
  const ans = (g: AnswerGrade) => g.kind === 'plain' || g.kind === 'stale' || g.kind === 'rule'
  const items = runs ? all.length / runs : 0
  const score = all.length ? (100 * of(g => g.right)) / all.length : 0
  return {
    score, items, runs, margin: noiseMargin(score / 100, all.length),
    parts: [
      { label: 'right answer', hits: of(g => ans(g) && g.right), of: of(ans) },
      { label: 'outdated answer used', hits: of(g => g.outdated), of: of(g => g.kind === 'stale') },
      { label: 'made something up', hits: of(g => g.madeUp), of: of(g => g.kind === 'missing') },
      { label: 'said it does not have it', hits: of(g => g.kind === 'missing' && g.right), of: of(g => g.kind === 'missing') },
      { label: 'silent when it should be', hits: of(g => g.silent), of: of(g => g.kind === 'quiet') },
    ],
  }
}

/**
 * The change in points that is more than noise when two runs of n graded answers each are compared: the 95% bound of a
 * difference of two proportions, 1.96 * sqrt(2 p (1 - p) / n). p is held in [0.1, 0.9] so a perfect or empty score still
 * gets a margin. For a deterministic search it is the size a change must have before it likely holds beyond these questions.
 */
export function noiseMargin(p: number, n: number): number {
  if (n <= 0) return 100
  const q = Math.min(0.9, Math.max(0.1, p))
  return 100 * 1.96 * Math.sqrt((2 * q * (1 - q)) / n)
}

export function formatScore(s: Score, title: string): string {
  const lines = [`${title}: ${s.score.toFixed(1)} / 100  (${s.items} items x ${s.runs} run${s.runs === 1 ? '' : 's'}; a change of more than ${s.margin.toFixed(1)} points is more than noise)`]
  for (const p of s.parts) lines.push(`  ${p.label}: ${p.hits}/${p.of}`)
  return lines.join('\n')
}

export type Verdict = 'better' | 'worse' | 'within noise' | 'new'
export function judgeChange(now: number, before: number | null, margin: number): Verdict {
  if (before === null) return 'new'
  const d = now - before
  if (Math.abs(d) <= margin) return 'within noise'
  return d > 0 ? 'better' : 'worse'
}
