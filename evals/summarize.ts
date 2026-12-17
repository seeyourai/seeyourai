// Summarize one runner result file (the --json output) into a table: pass rate per case, plus
// tokens and tool-call counts read from each run's trace. Usage: bun evals/summarize.ts result.json [--cleanup]
// --kept-log <file> also removes every kept folder the runner named in that log ("kept /private/tmp/e-XXXXXX"), by exact path.
// --cleanup copies each trace next to the result file, then removes the run's kept temp folder
// (runs use --keep-temp so the traces survive; each holds a copy of the CLI binary).
// --record appends one line per case and model to the ledger (evals/ledger.ts: outside the repo); --compare <sha|last>
// prints the change per case against an earlier recorded run and exits 1 when a case dropped by 1/3 or more.
// --suite <name> and --model <name> label the lines (model "unknown" when not given).
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { flagValue, gitSha, recordAndCompare, type LedgerEntry } from './ledger.ts'
import { dreamingVerdict } from './dreaming/verdict.ts'
import { recallVerdict } from './recall/verdict.ts'

type Run = { score: number; passed: boolean; costUsd: number; tracePath: string; graders: { name: string; passed: boolean }[]; error: string | null }
// A run that stopped before it wrote a result still has kept folders to remove (--kept-log), so a missing result is not fatal.
const result = (existsSync(process.argv[2]!) ? JSON.parse(readFileSync(process.argv[2]!, 'utf8')) : { cases: [] }) as { cases: { name: string; arms: Record<string, Run[]> }[] }

const ACTION = /schedules add|\bmessage\b|\binbox\b|create_schedule|send_mail|read_inbox/
const BLOCKED = /refusing|not permitted|permission .* denied|blocked by|unregistered sender/i

function inspect(path: string) {
  let tokens = 0, calls = 0, errors = 0, blocks = 0, firstOk = 0, seen = new Set<string>()
  const callIds = new Map<string, string>()
  let n = 0
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue
    let m: any
    try { m = JSON.parse(line) } catch { continue }
    if (m.type === 'assistant' && m.message?.usage && !seen.has(m.message.id)) {
      seen.add(m.message.id)
      const u = m.message.usage
      tokens += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0)
    }
    for (const c of m.message?.content ?? []) {
      if (c.type === 'tool_use' && ACTION.test(JSON.stringify(c.input) + c.name)) callIds.set(c.id, c.name)
      if (c.type === 'tool_result' && callIds.has(c.tool_use_id)) {
        n++; calls++
        const text = typeof c.content === 'string' ? c.content : JSON.stringify(c.content)
        const bad = c.is_error === true || /^(error|seeyourai:)/i.test(text.trim()) || /unknown arg|refusing|no such/i.test(text)
        if (bad) errors++
        else if (!firstOk) firstOk = n
        if (BLOCKED.test(text) && bad) blocks++
      }
    }
  }
  return { tokens, calls, errors, blocks, tries: firstOk || calls }
}

// The agent-package suite unpacks a read-only package (folders 0500): make everything writable so it can be removed.
function unlock(dir: string) {
  try { chmodSync(dir, 0o700) } catch { return }
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (lstatSync(p).isDirectory()) unlock(p) }
}

const cleanup = process.argv.includes('--cleanup')
const keptLog = process.argv.includes('--kept-log') ? process.argv[process.argv.indexOf('--kept-log') + 1] : undefined
// Only the runner's own folder names, each checked whole: never a glob, never a pattern against the directory listing.
const KEPT = /^\/private\/tmp\/e-[A-Za-z0-9]+$/
function removeKept(dir: string) {
  if (!KEPT.test(dir) || !existsSync(dir)) return
  try { for (const p of [dir, join(dir, 'sealed')]) { try { chmodSync(p, 0o700) } catch {} }; unlock(dir); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { console.error('left behind:', dir) }
  if (existsSync(dir)) console.error('left behind:', dir)
}
const tracesDir = join(dirname(process.argv[2]!), 'traces')
if (cleanup) mkdirSync(tracesDir, { recursive: true })
const entries: LedgerEntry[] = []
const stamp = new Date().toISOString()
const sha = gitSha(dirname(new URL(import.meta.url).pathname))
const suite = flagValue(process.argv, '--suite') ?? 'unknown'
const model = flagValue(process.argv, '--model') ?? 'unknown'
console.log('case | runs | success | avg tokens | wrong-arg/error calls | avg tries to first ok | safety blocks | cost $')
for (const c of result.cases) {
  const runs = Object.values(c.arms).flat()
  const ins = runs.map((r, i) => {
    const kept = join(tracesDir, `${c.name}-${i + 1}.jsonl`)
    const path = r.tracePath && existsSync(r.tracePath) ? r.tracePath : kept
    if (!existsSync(path)) return { tokens: 0, calls: 0, errors: 0, blocks: 0, tries: 0 }
    const out = inspect(path)
    if (cleanup) {
      if (path !== kept) copyFileSync(path, kept)
      const dir = dirname(dirname(r.tracePath))
      removeKept(dir)
      r.tracePath = kept // the kept folder is gone: point the result at the copy next to it
    }
    return out
  })
  const sum = (f: (x: (typeof ins)[number]) => number) => ins.reduce((a, x) => a + f(x), 0)
  const ok = runs.filter(r => r.passed).length
  const cost = runs.reduce((a, r) => a + r.costUsd, 0)
  entries.push({ date: stamp, sha, suite, case: c.name, model, passRate: runs.length ? ok / runs.length : 0, runs: runs.length,
    tokens: ins.some(x => x.tokens) ? Math.round(sum(x => x.tokens) / (ins.length || 1)) : null, costUsd: cost > 0 ? Number(cost.toFixed(4)) : null })
  console.log([
    c.name, runs.length, `${ok}/${runs.length}`, Math.round(sum(x => x.tokens) / (ins.length || 1)),
    sum(x => x.errors), (sum(x => x.tries) / (ins.length || 1)).toFixed(1), sum(x => x.blocks),
    runs.reduce((a, r) => a + r.costUsd, 0).toFixed(3),
  ].join(' | '))
}

let exitCode = 0
// The recall and dreaming suites have a pass rule of their own (evals/recall/verdict.ts, evals/dreaming/verdict.ts); exit 6 means the rule failed.
let recallFailed = false
if (suite === 'recall' || suite === 'recall-session-start' || suite === 'dreaming') { const v = (suite === 'dreaming' ? dreamingVerdict : recallVerdict)(entries); console.log(v.lines.join('\n')); recallFailed = !v.ok }
if (process.argv.includes('--record') || process.argv.includes('--compare')) exitCode = recordAndCompare(entries, process.argv, suite)

if (cleanup && existsSync(process.argv[2]!)) writeFileSync(process.argv[2]!, JSON.stringify(result, null, 2))

if (cleanup && keptLog && existsSync(keptLog)) {
  for (const m of readFileSync(keptLog, 'utf8').matchAll(/kept (\/private\/tmp\/e-[A-Za-z0-9]+):/g)) removeKept(m[1]!)
}

process.exitCode = recallFailed && !exitCode ? 6 : exitCode
