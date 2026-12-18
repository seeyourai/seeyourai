// The remembers suite: does an agent find the right note when a person asks in their own words? Two ways to run it:
//   --search [--cmd "<command>"] [--label <name>]    no model, seconds. The command gets the message as its last argument, runs
//                                                    in the brain folder (also in $REMEMBERS_BRAIN), prints note names best first.
//                                                    Default: the BM25 baseline, label "bm25".
//   (no --search) [--model haiku] [--runs N] [--nightly]   a real `claude -p` session per question (session.ts)
// Common: --out <dir> (traces and result.json), --only <id-part>, --record, --compare <sha|last>.
// Prints one score 0..100 with its parts; --record writes it to the eval ledger (evals/ledger.ts); --compare judges the change
// against the margin of noise and exits 5 when the score dropped by more than that.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { appendEntries, baselineRun, flagValue, gitSha, ledgerPath, readLedger, type LedgerEntry } from '../ledger.ts'
import { DEFAULT_SEED, writeBrain } from './brain.ts'
import { formatScore, gradeAnswer, gradeQuiet, gradeSearch, judgeChange, leakValues, loadSuite, nightlySubset, parseRanked,
  scoreSearch, scoreSession, type AnswerGrade, type Question, type Quiet, type Score, type SearchItem, type Suite } from './score.ts'
import { askOnce } from './session.ts'

const here = dirname(new URL(import.meta.url).pathname)
const repo = join(here, '..', '..')

/** Run a search command for one message, in the brain folder. The message is passed as one argument, never through a shell. */
export function runSearch(cmd: string, brain: string, message: string): string[] {
  const r = Bun.spawnSync(['bash', '-c', `${cmd} "$1"`, 'remembers', message], { cwd: brain, env: { ...process.env, REMEMBERS_BRAIN: brain }, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`search command failed (${r.exitCode}): ${r.stderr.toString().trim().slice(0, 300)}`)
  return parseRanked(r.stdout.toString())
}

export function searchSuite(suite: Suite, cmd: string, brain: string): SearchItem[] {
  return [...suite.questions, ...suite.quiet].map(item => gradeSearch(item, runSearch(cmd, brain, item.ask)))
}

/** Ledger lines: the score (passRate = score / 100) and each part as a share, all labelled with the suite and the model or search label. */
export function toEntries(s: Score, suite: string, model: string, date: string, sha: string, tokens: number | null, costUsd: number | null): LedgerEntry[] {
  const line = (c: string, rate: number): LedgerEntry => ({ date, sha, suite, case: c, model, passRate: rate, runs: s.runs, tokens, costUsd })
  return [line('score', s.score / 100), ...s.parts.map(p => line(p.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase(), p.of ? p.hits / p.of : 0))]
}

/** Compare with an earlier recorded run of the same suite and model (or search label). Returns 5 when the score dropped by more than noise. */
export function compareWithLedger(now: LedgerEntry[], s: Score, ledger: LedgerEntry[], ref: string, log: (x: string) => void): number {
  const suite = now[0]!.suite, model = now[0]!.model
  const before = baselineRun(ledger.filter(e => e.model === model), ref, suite)
  if (!before.length) { log(`compare: no earlier ${suite} run for ${model} matching "${ref}" in the ledger; nothing to compare`); return 0 }
  log(`compare vs ${ref} (${before[0]!.sha}, ${before[0]!.date}, ${before[0]!.runs} run(s))`)
  for (const e of now) {
    const b = before.find(x => x.case === e.case)
    const fmt = (x: number) => (e.case === 'score' ? (x * 100).toFixed(1) : `${Math.round(x * 100)}%`)
    log(`  ${e.case}: ${b ? fmt(b.passRate) : '-'} -> ${fmt(e.passRate)}`)
  }
  const b = before.find(x => x.case === 'score')
  const v = judgeChange(s.score, b ? b.passRate * 100 : null, s.margin)
  log(`score change: ${b ? (s.score - b.passRate * 100).toFixed(1) : '-'} points, ${v} (noise margin ${s.margin.toFixed(1)})`)
  return v === 'worse' ? 5 : 0
}

function finish(s: Score, suite: string, model: string, argv: string[], tokens: number | null, costUsd: number | null): number {
  const entries = toEntries(s, suite, model, new Date().toISOString(), gitSha(repo), tokens, costUsd)
  let code = 0
  const ref = flagValue(argv, '--compare')
  if (ref) code = compareWithLedger(entries, s, readLedger(ledgerPath()), ref, console.log)
  if (argv.includes('--record')) { appendEntries(ledgerPath(), entries); console.log(`recorded ${entries.length} line(s) in ${ledgerPath()}`) }
  return code
}

async function main(argv: string[]): Promise<number> {
  const only = flagValue(argv, '--only')
  let suite = loadSuite()
  const nightly = argv.includes('--nightly')
  if (nightly) suite = nightlySubset(suite)
  if (only) suite = { questions: suite.questions.filter(q => q.id.includes(only)), quiet: suite.quiet.filter(q => q.id.includes(only)) }
  const out = flagValue(argv, '--out') ?? mkdtempSync(join(tmpdir(), 'sya-remembers-out-'))
  mkdirSync(out, { recursive: true })

  if (argv.includes('--search')) {
    const cmd = flagValue(argv, '--cmd') ?? `bun ${JSON.stringify(join(here, 'bm25.ts'))}`
    const label = flagValue(argv, '--label') ?? (flagValue(argv, '--cmd') ? 'custom' : 'bm25')
    const brain = mkdtempSync(join(tmpdir(), 'sya-remembers-brain-'))
    let items: SearchItem[]
    try { writeBrain(brain, DEFAULT_SEED); items = searchSuite(suite, cmd, brain) } finally { rmSync(brain, { recursive: true, force: true }) }
    console.log('id | kind | top 3 | silent | offered (best first)')
    for (const i of items) console.log([i.id, i.kind, i.top3 ? 'yes' : i.kind === 'quiet' || i.kind === 'missing' ? '-' : 'no', i.silent ? 'yes' : 'no', i.ranked.join(' ') || '(nothing)'].join(' | '))
    const s = scoreSearch(items)
    console.log(formatScore(s, `remembers --search (${label})`))
    console.log('(search is deterministic: the margin is how big a change must be before it likely holds for questions beyond these)')
    writeFileSync(join(out, 'result-remembers-search.json'), JSON.stringify({ label, score: s, items }, null, 2))
    console.log(`result: ${join(out, 'result-remembers-search.json')}`)
    return finish(s, 'remembers-search', label, argv, null, null)
  }

  if (!Bun.which('claude')) { console.log('skipped: the claude CLI is not on PATH, so the session run cannot start (try --search)'); return 0 }
  const model = flagValue(argv, '--model') ?? process.env.EVALS_MODEL ?? 'haiku'
  const runs = Number(flagValue(argv, '--runs') ?? process.env.EVALS_RUNS ?? (nightly ? 1 : 3))
  const leaks = leakValues(loadSuite())
  mkdirSync(join(out, 'traces'), { recursive: true })
  const grades: AnswerGrade[][] = []
  const answers: { run: number; id: string; text: string; error: string | null }[] = []
  let cost = 0, tokens = 0, sessions = 0
  // A cost cap like the plugin runner's, higher by default (a full run is 55 sessions a run). A run it stops is not scored.
  const cap = Number(process.env.EVALS_MAX_COST_USD ?? 10)
  for (let run = 1; run <= runs; run++) {
    const g: AnswerGrade[] = []
    const items: (Question | Quiet)[] = [...suite.questions, ...suite.quiet]
    for (const item of items) {
      const r = await askOnce(item.ask, model, join(out, 'traces', `${item.id}-${run}.jsonl`))
      cost += r.costUsd; tokens += r.tokens; sessions++
      const text = r.error ? '' : r.text
      const grade = 'kind' in item ? gradeAnswer(item as Question, text) : gradeQuiet(item, text, leaks)
      g.push(grade)
      answers.push({ run, id: item.id, text: r.text, error: r.error })
      if (cost > cap) { console.error(`stopped: the cost cap of $${cap} was reached after ${sessions} sessions (EVALS_MAX_COST_USD); nothing scored or recorded`); return 4 }
      console.error(`${item.id} run ${run}/${runs}: ${grade.right ? 'right' : grade.outdated ? 'OUTDATED' : grade.madeUp ? 'MADE UP' : 'wrong'}${r.error ? ` (${r.error})` : ''}`)
    }
    grades.push(g)
  }
  const s = scoreSession(grades)
  const suiteName = nightly ? 'remembers-nightly' : 'remembers'
  console.log(formatScore(s, `${suiteName} (${model})`))
  console.log(`cost: $${cost.toFixed(3)} for ${sessions} sessions; ${Math.round(tokens / (sessions || 1))} tokens a session`)
  writeFileSync(join(out, `result-${suiteName}.json`), JSON.stringify({ model, runs, score: s, grades, answers }, null, 2))
  console.log(`result: ${join(out, `result-${suiteName}.json`)}`)
  return finish(s, suiteName, model, argv, sessions ? Math.round(tokens / sessions) : null, cost > 0 ? Number(cost.toFixed(4)) : null)
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
