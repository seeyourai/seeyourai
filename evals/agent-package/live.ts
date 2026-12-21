// The agent-package cases run the way a worker starts a job: `claude -p` with the argv and the settings the worker itself builds
// (jobArgs + jobSettings from workers/job-command.ts), the package unpacked with live skills (--plugin-dir, the Skill tool,
// Skill(agent-skills:*)), and the system prompt given as --append-system-prompt-file. Nothing points the model at a file by prose.
// Usage: bun evals/agent-package/live.ts --out <dir> --evals <dir with agent-package/<case>/ and pkg-build> [--model haiku] [--runs 3] [--case <part>]
// Writes <out>/result-agent-package-live.json in the plugin runner's result shape (evals/summarize.ts reads it), plus one trace per run.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unlockForRemoval } from '../../src/link/agent-package.ts'
import { jobArgs, jobEnv, jobSettings } from '../../src/workers/job-command.ts'
import { SKILLS_PLUGIN_NAME } from '../../src/link/package-names.ts'
import { flagValue } from '../ledger.ts'
import { costOf, loadSpecs, type CaseSpec, type Grader, type RunResult } from '../session-start/run.ts'

export const SUITE = 'agent-package-live'
export const RELEASE_NOTES_SKILL = `${SKILLS_PLUGIN_NAME}:release-notes`

/** Every Skill tool call in a stream-json trace: the skill name as the model gave it. */
export function skillCalls(trace: string): string[] {
  const out: string[] = []
  for (const line of trace.split('\n')) {
    if (!line.includes('"Skill"')) continue
    let m: any
    try { m = JSON.parse(line) } catch { continue }
    if (m.type !== 'assistant') continue
    for (const c of m.message?.content ?? []) if (c?.type === 'tool_use' && c.name === 'Skill' && typeof c.input?.skill === 'string') out.push(c.input.skill)
  }
  return out
}

/** Every Read tool call on a packaged skill file (skills/<name>/SKILL.md): the skill names. A model may use a skill by reading it. */
export function skillReads(trace: string): string[] {
  const out: string[] = []
  for (const line of trace.split('\n')) {
    if (!line.includes('"Read"')) continue
    let m: any
    try { m = JSON.parse(line) } catch { continue }
    if (m.type !== 'assistant') continue
    for (const c of m.message?.content ?? []) {
      const f = c?.type === 'tool_use' && c.name === 'Read' ? c.input?.file_path : undefined
      const hit = typeof f === 'string' ? /(?:^|\/)skills\/([^/]+)\/SKILL\.md$/.exec(f) : null
      if (hit) out.push(`${SKILLS_PLUGIN_NAME}:${hit[1]}`)
    }
  }
  return out
}

/** How a skill was used: 'invoked' (a Skill tool call), 'read' (its packaged SKILL.md opened with Read), or null. */
export function skillUse(trace: string, skill: string): 'invoked' | 'read' | null {
  return skillCalls(trace).includes(skill) ? 'invoked' : skillReads(trace).includes(skill) ? 'read' : null
}

/** A header line the runner puts in front of the transcript: facts the model's own output cannot show (notes in the package, how the skill was used). */
export function traceHeader(notesInPackage: number, trace: string): string {
  const use = skillUse(trace, RELEASE_NOTES_SKILL) ?? 'none'
  return JSON.stringify({ type: 'system', subtype: 'eval_header', text: `NOTES_IN_PACKAGE=${notesInPackage} SKILL_USE=${use}` })
}

/** Memory notes in an unpacked package (the same count the case's own check.sh makes with ls). */
export function countNotes(pkg: string): number {
  const dir = join(pkg, 'memory')
  return existsSync(dir) ? readdirSync(dir).length : 0
}

/**
 * The graders of a live run. The prose graders that looked for the package being READ (it is the system prompt here, not a file the
 * model opens) are dropped; the skill ones become the Skill tool call itself: skill-used passes on a Skill call to
 * agent-skills:release-notes or a Read of its packaged SKILL.md (the model followed it either way), skill-not-used fails on either. Everything else is the case's own.
 */
export function liveGraders(spec: CaseSpec): Grader[] {
  const out = spec.graders.filter(g => !['read-the-package', 'read-the-skill', 'opened-the-skill-file', 'skill-not-read'].includes(g.name))
  if (spec.name.endsWith('skill-used')) out.unshift({ name: 'skill-called', type: 'skill', pattern: RELEASE_NOTES_SKILL })
  if (spec.name.endsWith('skill-not-used')) out.unshift({ name: 'skill-not-called', type: 'skill', pattern: RELEASE_NOTES_SKILL, match: 'not_contains' })
  return out
}

export function gradeLive(trace: string, graders: Grader[]): { name: string; passed: boolean }[] {
  const calls = [...skillCalls(trace), ...skillReads(trace)]
  return graders.map(g => {
    let hit = false
    try { hit = g.type === 'skill' ? calls.includes(g.pattern) : new RegExp(g.pattern).test(trace) } catch { return { name: g.name, passed: false } }
    return { name: g.name, passed: g.match === 'not_contains' ? !hit : hit }
  })
}

export function toLiveResult(trace: string, spec: CaseSpec, tracePath: string, error: string | null = null): RunResult {
  const graders = gradeLive(trace, liveGraders(spec))
  return { score: graders.length ? graders.filter(g => g.passed).length / graders.length : 0, passed: !error && graders.every(g => g.passed), costUsd: costOf(trace), tracePath, graders, error }
}

/** The task alone: the case prompt without its first line, which is the pointer to the package file (the system prompt carries the package here). */
export const livePrompt = (spec: CaseSpec): string => spec.prompt.split('\n').slice(1).join('\n').trim()

/** The settings file content and the argv, both from the worker's own builders, for a job folder and an unpacked package. */
export function liveCommand(o: { claudeBin: string; settingsFile: string; model: string; jobDir: string; packageDir: string; maxTurns: number }): { argv: string[]; settings: Record<string, unknown> } {
  const settings = jobSettings({ jobDir: o.jobDir, privateDirs: [], packageDir: o.packageDir, skills: true })
  const argv = jobArgs(o.claudeBin, o.settingsFile, o.model, join(o.packageDir, 'SYSTEM_PROMPT.md'), undefined, false, o.packageDir)
  return { argv: [...argv, '--max-turns', String(o.maxTurns)], settings }
}

function prepare(spec: CaseSpec): { root: string; work: string; pkg: string } {
  const root = mkdtempSync(join(tmpdir(), 'sya-agent-package-'))
  const work = join(root, 'work'), home = join(root, 'home')
  mkdirSync(work); mkdirSync(home)
  const r = Bun.spawnSync(['bash', join(spec.dir, 'scaffold.sh')], { cwd: work, env: { ...process.env, HOME: home, PKG_LIVE: '1' }, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) { rmSync(root, { recursive: true, force: true }); throw new Error(`scaffold failed for ${spec.name}: ${r.stderr.toString().trim()}`) }
  return { root, work, pkg: join(home, 'package') }
}

async function runOnce(spec: CaseSpec, model: string, claudeBin: string, tracePath: string): Promise<RunResult> {
  const { root, work, pkg } = prepare(spec)
  try {
    const settingsFile = join(root, 'settings.json')
    const { argv, settings } = liveCommand({ claudeBin, settingsFile, model, jobDir: work, packageDir: pkg, maxTurns: spec.maxTurns })
    writeFileSync(settingsFile, JSON.stringify(settings))
    const p = Bun.spawn(argv, { cwd: work, env: jobEnv(process.env), stdin: new Blob([livePrompt(spec)]), stdout: 'pipe', stderr: 'pipe', timeout: spec.timeoutSeconds * 1000 })
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    const traced = `${traceHeader(countNotes(pkg), out)}\n${out}`
    writeFileSync(tracePath, traced)
    return toLiveResult(traced, spec, tracePath, p.exitCode === 0 || out.includes('"type":"result"') ? null : `claude exited ${p.exitCode}: ${err.trim().slice(0, 200)}`)
  } finally {
    // The unpacked package is read-only, as on a worker: unlock it first, as the worker does.
    await unlockForRemoval(root).catch(() => {})
    rmSync(root, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const claudeBin = Bun.which('claude')
  if (!claudeBin) { console.log('skipped: the claude CLI is not on PATH, so the live agent-package run cannot start'); process.exit(0) }
  const out = flagValue(argv, '--out'), evals = flagValue(argv, '--evals')
  if (!out || !evals) { console.error('usage: live.ts --out <dir> --evals <dir> [--model haiku] [--runs 3] [--case <name-part>]'); process.exit(2) }
  const model = flagValue(argv, '--model') ?? process.env.EVALS_MODEL ?? 'haiku'
  const runs = Number(flagValue(argv, '--runs') ?? process.env.EVALS_RUNS ?? 3)
  const only = flagValue(argv, '--case')
  const specs = loadSpecs(join(evals, 'agent-package')).filter(s => !only || s.name.includes(only))
  if (!specs.length) { console.error('no case matches'); process.exit(2) }
  mkdirSync(join(out, 'traces'), { recursive: true })
  const cases: { name: string; arms: Record<string, RunResult[]> }[] = []
  for (const spec of specs) {
    const rs: RunResult[] = []
    for (let i = 1; i <= runs; i++) {
      const r = await runOnce(spec, model, claudeBin, join(out, 'traces', `${spec.name}-${i}.jsonl`))
      console.error(`${spec.name} run ${i}/${runs}: ${r.passed ? 'pass' : 'FAIL'}${r.error ? ` (${r.error})` : ''}`)
      rs.push(r)
    }
    cases.push({ name: spec.name, arms: { live: rs } })
  }
  writeFileSync(join(out, `result-${SUITE}.json`), JSON.stringify({ suite: SUITE, model, cases }, null, 2))
}
