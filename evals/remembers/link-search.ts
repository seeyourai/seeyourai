// The brain link's note search (src/lib/bot/brain-link.ts searchNotes) as a remembers search command, to score it
// against the plain BM25 baseline: bun evals/remembers/run.ts --search --cmd "bun evals/remembers/link-search.ts" --label link
// Runs in the brain folder (or $REMEMBERS_BRAIN); prints note names, best first, one per line.
import { searchNotes } from '../../src/lib/bot/brain-link.ts'

if (import.meta.main) {
  const brain = process.env.REMEMBERS_BRAIN || process.cwd()
  const message = process.argv.slice(2).join(' ')
  const hits = await searchNotes(brain, message).catch(() => [])
  for (const h of hits) console.log(`${h.name}\t${h.score.toFixed(2)}`)
}
