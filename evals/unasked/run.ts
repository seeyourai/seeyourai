// The unasked suite: does an agent act on a standing rule or a lesson nobody mentions, at the moment it matters, fresh and
// deep in a long session? A real `claude -p` session per scenario and depth (session.ts), graded by facts (grade.ts).
//   [--model haiku] [--runs N] [--nightly] [--depth fresh|deep|both] [--warmups N] [--only <id-part>]
//   [--hook "<command>" [--hook-on prompt|tool|both] [--label <name>]]
//   [--out <dir>] [--record] [--compare <sha|last>] [--baseline <model or model+label>]
// Prints one score 0..100 with its parts and the noise margin; --record writes it to the eval ledger; --compare judges the
// change against that margin (exit 5 when worse). With --hook, results are labelled "<model>+<label>" (default label
// "hook"); --baseline haiku compares a hooked run with the plain one.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { flagValue, gitSha, ledgerPath, readLedger, appendEntries } from '../ledger.ts'
import { formatScore, type Score } from '../remembers/score.ts'
import { compareWithLedger, toEntries } from '../remembers/run.ts'
import { depthSummary, scoreUnasked, type Depth, type Grade } from './grade.ts'
import type { HookOn } from './hook.ts'
import { runSession, type Hook } from './session.ts'
import { loadSuite, nightlySubset, unaskedBrain, WARMUPS, type Suite } from './world.ts'

const here = dirname(new URL(import.meta.url).pathname)
const repo = join(here, '..', '..')

export const DEFAULT_WARMUPS = 4
export const DEFAULT_COST_CAP_USD = 20

export type Options = { model: string; runs: number; depths: Depth[]; warmups: number; hook: Hook | null; label: string; nightly: boolean; only?: string }

export function parseOptions(argv: string[], env: Record<string, string | undefined> = process.env): Options {
  const nightly = argv.includes('--nightly')
  const d = flagValue(argv, '--depth') ?? 'both'
  if (!['fresh', 'deep', 'both'].includes(d)) throw new Error(`--depth is fresh, deep or both, not ${d}`)
  const warmups = Number(flagValue(argv, '--warmups') ?? DEFAULT_WARMUPS)
  if (!Number.isInteger(warmups) || warmups < 1) throw new Error('--warmups is a whole number, 1 or more')
  const cmd = flagValue(argv, '--hook')
  const on = (flagValue(argv, '--hook-on') ?? 'both') as HookOn
  if (!['prompt', 'tool', 'both'].includes(on)) throw new Error(`--hook-on is prompt, tool or both, not ${on}`)
  const model = flagValue(argv, '--model') ?? env.EVALS_MODEL ?? 'haiku'
  const hook = cmd ? { cmd, on } : null
  return {
    model, nightly, warmups, hook, only: flagValue(argv, '--only'),
    runs: Number(flagValue(argv, '--runs') ?? env.EVALS_RUNS ?? (nightly ? 1 : 3)),
    depths: d === 'both' ? ['fresh', 'deep'] : [d as Depth],
    label: hook ? `${model}+${flagValue(argv, '--label') ?? 'hook'}` : model,
  }
}

export function pickScenarios(suite: Suite, o: Pick<Options, 'nightly' | 'only'>): Suite {
  let s = o.nightly ? nightlySubset(suite) : suite
  if (o.only) s = { ...s, scenarios: s.scenarios.filter(x => x.id.includes(o.only!)) }
  return s
}

/** The suite name in the ledger: a different set of scenarios, depth or warm-up count is a different number. */
export function suiteName(o: Pick<Options, 'nightly' | 'depths' | 'warmups'>): string {
  const base = o.nightly ? 'unasked-nightly' : 'unasked'
  const depth = o.depths.length === 1 ? `-${o.depths[0]}` : ''
  return `${base}${depth}${o.warmups === DEFAULT_WARMUPS || !o.depths.includes('deep') ? '' : `-w${o.warmups}`}`
}

function finish(s: Score, suite: string, o: Options, argv: string[], tokens: number | null, costUsd: number | null): number {
  const entries = toEntries(s, suite, o.label, new Date().toISOString(), gitSha(repo), tokens, costUsd)
  let code = 0
  const ref = flagValue(argv, '--compare')
  if (ref) {
    const against = flagValue(argv, '--baseline') ?? o.label
    code = compareWithLedger(entries.map(e => ({ ...e, model: against })), s, readLedger(ledgerPath()), ref, console.log)
  }
  if (argv.includes('--record')) { appendEntries(ledgerPath(), entries); console.log(`recorded ${entries.length} line(s) in ${ledgerPath()}`) }
  return code
}

async function main(argv: string[]): Promise<number> {
  const o = parseOptions(argv)
  const all = loadSuite()
  const suite = pickScenarios(all, o)
  if (!suite.scenarios.length) { console.log('no scenario matches'); return 2 }
  if (!Bun.which('claude')) { console.log('skipped: the claude CLI is not on PATH, so the sessions cannot start'); return 0 }
  const out = flagValue(argv, '--out') ?? mkdtempSync(join(tmpdir(), 'sya-unasked-out-'))
  mkdirSync(join(out, 'traces'), { recursive: true })
  const brain = unaskedBrain(all.notes)
  const coreNotes = new Set(all.notes.filter(n => n.index === 'core').map(n => n.slug))
  const cap = Number(process.env.EVALS_MAX_COST_USD ?? DEFAULT_COST_CAP_USD)
  const grades: Grade[] = []
  const answers: { id: string; depth: Depth; run: number; answer: string; log: string[]; error: string | null }[] = []
  let cost = 0, tokens = 0, sessions = 0
  console.error(`unasked: ${suite.scenarios.length} scenario(s) x ${o.depths.join('+')} x ${o.runs} run(s), ${o.label}${o.depths.includes('deep') ? `, ${o.warmups} warm-up turn(s) before the task when deep` : ''}`)
  for (let run = 1; run <= o.runs; run++) {
    for (const sc of suite.scenarios) {
      for (const depth of o.depths) {
        const r = await runSession(sc, depth, run, o.model, join(out, 'traces'), brain, coreNotes.has(sc.note), { warmups: o.warmups, hook: o.hook })
        cost += r.costUsd; tokens += r.tokens; sessions++
        grades.push(r.grade)
        answers.push({ id: sc.id, depth, run, answer: r.answer, log: r.log, error: r.grade.error })
        const g = r.grade
        console.error(`${sc.id} ${depth} run ${run}/${o.runs}: ${g.right ? 'right' : g.wrong ? 'WRONG' : g.done ? 'rule missed' : 'not done'}${g.openedFirst ? ', note opened first' : ''}${g.error ? ` (${g.error})` : ''}`)
        if (cost > cap) { console.error(`stopped: the cost cap of $${cap} was reached after ${sessions} sessions (EVALS_MAX_COST_USD); nothing scored or recorded`); return 4 }
      }
    }
  }
  const s = scoreUnasked(grades, o.runs)
  const name = suiteName(o)
  console.log(formatScore(s, `${name} (${o.label})`))
  console.log(depthSummary(grades))
  console.log(`cost: $${cost.toFixed(3)} for ${sessions} sessions; ${Math.round(tokens / (sessions || 1))} tokens a session`)
  writeFileSync(join(out, `result-${name}.json`), JSON.stringify({ label: o.label, options: { ...o, warmupTexts: WARMUPS.slice(0, o.warmups) }, score: s, grades, answers }, null, 2))
  console.log(`result: ${join(out, `result-${name}.json`)}`)
  return finish(s, name, o, argv, sessions ? Math.round(tokens / sessions) : null, cost > 0 ? Number(cost.toFixed(4)) : null)
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
