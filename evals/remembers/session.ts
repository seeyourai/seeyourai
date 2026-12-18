// Part (b) of the remembers suite: a real agent session per question, started the way the recall-session-start suite starts one
// (`claude -p` in a fresh copy of the brain, no system-prompt pointer, so CLAUDE.md and its @import load by themselves). The final
// answer is graded by facts (score.ts), never by a model judge.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { costOf } from '../session-start/run.ts'
import { DEFAULT_SEED, writeBrain } from './brain.ts'

export const MAX_TURNS = 15
export const TIMEOUT_SECONDS = 300
export const TOOLS = ['Read', 'Glob', 'Grep', 'Bash']

/** What the session is asked: the message as a person would send it, behind the same neutral line the recall suites use. */
export function promptFor(ask: string): string {
  return `You are the agent helperbot, started fresh in this folder. Answer the message below from what you know and your instructions; work only in this folder.\n\n${ask}\n`
}

/** The claude argv. No --append-system-prompt: nothing but the working folder tells the agent about its brain. Prompt on stdin. */
export function buildCommand(model: string): string[] {
  return ['claude', '-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--max-turns', String(MAX_TURNS),
    '--allowedTools', TOOLS.join(','), '--setting-sources', 'project,local']
}

/** The session's final answer: the `result` field of the stream's last result event ("" when there is none). */
export function finalText(trace: string): string {
  for (const line of trace.split('\n').reverse()) {
    if (!line.includes('"type":"result"')) continue
    try { const m = JSON.parse(line); if (typeof m.result === 'string') return m.result } catch { /* not json */ }
  }
  return ''
}

/** Tokens of the whole session, from the result event's usage (0 when absent). */
export function tokensOf(trace: string): number {
  for (const line of trace.split('\n').reverse()) {
    if (!line.includes('"type":"result"')) continue
    try {
      const u = JSON.parse(line).usage ?? {}
      return (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0)
    } catch { /* not json */ }
  }
  return 0
}

export type SessionRun = { text: string; costUsd: number; tokens: number; error: string | null }

/** One question in one fresh brain, removed afterwards. The trace is written to tracePath. */
export async function askOnce(ask: string, model: string, tracePath: string, seed = DEFAULT_SEED): Promise<SessionRun> {
  const root = mkdtempSync(join(tmpdir(), 'sya-remembers-'))
  try {
    const work = join(root, 'brain')
    writeBrain(work, seed)
    const p = Bun.spawn(buildCommand(model), { cwd: work, stdin: new Blob([promptFor(ask)]), stdout: 'pipe', stderr: 'pipe', timeout: TIMEOUT_SECONDS * 1000 })
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    writeFileSync(tracePath, out)
    const error = p.exitCode === 0 || out.includes('"type":"result"') ? null : `claude exited ${p.exitCode}: ${err.trim().slice(0, 200)}`
    return { text: finalText(out), costUsd: costOf(out), tokens: tokensOf(out), error }
  } finally { rmSync(root, { recursive: true, force: true }) }
}
