// The eval ledger: one JSON line per case and model for every recorded run, kept OUTSIDE the repo so a
// run never changes the checkout. Logic only (no top-level work), so it can be unit-tested.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export interface LedgerEntry {
  /** When the run was recorded (ISO). Every line of one record call shares it: it is the run's id. */
  date: string
  sha: string
  suite: string
  case: string
  model: string
  /** Passed runs / runs, 0..1. */
  passRate: number
  runs: number
  /** Average tokens per run. Null when not measured. */
  tokens: number | null
  /** Total cost in USD. Null when not known. */
  costUsd: number | null
}

/** A drop of one third or more in pass rate is a regression (the epsilon keeps 3/3 -> 2/3 a hit). */
export const DROP_LIMIT = 1 / 3
const EPS = 1e-9

export function ledgerPath(env: Record<string, string | undefined> = process.env): string {
  if (env.EVALS_LEDGER) return env.EVALS_LEDGER
  return join(env.SEEYOURAI_HOME || join(env.HOME || homedir(), '.seeyourai'), 'evals', 'ledger.jsonl')
}

export function appendEntries(path: string, entries: LedgerEntry[]): void {
  if (!entries.length) return
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, entries.map(e => JSON.stringify(e)).join('\n') + '\n')
}

export function readLedger(path: string): LedgerEntry[] {
  if (!existsSync(path)) return []
  const out: LedgerEntry[] = []
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      const e = JSON.parse(line) as LedgerEntry
      if (typeof e.date === 'string' && typeof e.case === 'string' && typeof e.passRate === 'number') out.push(e)
    } catch { /* a torn line is skipped, never fatal */ }
  }
  return out
}

/**
 * The earlier run to compare against: "last" is the most recent recorded run (all lines sharing the newest date);
 * a sha (or its prefix) is the newest run recorded at that commit. Entries are those of `suite` only.
 */
export function baselineRun(ledger: LedgerEntry[], ref: string, suite: string): LedgerEntry[] {
  const pool = ledger.filter(e => e.suite === suite)
  const matching = ref === 'last' ? pool : pool.filter(e => ref.length >= 4 && e.sha.startsWith(ref))
  if (!matching.length) return []
  const newest = matching.reduce((a, e) => (e.date > a ? e.date : a), '')
  return matching.filter(e => e.date === newest)
}

export interface CompareRow { case: string; model: string; before: number | null; now: number; delta: number | null; regressed: boolean; tokensBefore: number | null; tokensNow: number | null }

export function compare(now: LedgerEntry[], before: LedgerEntry[]): CompareRow[] {
  return now.map(n => {
    const b = before.find(x => x.case === n.case && x.model === n.model)
    const delta = b ? n.passRate - b.passRate : null
    return {
      case: n.case, model: n.model, before: b?.passRate ?? null, now: n.passRate, delta,
      regressed: delta !== null && -delta >= DROP_LIMIT - EPS,
      tokensBefore: b?.tokens ?? null, tokensNow: n.tokens,
    }
  })
}

const pct = (x: number): string => `${Math.round(x * 100)}%`
export function formatCompare(rows: CompareRow[], ref: string, beforeCount: number): string {
  if (!beforeCount) return `compare: no earlier run found for "${ref}" in the ledger; nothing to compare`
  const lines = [`compare vs ${ref}`, 'case | model | before | now | change | tokens before -> now']
  for (const r of rows) {
    const change = r.delta === null ? 'new' : `${r.delta >= 0 ? '+' : ''}${Math.round(r.delta * 100)} pts`
    lines.push([r.case, r.model, r.before === null ? '-' : pct(r.before), pct(r.now), r.regressed ? `${change}  REGRESSION` : change, `${r.tokensBefore ?? '-'} -> ${r.tokensNow ?? '-'}`].join(' | '))
  }
  const bad = rows.filter(r => r.regressed).length
  lines.push(bad ? `${bad} case(s) dropped by 1/3 or more` : 'no drop of 1/3 or more')
  return lines.join('\n')
}

export function gitSha(cwd: string): string {
  try {
    const r = Bun.spawnSync(['git', 'rev-parse', '--short=10', 'HEAD'], { cwd, stdout: 'pipe', stderr: 'ignore' })
    return r.exitCode === 0 ? r.stdout.toString().trim() || 'unknown' : 'unknown'
  } catch { return 'unknown' }
}

/** The flag's value, or undefined: `--compare last`, `--suite agent-package`. */
export function flagValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

/**
 * Compare (against what the ledger held before this run) and then record. Compare first, so "last" never means
 * the run being recorded. Returns the exit code: 1 when a case dropped by 1/3 or more.
 */
export function recordAndCompare(entries: LedgerEntry[], argv: string[], suite: string, log: (s: string) => void = console.log, env = process.env): number {
  const path = ledgerPath(env)
  let code = 0
  const ref = flagValue(argv, '--compare')
  if (ref) {
    const before = baselineRun(readLedger(path), ref, suite)
    const rows = compare(entries, before)
    log(formatCompare(rows, ref, before.length))
    if (rows.some(r => r.regressed)) code = 1
  }
  if (argv.includes('--record')) {
    appendEntries(path, entries)
    log(`recorded ${entries.length} line(s) in ${path}`)
  }
  return code
}
