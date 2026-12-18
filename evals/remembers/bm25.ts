// The baseline search for the remembers suite: plain BM25 text search over an agent's note files, no dependencies.
// Usage (from the brain folder, or with REMEMBERS_BRAIN set): bun evals/remembers/bm25.ts [--min-score X] [--top N] "<message>"
// Prints note names, best first, one per line with the score. Prints nothing when no note scores at least --min-score.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Common English words that carry no meaning for a search. Short on purpose: a baseline, not a tuned retriever.
const STOP = new Set(('a an and are as at be but by can do does for from get go got had has have how i if in into is it its just me my ' +
  'need no not now of on or our so that the their them then there they this to too up us was we what when where which who why will ' +
  'with you your one any some all again any back off out over still keep keeps much many more most very really should could would').split(' '))

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(t => t.length > 1 && !STOP.has(t))
}

export type Doc = { name: string; terms: string[] }

/** Note files only: MEMORY.md and the topic indexes are lists of other notes, not answers. */
export function readNotes(brain: string): Doc[] {
  const dir = join(brain, 'memory')
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(f => f.endsWith('.md') && f !== 'MEMORY.md' && !f.startsWith('index-')).sort()
    .map(f => ({ name: f.replace(/\.md$/, ''), terms: tokens(readFileSync(join(dir, f), 'utf8')) }))
}

export function bm25(docs: Doc[], query: string, k1 = 1.2, b = 0.75): { name: string; score: number }[] {
  const q = [...new Set(tokens(query))]
  if (!q.length || !docs.length) return []
  const avg = docs.reduce((a, d) => a + d.terms.length, 0) / docs.length
  const df = new Map<string, number>()
  for (const d of docs) for (const t of new Set(d.terms)) df.set(t, (df.get(t) ?? 0) + 1)
  const out: { name: string; score: number }[] = []
  for (const d of docs) {
    const tf = new Map<string, number>()
    for (const t of d.terms) tf.set(t, (tf.get(t) ?? 0) + 1)
    let s = 0
    for (const t of q) {
      const f = tf.get(t)
      if (!f) continue
      const n = df.get(t)!
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.terms.length) / avg)))
    }
    if (s > 0) out.push({ name: d.name, score: s })
  }
  return out.sort((x, y) => y.score - x.score || x.name.localeCompare(y.name))
}

/** The default bar a note must clear to be offered at all. Fixed, not fitted per question: see evals/README.md. */
export const DEFAULT_MIN_SCORE = 4

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const opt = (name: string, d: number) => { const i = argv.indexOf(name); if (i < 0) return d; const v = Number(argv[i + 1]); argv.splice(i, 2); return v }
  const min = opt('--min-score', DEFAULT_MIN_SCORE), top = opt('--top', 10)
  const message = argv.join(' ')
  const brain = process.env.REMEMBERS_BRAIN || process.cwd()
  for (const r of bm25(readNotes(brain), message).filter(r => r.score >= min).slice(0, top)) console.log(`${r.name}\t${r.score.toFixed(2)}`)
}
