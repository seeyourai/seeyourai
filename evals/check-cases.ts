// Check that every case file of a suite loads, and (after a run) that every one of them was run.
//   bun evals/check-cases.ts <cases folder>                      exits 1 and names each file that does not parse
//   bun evals/check-cases.ts <cases folder> --result <json file>  also exits 1 if a case is missing from the runner's result
// `claude plugin eval` skips a case file it cannot load ("Couldn't load N case files") and carries on with the rest, so a
// broken file would silently shrink the suite. run.sh runs this before and after, and stops the run on any failure.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export function caseFiles(dir: string): string[] {
  const out: string[] = []
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) out.push(...caseFiles(p))
    else if (n === 'case.yaml') out.push(p)
  }
  return out
}

/** Every case file under `dir`: its name, or the reason it does not load. */
export function loadCases(dir: string): { file: string; name?: string; error?: string }[] {
  return caseFiles(dir).map(file => {
    try {
      const spec = Bun.YAML.parse(readFileSync(file, 'utf8')) as { name?: unknown; execution?: { prompt?: unknown }; graders?: unknown } | null
      if (!spec || typeof spec !== 'object') return { file, error: 'not a YAML mapping' }
      if (typeof spec.name !== 'string' || !spec.name) return { file, error: 'no name' }
      if (typeof spec.execution?.prompt !== 'string') return { file, error: 'no execution.prompt' }
      if (!Array.isArray(spec.graders) || !spec.graders.length) return { file, error: 'no graders' }
      return { file, name: spec.name }
    } catch (e) { return { file, error: String((e as Error).message ?? e).split('\n')[0] } }
  })
}

if (import.meta.main) {
  const [dir, ...rest] = process.argv.slice(2)
  if (!dir || !existsSync(dir)) { console.error('usage: check-cases.ts <cases folder> [--result <json>]'); process.exit(2) }
  const cases = loadCases(dir)
  const bad = cases.filter(c => c.error)
  for (const c of bad) console.error(`case file does not load: ${c.file}: ${c.error}`)
  if (!cases.length) { console.error(`no case files under ${dir}`); process.exit(1) }
  const ri = rest.indexOf('--result')
  if (ri >= 0) {
    const ran = new Set((JSON.parse(readFileSync(rest[ri + 1]!, 'utf8')) as { cases: { name: string }[] }).cases.map(c => c.name))
    for (const c of cases) if (c.name && !ran.has(c.name)) { console.error(`case was not run: ${c.name} (${c.file})`); bad.push(c) }
  }
  if (bad.length) process.exit(1)
  console.log(`${cases.length} case files load`)
}
