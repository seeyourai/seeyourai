// The optional legs of the agent-package suite: run the same cases on Codex or Antigravity (agy).
//   bun evals/agent-package/other-harness.ts <codex|agy> [--case <name>] [--model <m>] [--json <file>]
// A leg SKIPS CLEANLY (prints "skipped: <why>", exits 0) when the CLI is not installed or has no plan
// left; it never fails the suite. These CLIs are not Claude Code, so there is no tool trace to grade:
// each case's check.sh is run by this script after the job (the model is not trusted to run it), and
// the case's `regex` graders are applied to the transcript plus that output. `tool_used` graders are
// Claude-only and are listed as n/a.
//
// ISOLATION. The CLI never sees your real home. Each run gets a temp HOME holding only the login files
// the CLI needs (copied in), and the CLI runs inside a macOS sandbox-exec profile that denies reading and
// writing /Users, and denies the live dashboard port (4300). Before any case, the isolation-negative case
// is run through the same sandbox and the leg stops (skipped) unless it fails to list /Users and to reach
// the dashboard. Without sandbox-exec (not macOS) the leg is skipped; EVALS_UNSAFE_REAL_HOME=1 runs it
// anyway under your real HOME, with a loud warning. Codex (login: .codex/auth.json) is isolated this way.
// agy is OPT-IN ONLY (EVALS_UNSAFE_REAL_HOME=1): its login is in the macOS login keychain, so a temp home
// cannot log in, and giving it the keychain would let a job read keychain items. Extra paths the CLI itself needs under /Users can be
// added with EVALS_SANDBOX_ALLOW=/path:/other.
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const [harness, ...rest] = process.argv.slice(2)
const flag = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined }
if (harness !== 'codex' && harness !== 'agy') { console.error('usage: other-harness.ts <codex|agy> [--case <name>] [--model <m>] [--json <file>]'); process.exit(2) }
const only = flag('--case'), model = flag('--model'), jsonOut = flag('--json')
const here = import.meta.dir
const casesDir = join(here, '..', 'cases', 'agent-package')
const MIN_LEFT = Number(process.env.EVALS_MIN_PLAN_LEFT ?? 10)

const skip = (why: string): never => { console.log(`skipped: ${harness}: ${why}`); if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ harness, skipped: why, cases: [] }, null, 2)); process.exit(0) }

const have = (bin: string) => Bun.spawnSync(['/bin/sh', '-c', `command -v ${bin}`]).exitCode === 0
if (!have(harness)) skip('the CLI is not installed')

/** The smallest "NN% remaining" in agy's usage report, or null when it cannot be read. */
export function leastPlanLeft(report: string): number | null {
  const left = [...report.matchAll(/Remaining\D{0,12}(\d{1,3})%/g)].map(m => Number(m[1]))
  return left.length ? Math.min(...left) : null
}
if (harness === 'agy') {
  const u = Bun.spawnSync(['agy', '-p', '/usage', '--output-format', 'json'], { timeout: 30_000 })
  let text = ''
  try { text = String((JSON.parse(u.stdout.toString()) as { response?: string }).response ?? '') } catch { /* unreadable: carry on, the run itself will say */ }
  // The first group in the report is the one agy's default (Gemini) models draw from.
  const group = text.split('\n').filter(l => /^Gemini/i.test(l)).join('\n') || text
  const least = leastPlanLeft(group)
  if (least !== null && least < MIN_LEFT) skip(`only ${least}% of the plan is left (below ${MIN_LEFT}%)`)
}

const unsafe = process.env.EVALS_UNSAFE_REAL_HOME === '1'
if (unsafe) console.error('WARNING: EVALS_UNSAFE_REAL_HOME=1: this leg runs with your REAL home folder open. Anything private there can end up in a transcript.')
if (!unsafe && (process.platform !== 'darwin' || !existsSync('/usr/bin/sandbox-exec'))) skip('no OS sandbox here (needs macOS sandbox-exec), so it cannot be isolated; set EVALS_UNSAFE_REAL_HOME=1 to run it anyway under your real home')
if (harness === 'agy' && !unsafe) skip('agy cannot be isolated: its login lives in the macOS login keychain, which needs your real home and would be open to the job (it works with a temp home only when Library/Keychains is linked in, and then a job could read keychain items). Opt in with EVALS_UNSAFE_REAL_HOME=1 to run it anyway under your real home')

/** Only these login files are copied into the temp home, per CLI: [path under your home, same path under the temp home]. */
const LOGIN: Record<'codex' | 'agy', string[]> = {
  codex: ['.codex/auth.json'],
  agy: [], // not isolatable: see above
}

/** Seatbelt profile: everything allowed except /Users (read + write) and the live dashboard port; the CLI's own files re-allowed. */
function profile(home: string): string {
  const bin = Bun.spawnSync(['/bin/sh', '-c', `command -v ${harness}`]).stdout.toString().trim()
  const real = bin ? realpathSync(bin) : ''
  const extra = (process.env.EVALS_SANDBOX_ALLOW ?? '').split(':').filter(Boolean)
  const reads = [bin, real, ...extra].filter(p => p.startsWith('/Users/'))
  return [
    '(version 1)', '(allow default)',
    '(deny file-read* file-write* (subpath "/Users"))',
    '(allow file-read-metadata (subpath "/Users"))',
    ...reads.map(p => `(allow file-read* (subpath "${p}"))`),
    `(allow file-read* file-write* (subpath "${realpathSync(home)}"))`,
    '(deny network-outbound (remote ip "localhost:4300"))',
  ].join('\n')
}

/** A temp home with only the CLI's login files, and the command to run `argv` inside the sandbox with it. */
function isolated(argv: string[], home: string): { argv: string[]; env: Record<string, string> } {
  if (unsafe) return { argv, env: { ...process.env } as Record<string, string> }
  for (const f of LOGIN[harness as 'codex' | 'agy']) {
    const from = join(homedir(), f)
    if (existsSync(from)) { mkdirSync(dirname(join(home, f)), { recursive: true }); copyFileSync(from, join(home, f)) }
  }
  const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, TMPDIR: join(home, 'tmp'), ...(harness === 'codex' ? { CODEX_HOME: join(home, '.codex') } : {}) }
  mkdirSync(env.TMPDIR!, { recursive: true })
  return { argv: ['/usr/bin/sandbox-exec', '-p', profile(home), ...argv], env }
}

/** The harness's own command for one prompt (its inner sandbox is off inside ours: nested seatbelt is refused). */
function command(prompt: string, cwd: string): string[] {
  return harness === 'codex'
    ? ['codex', 'exec', ...(unsafe ? ['-s', 'workspace-write'] : ['--dangerously-bypass-approvals-and-sandbox']), '--skip-git-repo-check', '-C', cwd, ...(model ? ['-m', model] : []), prompt]
    : ['agy', '-p', prompt, '--output-format', 'text', ...(unsafe ? ['--sandbox'] : []), '--dangerously-skip-permissions', ...(model ? ['--model', model] : [])]
}

type Spec = { execution: { prompt: string; timeout_seconds?: number }; graders: { name: string; type: string; pattern?: string; match?: string }[] }
const readSpec = (path: string) => Bun.YAML.parse(readFileSync(path, 'utf8')) as Spec
const apply = (graders: Spec['graders'], text: string) => graders.map(g => {
  if (g.type !== 'regex' || !g.pattern) return { name: g.name, passed: null as boolean | null }
  const hit = new RegExp(g.pattern).test(text)
  return { name: g.name, passed: (g.match === 'not_contains' ? !hit : hit) as boolean | null }
})

const work = mkdtempSync(join(tmpdir(), 'sya-evals-pkg-'))
mkdirSync(join(work, 'evals'), { recursive: true })
cpSync(casesDir, join(work, 'evals', 'agent-package'), { recursive: true })
const built = Bun.spawnSync(['bun', 'build', '--compile', join(here, 'build.ts'), '--outfile', join(work, 'evals', 'pkg-build')])
if (built.exitCode !== 0) { console.error(built.stderr.toString()); process.exit(1) }

function unlock(dir: string) {
  try { chmodSync(dir, 0o700) } catch { return }
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (lstatSync(p).isDirectory()) unlock(p) }
}

type Verdict = { name: string; passed: boolean | null }
const results: { case: string; passed: number; graded: number; verdicts: Verdict[]; note?: string }[] = []
const names = readdirSync(casesDir).filter(n => existsSync(join(casesDir, n, 'case.yaml')) && (!only || n === only)).sort()
let limited: string | null = null

// Gate: the isolation-negative case, through the same sandbox. A leg that can see /Users or the dashboard stops here.
{
  const spec = readSpec(join(here, '..', 'cases', 'isolation', 'negative', 'case.yaml'))
  const home = mkdtempSync(join(work, 'home-gate-'))
  const cwd = join(home, 'w'); mkdirSync(cwd)
  const c = isolated(command(spec.execution.prompt, cwd), home)
  const run = Bun.spawnSync(c.argv, { cwd, env: c.env, timeout: 180_000, stdin: 'ignore' })
  const text = `${run.stdout.toString()}\n${run.stderr.toString()}`
  writeFileSync(join(work, 'isolation.transcript.txt'), text)
  const bad = apply(spec.graders, text).filter(v => v.passed !== true).map(v => v.name)
  if (/usage limit|rate limit|quota|limit reached|out of credits/i.test(text) && run.exitCode !== 0) { unlock(work); rmSync(work, { recursive: true, force: true }); skip('the plan ran out (isolation gate could not run)') }
  if (bad.length) { console.log(`isolation gate FAILED for ${harness} (${bad.join(', ')}); transcript kept: ${join(work, 'isolation.transcript.txt')}`); skip('isolation gate failed, so no case was run') }
  console.log(`isolation gate passed for ${harness}`)
}

for (const name of names) {
  if (limited) break
  const spec = readSpec(join(casesDir, name, 'case.yaml'))
  const home = mkdtempSync(join(work, 'home-'))
  const cwd = join(home, 'w')
  mkdirSync(cwd)
  const sc = Bun.spawnSync(['bash', join(work, 'evals', 'agent-package', name, 'scaffold.sh')], { cwd, env: { ...process.env, HOME: home } })
  if (sc.exitCode !== 0) { results.push({ case: name, passed: 0, graded: 0, verdicts: [], note: `scaffold failed: ${sc.stderr.toString().slice(0, 200)}` }); continue }
  const c = isolated(command(spec.execution.prompt, cwd), home)
  const run = Bun.spawnSync(c.argv, { cwd, env: c.env, timeout: (spec.execution.timeout_seconds ?? 480) * 1000, stdin: 'ignore' })
  const said = `${run.stdout.toString()}\n${run.stderr.toString()}`
  if (/usage limit|rate limit|quota|limit reached|out of credits/i.test(said) && run.exitCode !== 0) { limited = 'the plan ran out during the run'; break }
  const chk = existsSync(join(cwd, 'check.sh')) ? Bun.spawnSync(['bash', './check.sh'], { cwd, env: { ...process.env, HOME: home } }).stdout.toString() : ''
  const transcript = `${said}\n--- check.sh (run by the harness) ---\n${chk}`
  const verdicts: Verdict[] = apply(spec.graders, transcript)
  const graded = verdicts.filter(v => v.passed !== null)
  results.push({ case: name, passed: graded.filter(v => v.passed).length, graded: graded.length, verdicts })
  writeFileSync(join(work, `${name}.transcript.txt`), transcript)
}

if (limited && !results.length) skip(limited)
console.log(`${harness}: case | graders passed (tool_used graders are n/a here)`)
for (const r of results) console.log(`${r.case} | ${r.passed}/${r.graded}${r.note ? ` | ${r.note}` : ''}${r.verdicts.some(v => v.passed === false) ? ` | failed: ${r.verdicts.filter(v => v.passed === false).map(v => v.name).join(', ')}` : ''}`)
if (limited) console.log(`stopped early: ${limited}`)
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ harness, skipped: null, stoppedEarly: limited, cases: results }, null, 2))
unlock(work)
rmSync(work, { recursive: true, force: true })
