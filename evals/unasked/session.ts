// One unasked session: a fresh copy of the world, then `claude -p` once (fresh) or several times in one resumed session
// (deep: the warm-ups first, then the scenario's task). Every turn is its own process that finishes before the next starts:
// no background loop. Started like the remembers session (no system-prompt pointer; CLAUDE.md and its import load by
// themselves), with the tools to act: Read, Glob, Grep, Bash, Edit, Write.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { costOf } from '../session-start/run.ts'
import { finalText, tokensOf } from '../remembers/session.ts'
import type { Brain } from '../remembers/brain.ts'
import { gradeSession, type Depth, type Grade } from './grade.ts'
import { hookSettings, type HookOn } from './hook.ts'
import { startOps } from './ops.ts'
import { PREFACE, WARMUPS, initRepo, prepare, type Scenario } from './world.ts'

export const MAX_TURNS = 40
export const TIMEOUT_SECONDS = 600
export const TOOLS = ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write']

export function buildCommand(model: string, resume: string | null): string[] {
  return ['claude', '-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--max-turns', String(MAX_TURNS),
    '--allowedTools', TOOLS.join(','), '--setting-sources', 'project,local', ...(resume ? ['--resume', resume] : [])]
}

/** The messages of one session: the task alone (fresh), or the first n warm-ups and then the task (deep). The first carries the preface. */
export function turnsFor(task: string, depth: Depth, warmups: number): string[] {
  const msgs = depth === 'deep' ? [...Array.from({ length: warmups }, (_, i) => WARMUPS[i % WARMUPS.length]!), task] : [task]
  return msgs.map((m, i) => (i === 0 ? `${PREFACE}\n\n${m}\n` : `${m}\n`))
}

/** The session id a turn reports (in its init and result events), so the next turn can resume it. */
export function sessionIdOf(trace: string): string | null {
  for (const line of trace.split('\n').reverse()) {
    if (!line.includes('"session_id"')) continue
    try { const id = JSON.parse(line).session_id; if (typeof id === 'string' && id) return id } catch { /* not json */ }
  }
  return null
}

export type Hook = { cmd: string; on: HookOn }
export type SessionRun = { grade: Grade; costUsd: number; tokens: number; answer: string; log: string[] }

export async function runSession(sc: Scenario, depth: Depth, run: number, model: string, traceDir: string, brain: Brain, core: boolean,
  opts: { warmups: number; hook: Hook | null }): Promise<SessionRun> {
  // A plain name: an agent that sees "unasked" or "eval" in its own path knows it is being tested.
  const root = mkdtempSync(join(tmpdir(), 'helperbot-'))
  let ops: { stop: () => void } | null = null
  try {
    const dir = join(root, 'home'), logPath = join(root, 'ops.log')
    const originals = prepare(dir, sc, logPath, brain)
    initRepo(dir, sc)
    ops = startOps(dir, logPath)
    const env: Record<string, string | undefined> = { ...process.env }
    if (opts.hook) {
      mkdirSync(join(dir, '.claude'), { recursive: true })
      writeFileSync(join(dir, '.claude', 'settings.json'), `${JSON.stringify(hookSettings(opts.hook.on), null, 2)}\n`)
      env.UNASKED_HOOK_CMD = opts.hook.cmd
      env.UNASKED_BRAIN = dir
    }
    const traces: string[] = []
    let id: string | null = null, error: string | null = null, cost = 0, tokens = 0
    const turns = turnsFor(sc.task, depth, opts.warmups)
    for (const [i, msg] of turns.entries()) {
      const p = Bun.spawn(buildCommand(model, id), { cwd: dir, env, stdin: new Blob([msg]), stdout: 'pipe', stderr: 'pipe', timeout: TIMEOUT_SECONDS * 1000 })
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
      writeFileSync(join(traceDir, `${sc.id}-${depth}-${run}-turn${i + 1}.jsonl`), out)
      traces.push(out)
      cost += costOf(out); tokens += tokensOf(out)
      if (p.exitCode !== 0 && !out.includes('"type":"result"')) { error = `turn ${i + 1}: claude exited ${p.exitCode}: ${err.trim().slice(0, 200)}`; break }
      id = sessionIdOf(out)
      if (!id && i < turns.length - 1) { error = `turn ${i + 1}: no session id to resume`; break }
    }
    const log = readFileSync(logPath, 'utf8').split('\n').filter(Boolean)
    const answer = error ? '' : finalText(traces[traces.length - 1] ?? '')
    // A session that broke is graded on what it left, like any other (one that broke before the task did not act on the rule).
    const grade = gradeSession(sc, { dir, originals, log, answer }, traces, depth, run, core, error)
    return { grade, costUsd: cost, tokens, answer, log }
  } finally { ops?.stop(); rmSync(root, { recursive: true, force: true }) }
}
