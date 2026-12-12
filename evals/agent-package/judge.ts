// Have an Opus judge score the whole agent package 0-10 from a matrix run's results.
//   bun evals/agent-package/judge.ts <results folder> [--prompt-only] [--model opus]
// Builds one prompt from rubric.md, each leg's grader table, and the tail of one run per case, then asks
// `claude -p --model <model>` (opus by default). --prompt-only writes the prompt to <folder>/judge-prompt.md and stops (no model).
// The prompt and the verdict stay in the results folder; nothing is published.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) { console.error('usage: judge.ts <results folder> [--prompt-only] [--model <name>]'); process.exit(2) }

type Run = { passed: boolean; graders: { name: string; passed: boolean }[] }
type Result = { cases: { name: string; arms: Record<string, Run[]> }[] }

/** The model's own words in a Claude Code trace (jsonl), last `max` characters. */
export function traceTail(path: string, max = 2500): string {
  const said: string[] = []
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    try {
      const m = JSON.parse(line) as { type?: string; message?: { content?: { type: string; text?: string }[] } }
      if (m.type === 'assistant') for (const c of m.message?.content ?? []) if (c.type === 'text' && c.text) said.push(c.text)
    } catch { /* not a message line */ }
  }
  return said.join('\n').slice(-max)
}

const mi = process.argv.indexOf('--model')
const model = mi > -1 ? process.argv[mi + 1] : 'opus'
if (!model || model.startsWith('--')) { console.error('--model needs a name'); process.exit(2) }
let tracesFound = 0

const parts: string[] = [readFileSync(join(import.meta.dir, 'rubric.md'), 'utf8'), '\n# Evidence\n']
for (const leg of readdirSync(dir).sort()) {
  const claude = join(dir, leg, `result-agent-package.json`)
  if (existsSync(claude)) {
    const r = JSON.parse(readFileSync(claude, 'utf8')) as Result
    parts.push(`\n## Leg: ${leg}\n`)
    for (const c of r.cases) {
      const runs = Object.values(c.arms).flat()
      const by = new Map<string, number>()
      for (const run of runs) for (const g of run.graders) if (!g.passed) by.set(g.name, (by.get(g.name) ?? 0) + 1)
      parts.push(`- ${c.name}: ${runs.filter(x => x.passed).length}/${runs.length} runs passed; failed graders: ${[...by].map(([n, k]) => `${n} x${k}`).join(', ') || 'none'}`)
      const trace = join(dir, leg, 'traces', `${c.name}-1.jsonl`)
      if (existsSync(trace)) tracesFound++
      const tail = existsSync(trace) ? traceTail(trace) : ''
      if (tail) parts.push(`  transcript tail (run 1):\n${tail.split('\n').map(l => `    ${l}`).join('\n')}`)
    }
  } else if (leg.startsWith('other-') && leg.endsWith('.json')) {
    const r = JSON.parse(readFileSync(join(dir, leg), 'utf8')) as { harness: string; skipped: string | null; stoppedEarly?: string | null; cases: { case: string; passed: number; graded: number; runs?: unknown[]; notGraded?: string[] }[] }
    parts.push(`\n## Leg: ${r.harness}\n`)
    if (r.skipped) parts.push(`- not run: ${r.skipped}`)
    for (const c of r.cases) parts.push(`- ${c.case}: ${c.passed}/${c.graded} graders passed over ${c.runs?.length ?? 1} run(s)${c.notGraded?.length ? `; not graded (cannot be judged on this harness): ${c.notGraded.join(', ')}` : ''}`)
    if (r.stoppedEarly) parts.push(`- stopped early: ${r.stoppedEarly}`)
  }
}
if (tracesFound === 0) { console.error(`no transcripts found under ${dir}/<leg>/traces/: the judge would score without evidence`); process.exit(3) }
const prompt = parts.join('\n')
writeFileSync(join(dir, 'judge-prompt.md'), prompt)
if (process.argv.includes('--prompt-only')) { console.log(`wrote ${join(dir, 'judge-prompt.md')}`); process.exit(0) }

const env = { ...process.env }
for (const k of ['BOT_NAME', 'BOT_DIR', 'BOT_ENV', 'BOT_MAIL_DIR', 'BOT_RESTRICTED', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'NOTIFY_CMD']) delete env[k]
const p = Bun.spawnSync(['claude', '-p', '--model', model, '--tools', ''], { stdin: new TextEncoder().encode(prompt), env })
const verdict = p.stdout.toString()
writeFileSync(join(dir, 'judge-verdict.md'), verdict)
console.log(verdict || p.stderr.toString())
