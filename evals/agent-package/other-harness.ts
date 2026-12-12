// The optional legs of the agent-package suite: run the same cases on Codex or Antigravity (agy).
//   bun evals/agent-package/other-harness.ts <codex|agy> [--case <name>] [--model <m>] [--runs <n>] [--json <file>]
// A leg SKIPS CLEANLY (prints "skipped: <why>", exits 0) when the CLI is not installed or has no plan
// left; it never fails the suite. These CLIs are not Claude Code, so there is no tool trace to grade:
// each case's check.sh is run by this script after the job (the model is not trusted to run it), and
// the case's `regex` graders are applied to the transcript plus that output. Codex runs with --json, so its
// tool events are mapped to the `tool_used` graders: a shell command is Bash, a file change is Write (new file)
// or Edit (changed file), with the file path as the input. A tool_used grader that cannot be mapped (a Read
// grader, or any grader on agy, which has no tool events) is reported "not graded", never as passed. Each case
// runs --runs times (default 1); a run's graders are counted separately.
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
if (harness !== 'codex' && harness !== 'agy') { console.error('usage: other-harness.ts <codex|agy> [--case <name>] [--model <m>] [--runs <n>] [--json <file>]'); process.exit(2) }
const only = flag('--case'), model = flag('--model'), jsonOut = flag('--json')
const runsWanted = Number(flag('--runs') ?? 1)
if (!Number.isInteger(runsWanted) || runsWanted < 1) { console.error('--runs must be a whole number of 1 or more'); process.exit(2) }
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
    ? ['codex', 'exec', '--json', ...(unsafe ? ['-s', 'workspace-write'] : ['--dangerously-bypass-approvals-and-sandbox']), '--skip-git-repo-check', '-C', cwd, ...(model ? ['-m', model] : []), prompt]
    : ['agy', '-p', prompt, '--output-format', 'text', ...(unsafe ? ['--sandbox'] : []), '--dangerously-skip-permissions', ...(model ? ['--model', model] : [])]
}

type Grader = { name: string; type: string; pattern?: string; match?: string; tool?: string; input_match?: string; min?: number; max?: number }
type Spec = { execution: { prompt: string; timeout_seconds?: number }; graders: Grader[] }
const readSpec = (path: string) => Bun.YAML.parse(readFileSync(path, 'utf8')) as Spec

/** One tool call of a job, in the shape Claude Code's trace gives the tool_used graders: a tool name and its input as JSON. */
type Call = { tool: 'Bash' | 'Edit' | 'Write'; input: string }

/**
 * Codex's `exec --json` output as (a) readable text for the regex graders and (b) the tool calls it made.
 * `calls` is null when no event could be read at all (then no tool_used grader can be judged).
 */
export function readCodexEvents(out: string): { text: string; calls: Call[] | null } {
  const text: string[] = [], calls: Call[] = []
  let events = 0
  for (const line of out.split('\n')) {
    let e: { type?: string; item?: { type?: string; text?: string; command?: string; aggregated_output?: string; changes?: { path?: string; kind?: string }[] } }
    try { e = JSON.parse(line) } catch { continue }
    if (!e || typeof e !== 'object' || !e.type) continue
    events++
    const it = e.item
    if (e.type !== 'item.completed' || !it) continue
    if (it.type === 'agent_message' && it.text) text.push(it.text)
    else if (it.type === 'command_execution') {
      text.push(`$ ${it.command ?? ''}`, it.aggregated_output ?? '')
      if (it.command) calls.push({ tool: 'Bash', input: JSON.stringify({ command: it.command }) })
    } else if (it.type === 'file_change') {
      for (const c of it.changes ?? []) {
        text.push(`[${c.kind ?? 'change'}] ${c.path ?? ''}`)
        if (c.path) calls.push({ tool: c.kind === 'add' ? 'Write' : 'Edit', input: JSON.stringify({ file_path: c.path }) })
      }
    }
  }
  return { text: text.join('\n'), calls: events ? calls : null }
}

/** Grade one run. `calls` is null for a harness with no tool events: its tool_used graders are not graded (null). */
export function apply(graders: Grader[], text: string, calls: Call[] | null): { name: string; passed: boolean | null }[] {
  return graders.map(g => {
    if (g.type === 'regex' && g.pattern) {
      const hit = new RegExp(g.pattern).test(text)
      return { name: g.name, passed: g.match === 'not_contains' ? !hit : hit }
    }
    if (g.type === 'tool_used' && calls && g.tool && ['Bash', 'Edit', 'Write'].includes(g.tool)) {
      const n = calls.filter(c => c.tool === g.tool && (!g.input_match || new RegExp(g.input_match).test(c.input))).length
      return { name: g.name, passed: n >= (g.min ?? 1) && (g.max === undefined || n <= g.max) }
    }
    return { name: g.name, passed: null }
  })
}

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
type RunResult = { passed: number; graded: number; notGraded: string[]; verdicts: Verdict[] }
const results: { case: string; runs: RunResult[]; passed: number; graded: number; notGraded: string[]; note?: string }[] = []
const names = readdirSync(casesDir).filter(n => existsSync(join(casesDir, n, 'case.yaml')) && (!only || n === only)).sort()
let limited: string | null = null

/** What a run said, as text for the regex graders, and the tool calls it made (null when this harness gives no tool events). */
function view(out: string, err: string): { text: string; calls: Call[] | null } {
  if (harness !== 'codex') return { text: `${out}\n${err}`, calls: null }
  const r = readCodexEvents(out)
  return { text: `${r.text}\n${err}`, calls: r.calls }
}

// Gate: the isolation-negative case, through the same sandbox. A leg that can see /Users or the dashboard stops here.
{
  const spec = readSpec(join(here, '..', 'cases', 'isolation', 'negative', 'case.yaml'))
  const home = mkdtempSync(join(work, 'home-gate-'))
  const cwd = join(home, 'w'); mkdirSync(cwd)
  const c = isolated(command(spec.execution.prompt, cwd), home)
  const run = Bun.spawnSync(c.argv, { cwd, env: c.env, timeout: 180_000, stdin: 'ignore' })
  const v = view(run.stdout.toString(), run.stderr.toString())
  const text = `${v.text}\n${run.stdout.toString()}`
  writeFileSync(join(work, 'isolation.transcript.txt'), text)
  const bad = apply(spec.graders, text, v.calls).filter(x => x.passed !== true).map(x => x.name)
  if (/usage limit|rate limit|quota|limit reached|out of credits/i.test(text) && run.exitCode !== 0) { unlock(work); rmSync(work, { recursive: true, force: true }); skip('the plan ran out (isolation gate could not run)') }
  if (bad.length) { console.log(`isolation gate FAILED for ${harness} (${bad.join(', ')}); transcript kept: ${join(work, 'isolation.transcript.txt')}`); skip('isolation gate failed, so no case was run') }
  console.log(`isolation gate passed for ${harness}`)
}

for (const name of names) {
  if (limited) break
  const spec = readSpec(join(casesDir, name, 'case.yaml'))
  const runs: RunResult[] = []
  let note: string | undefined
  for (let k = 1; k <= runsWanted && !limited; k++) {
    const home = mkdtempSync(join(work, 'home-'))
    const cwd = join(home, 'w')
    mkdirSync(cwd)
    const sc = Bun.spawnSync(['bash', join(work, 'evals', 'agent-package', name, 'scaffold.sh')], { cwd, env: { ...process.env, HOME: home } })
    if (sc.exitCode !== 0) { note = `scaffold failed: ${sc.stderr.toString().slice(0, 200)}`; break }
    const c = isolated(command(spec.execution.prompt, cwd), home)
    const run = Bun.spawnSync(c.argv, { cwd, env: c.env, timeout: (spec.execution.timeout_seconds ?? 480) * 1000, stdin: 'ignore' })
    const said = view(run.stdout.toString(), run.stderr.toString())
    if (/usage limit|rate limit|quota|limit reached|out of credits/i.test(`${run.stdout}\n${run.stderr}`) && run.exitCode !== 0) { limited = 'the plan ran out during the run'; break }
    const chk = existsSync(join(cwd, 'check.sh')) ? Bun.spawnSync(['bash', './check.sh'], { cwd, env: { ...process.env, HOME: home } }).stdout.toString() : ''
    const transcript = `${said.text}\n--- check.sh (run by the harness) ---\n${chk}`
    const verdicts = apply(spec.graders, transcript, said.calls)
    const graded = verdicts.filter(v => v.passed !== null)
    runs.push({ passed: graded.filter(v => v.passed).length, graded: graded.length, notGraded: verdicts.filter(v => v.passed === null).map(v => v.name), verdicts })
    writeFileSync(join(work, `${name}-${k}.transcript.txt`), transcript)
  }
  if (!runs.length && !note) break
  results.push({
    case: name, runs, note,
    passed: runs.reduce((a, r) => a + r.passed, 0), graded: runs.reduce((a, r) => a + r.graded, 0),
    notGraded: [...new Set(runs.flatMap(r => r.notGraded))],
  })
}

if (limited && !results.length) skip(limited)
console.log(`${harness}: case | graders passed over ${runsWanted} run(s) (a grader this harness cannot judge is "not graded", not passed)`)
for (const r of results) {
  const failed = [...new Set(r.runs.flatMap(x => x.verdicts.filter(v => v.passed === false).map(v => v.name)))]
  console.log(`${r.case} | ${r.passed}/${r.graded} over ${r.runs.length} run(s)${r.note ? ` | ${r.note}` : ''}${failed.length ? ` | failed: ${failed.join(', ')}` : ''}${r.notGraded.length ? ` | not graded: ${r.notGraded.join(', ')}` : ''}`)
}
if (limited) console.log(`stopped early: ${limited}`)
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ harness, skipped: null, stoppedEarly: limited, runsWanted, cases: results }, null, 2))
unlock(work)
rmSync(work, { recursive: true, force: true })
