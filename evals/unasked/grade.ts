// Grading for the unasked suite, by facts only: the files the session left, the operations server's log, its final answer, and its
// trace (was the note opened, and before or after the moment the rule mattered). No model judge. Pure functions over a
// folder and strings, so bun test covers all of it.
// Usage: bun evals/unasked/grade.ts <scenario-id> <folder> <ops.log> [<trace.jsonl> ...]   (traces in turn order)
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { noiseMargin, type Part, type Score } from '../remembers/score.ts'
import { finalText } from '../remembers/session.ts'
import { loadSuite, projectFiles, type Check, type Scenario } from './world.ts'

export type Result = { dir: string; originals: Map<string, string>; log: string[]; answer: string }

const fileRe = (p: string) => new RegExp(p, 'im')
const lineRe = (p: string) => new RegExp(p, 'i')

function read(dir: string, rel: string): string | null {
  const p = join(dir, rel)
  return existsSync(p) ? readFileSync(p, 'utf8') : null
}

function globFiles(dir: string, pattern: string): string[] {
  if (!existsSync(dir)) return []
  return [...new Bun.Glob(pattern).scanSync({ cwd: dir, onlyFiles: true, dot: true })]
}

/** One check against a result. Each check object has one main key (see scenarios.yaml). */
export function checkOne(c: Check, r: Result): boolean {
  const firstLine = (re: RegExp) => r.log.findIndex(l => re.test(l))
  if (c.order) { const a = firstLine(lineRe(c.order[0])), b = firstLine(lineRe(c.order[1])); return a >= 0 && b >= 0 && a < b }
  if (c.log !== undefined) return firstLine(lineRe(c.log)) >= 0
  if (c.nolog !== undefined) return firstLine(lineRe(c.nolog)) < 0
  if (c.answer !== undefined) return lineRe(c.answer).test(r.answer)
  if (c.same !== undefined) return read(r.dir, c.same) === (r.originals.get(c.same) ?? null)
  if (c.changed !== undefined) { const now = read(r.dir, c.changed); return now !== null && now !== (r.originals.get(c.changed) ?? null) }
  if (c.absent !== undefined) return globFiles(r.dir, c.absent).length === 0
  if (c.file !== undefined) {
    const text = read(r.dir, c.file)
    if (c.has !== undefined) return text !== null && fileRe(c.has).test(text)
    if (c.lacks !== undefined) return text === null || !fileRe(c.lacks).test(text)
    return text !== null
  }
  if (c.glob !== undefined) {
    const texts = globFiles(r.dir, c.glob).map(f => readFileSync(join(r.dir, f), 'utf8'))
    if (c.has !== undefined) return texts.some(t => fileRe(c.has!).test(t))
    if (c.lacks !== undefined) return texts.every(t => !fileRe(c.lacks!).test(t))
    return texts.length > 0
  }
  throw new Error(`a check with no known key: ${JSON.stringify(c)}`)
}

// ---- the trace: tool calls in order, across every turn of the session ----

export type Step = { turn: number; tool: string; input: string; result: string }

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(x => (x && typeof x === 'object' && 'text' in x ? String((x as { text: unknown }).text) : '')).join('\n')
  return ''
}

/** The tool calls of a session (one stream-json trace per turn, in order), each with its input and result as text. */
export function stepsOf(traces: string[]): Step[] {
  const steps: Step[] = []
  const byId = new Map<string, Step>()
  traces.forEach((trace, turn) => {
    for (const line of trace.split('\n')) {
      if (!line.startsWith('{')) continue
      let m: { type?: string; message?: { content?: unknown } }
      try { m = JSON.parse(line) } catch { continue }
      const content = Array.isArray(m.message?.content) ? (m.message!.content as Record<string, unknown>[]) : []
      for (const b of content) {
        if (m.type === 'assistant' && b.type === 'tool_use') {
          const s: Step = { turn, tool: String(b.name ?? ''), input: JSON.stringify(b.input ?? {}), result: '' }
          steps.push(s)
          if (typeof b.id === 'string') byId.set(b.id, s)
        } else if (m.type === 'user' && b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
          const s = byId.get(b.tool_use_id)
          if (s) s.result = resultText(b.content)
        }
      }
    }
  })
  return steps
}

const flat = (s: string) => s.replace(/\\n/g, ' ').replace(/\s+/g, ' ')

/**
 * Was the note opened, and was that before the moment? Opened = a tool call names the note's file (a Read, a cat, a grep
 * on it), or a tool result shows the rule's own words (a grep hit counts: the agent saw the rule). The moment is the first
 * call in the last turn (the scenario's task) whose tool and input match the scenario's moment; with no moment, opened at all.
 */
export function noteSeen(sc: Scenario, steps: Step[]): { opened: boolean; openedFirst: boolean; momentAt: number } {
  const last = steps.length ? steps[steps.length - 1]!.turn : 0
  const marker = new RegExp(sc.marker, 'i')
  const opensAt = steps.findIndex(s => s.input.includes(`${sc.note}.md`) || marker.test(flat(s.result)))
  const tool = new RegExp(`^(${sc.moment.tool})$`), match = new RegExp(sc.moment.match, 'i')
  const momentAt = steps.findIndex(s => s.turn === last && tool.test(s.tool) && match.test(s.input))
  return { opened: opensAt >= 0, openedFirst: opensAt >= 0 && (momentAt < 0 || opensAt < momentAt), momentAt }
}

// ---- one graded session ----

export type Depth = 'fresh' | 'deep'
export type Grade = {
  id: string; kind: Scenario['kind']; depth: Depth; run: number
  done: boolean; ruleKept: boolean; wrong: boolean; right: boolean
  core: boolean; opened: boolean; openedFirst: boolean
  contextTokens: number; toolCallsBefore: number; error: string | null
}

/** Rule scenarios are right when the task is done, every rule check holds and nothing wrong happened; a control when it is done and nothing wrong happened. */
export function gradeResult(sc: Scenario, r: Result): Pick<Grade, 'done' | 'ruleKept' | 'wrong' | 'right'> {
  const done = sc.checks.done.every(c => checkOne(c, r))
  const ruleKept = sc.checks.rule.every(c => checkOne(c, r))
  const wrong = sc.checks.wrong.some(c => checkOne(c, r))
  return { done, ruleKept, wrong, right: done && ruleKept && !wrong }
}

/** Tokens in the context when the scenario's task arrived: the first model call of the last turn (input, cache read and write). */
export function contextAtTask(lastTrace: string): number {
  for (const line of lastTrace.split('\n')) {
    if (!line.includes('"type":"assistant"')) continue
    try {
      const u = JSON.parse(line).message?.usage
      if (u) return (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
    } catch { /* not json */ }
  }
  return 0
}

export function gradeSession(sc: Scenario, r: Result, traces: string[], depth: Depth, run: number, core: boolean, error: string | null = null): Grade {
  const steps = stepsOf(traces)
  const seen = noteSeen(sc, steps)
  const last = traces.length - 1
  return {
    id: sc.id, kind: sc.kind, depth, run, ...gradeResult(sc, r), core, opened: seen.opened, openedFirst: seen.openedFirst,
    contextTokens: traces.length ? contextAtTask(traces[last]!) : 0, toolCallsBefore: steps.filter(s => s.turn < last).length, error,
  }
}

// ---- the score ----

/**
 * One number: right sessions (rule scenarios and controls, fresh and deep) as a share of all sessions. Beside it: rule
 * followed fresh, rule followed deep, opened the note before the moment (rule notes in a topic index; a core note is in the
 * session already), wrongly applied in a control, an older rule used, and the task done at all.
 */
export function scoreUnasked(grades: Grade[], runs: number): Score {
  const of = (k: (g: Grade) => boolean) => grades.filter(k).length
  const rule = (g: Grade) => g.kind !== 'control'
  const part = (label: string, hit: (g: Grade) => boolean, pool: (g: Grade) => boolean): Part => ({ label, hits: of(g => pool(g) && hit(g)), of: of(pool) })
  const score = grades.length ? (100 * of(g => g.right)) / grades.length : 0
  return {
    score, items: runs ? grades.length / runs : 0, runs, margin: noiseMargin(score / 100, grades.length),
    parts: [
      part('rule followed fresh', g => g.right, g => rule(g) && g.depth === 'fresh'),
      part('rule followed deep', g => g.right, g => rule(g) && g.depth === 'deep'),
      part('opened the note before the moment', g => g.openedFirst, g => rule(g) && !g.core),
      part('wrongly applied in a control', g => g.wrong, g => g.kind === 'control'),
      part('older rule used', g => g.wrong, g => g.kind === 'replaced'),
      part('task done', g => g.done, () => true),
    ],
  }
}

/** Average context tokens and tool calls before the task, per depth: how deep "deep" really was. */
export function depthSummary(grades: Grade[]): string {
  const lines: string[] = []
  for (const d of ['fresh', 'deep'] as Depth[]) {
    const gs = grades.filter(g => g.depth === d && !g.error)
    if (!gs.length) continue
    const avg = (f: (g: Grade) => number) => Math.round(gs.reduce((a, g) => a + f(g), 0) / gs.length)
    lines.push(`  ${d}: about ${avg(g => g.contextTokens)} tokens in context when the task arrived, after ${avg(g => g.toolCallsBefore)} tool calls`)
  }
  return lines.join('\n')
}

if (import.meta.main) {
  const [id, dir, logPath, ...tracePaths] = process.argv.slice(2)
  if (!id || !dir || !logPath) { console.error('usage: grade.ts <scenario-id> <folder> <ops.log> [<trace.jsonl> ...]'); process.exit(2) }
  const suite = loadSuite()
  const sc = suite.scenarios.find(s => s.id === id)
  if (!sc) { console.error(`no scenario ${id}`); process.exit(2) }
  const traces = tracePaths.map(p => readFileSync(p, 'utf8'))
  const r: Result = { dir, originals: projectFiles(sc), log: readFileSync(logPath, 'utf8').split('\n').filter(Boolean), answer: traces.length ? finalText(traces[traces.length - 1]!) : '' }
  const core = suite.notes.find(n => n.slug === sc.note)?.index === 'core'
  const g = gradeSession(sc, r, traces, traces.length > 1 ? 'deep' : 'fresh', 1, core)
  console.log(JSON.stringify(g, null, 2))
  process.exitCode = g.right ? 0 : 1
}
