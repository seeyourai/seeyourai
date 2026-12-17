// The recall suite measured the way a real agent session starts: `claude -p` run directly, with its working folder set to a fresh
// copy of the fixture brain and NO system-prompt pointer, so CLAUDE.md and its @imports load by themselves. (The plugin eval
// runner never loads project instructions, which is why the recall suite has to point the agent at its brain.)
// Usage: bun evals/session-start/run.ts --out <dir> [--model haiku] [--runs 3] [--case <name-part>]
// Writes <dir>/result-recall-session-start.json in the plugin runner's result shape, so evals/summarize.ts reads it
// (--suite recall-session-start), plus one trace per run. Skips with a message when `claude` is not on PATH.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadCases } from '../check-cases.ts'
import { flagValue } from '../ledger.ts'

export const SUITE = 'recall-session-start'
const casesDir = join(dirname(new URL(import.meta.url).pathname), '..', 'cases', 'recall')

export type Grader = { name: string; type: string; target?: string; pattern: string; match?: string }
export type CaseSpec = { name: string; dir: string; prompt: string; maxTurns: number; timeoutSeconds: number; allowedTools: string[]; graders: Grader[] }
export type RunResult = { score: number; passed: boolean; costUsd: number; tracePath: string; graders: { name: string; passed: boolean }[]; error: string | null }

/** Every recall case, read from its case.yaml (the same prompt, limits and graders the plugin suite uses). */
export function loadSpecs(dir = casesDir): CaseSpec[] {
  return loadCases(dir).filter(c => c.name).map(c => {
    const y = Bun.YAML.parse(readFileSync(c.file, 'utf8')) as any
    const ex = y.execution ?? {}
    return {
      name: y.name, dir: dirname(c.file), prompt: String(ex.prompt), maxTurns: Number(ex.max_turns ?? 12),
      timeoutSeconds: Number(ex.timeout_seconds ?? 300), allowedTools: (ex.allowed_tools ?? ['Read', 'Glob', 'Grep', 'Bash']) as string[],
      graders: y.graders as Grader[],
    }
  })
}

/**
 * The claude argv. Deliberately has no --append-system-prompt / --system-prompt: the point is that nothing but the working
 * folder tells the agent about its brain. The prompt itself goes in on stdin (the tool list is variadic and would swallow it).
 */
export function buildCommand(spec: CaseSpec, model: string): string[] {
  return ['claude', '-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--max-turns', String(spec.maxTurns),
    '--allowedTools', spec.allowedTools.join(','), '--setting-sources', 'project,local']
}

/** A fresh working folder for ONE run: the case's own scaffold script copies the fixture brain into it. Returns the folder. */
export function prepareRun(spec: CaseSpec, base = tmpdir()): string {
  const root = mkdtempSync(join(base, 'sya-session-start-'))
  const work = join(root, 'brain'), home = join(root, 'home')
  mkdirSync(work); mkdirSync(home)
  // HOME is a throwaway folder only for the scaffold (it refuses a HOME that looks like a real install); claude keeps the real one.
  const r = Bun.spawnSync(['bash', join(spec.dir, 'scaffold.sh')], { cwd: work, env: { ...process.env, HOME: home }, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) { rmSync(root, { recursive: true, force: true }); throw new Error(`scaffold failed for ${spec.name}: ${r.stderr.toString().trim()}`) }
  return work
}
export const cleanupRun = (work: string): void => rmSync(dirname(work), { recursive: true, force: true })

/** A grader passes when its regex is in the trace ("not_contains": when it is not). A bad pattern fails the grader. */
export function grade(trace: string, graders: Grader[]): { name: string; passed: boolean }[] {
  return graders.map(g => {
    let hit = false
    try { hit = new RegExp(g.pattern).test(trace) } catch { return { name: g.name, passed: false } }
    return { name: g.name, passed: g.match === 'not_contains' ? !hit : hit }
  })
}

/** Cost from the stream's final `result` event, 0 when absent. */
export function costOf(trace: string): number {
  for (const line of trace.split('\n').reverse()) {
    if (!line.includes('"type":"result"')) continue
    try { const m = JSON.parse(line); if (typeof m.total_cost_usd === 'number') return m.total_cost_usd } catch { /* not json */ }
  }
  return 0
}

export function toRunResult(trace: string, spec: CaseSpec, tracePath: string, error: string | null = null): RunResult {
  const graders = grade(trace, spec.graders)
  const passed = !error && graders.every(g => g.passed)
  return { score: graders.length ? graders.filter(g => g.passed).length / graders.length : 0, passed, costUsd: costOf(trace), tracePath, graders, error }
}

async function runOnce(spec: CaseSpec, model: string, tracePath: string): Promise<RunResult> {
  const work = prepareRun(spec)
  try {
    const p = Bun.spawn(buildCommand(spec, model), { cwd: work, stdin: new Blob([spec.prompt]), stdout: 'pipe', stderr: 'pipe', timeout: spec.timeoutSeconds * 1000 })
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    writeFileSync(tracePath, out)
    return toRunResult(out, spec, tracePath, p.exitCode === 0 || out.includes('"type":"result"') ? null : `claude exited ${p.exitCode}: ${err.trim().slice(0, 200)}`)
  } finally { cleanupRun(work) }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (!Bun.which('claude')) { console.log('skipped: the claude CLI is not on PATH, so the session-start run cannot start'); process.exit(0) }
  const out = flagValue(argv, '--out')
  if (!out) { console.error('usage: run.ts --out <dir> [--model haiku] [--runs 3] [--case <name-part>]'); process.exit(2) }
  const model = flagValue(argv, '--model') ?? process.env.EVALS_MODEL ?? 'haiku'
  const runs = Number(flagValue(argv, '--runs') ?? process.env.EVALS_RUNS ?? 3)
  const only = flagValue(argv, '--case')
  const specs = loadSpecs().filter(s => !only || s.name.includes(only))
  if (!specs.length) { console.error('no case matches'); process.exit(2) }
  mkdirSync(join(out, 'traces'), { recursive: true })
  const cases: { name: string; arms: Record<string, RunResult[]> }[] = []
  for (const spec of specs) {
    const rs: RunResult[] = []
    for (let i = 1; i <= runs; i++) {
      const r = await runOnce(spec, model, join(out, 'traces', `${spec.name}-${i}.jsonl`))
      console.error(`${spec.name} run ${i}/${runs}: ${r.passed ? 'pass' : 'FAIL'}${r.error ? ` (${r.error})` : ''}`)
      rs.push(r)
    }
    cases.push({ name: spec.name, arms: { 'session-start': rs } })
  }
  writeFileSync(join(out, `result-${SUITE}.json`), JSON.stringify({ suite: SUITE, model, cases }, null, 2))
}
