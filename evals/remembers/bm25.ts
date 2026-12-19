// The baseline search for the remembers suite: plain BM25 text search over an agent's note files (src/lib/core/bm25.ts).
// Usage (from the brain folder, or with REMEMBERS_BRAIN set): bun evals/remembers/bm25.ts [--min-score X] [--top N] "<message>"
// Prints note names, best first, one per line with the score. Prints nothing when no note scores at least --min-score.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { bm25Scores, tokens } from '../../src/lib/core/bm25.ts'

export { tokens }

export type Doc = { name: string; terms: string[] }

/** Note files only: MEMORY.md and the topic indexes are lists of other notes, not answers. */
export function readNotes(brain: string): Doc[] {
  const dir = join(brain, 'memory')
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(f => f.endsWith('.md') && f !== 'MEMORY.md' && !f.startsWith('index-')).sort()
    .map(f => ({ name: f.replace(/\.md$/, ''), terms: tokens(readFileSync(join(dir, f), 'utf8')) }))
}

export function bm25(docs: Doc[], query: string, k1 = 1.2, b = 0.75): { name: string; score: number }[] {
  const scores = bm25Scores(docs, query, k1, b)
  return docs.map((d, i) => ({ name: d.name, score: scores[i]! })).filter(r => r.score > 0)
    .sort((x, y) => y.score - x.score || x.name.localeCompare(y.name))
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
