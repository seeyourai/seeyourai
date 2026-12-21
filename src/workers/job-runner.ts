// WHICH runner a job uses, and what it is billed to. Pure, free of Node, so the dashboard can use it too.
//
// A job's runner is one of two today, both Claude: `claude-code` (`claude -p`, the worker's own plan login,
// the default) and `agent-sdk` (the Claude Agent SDK on an Anthropic API key). It is chosen in this order:
// what was asked, the card (a label `runner:agent-sdk`), the agent's own "Runs on", auto placement, then claude-code.
// Codex, Antigravity and the rest keep their own harness setting (job-command.ts) and are not runner choices
// here: a new runner is a new entry in RUNNER_CHOICES and a new case in the worker, nothing else.

import type { JobBilling, JobRunner, JobTokens } from './run-record.ts'
import { aboutOf } from '../harness/which.ts'
export type { JobTokens } from './run-record.ts'

/** The runners a card or an agent may choose between. */
export const RUNNER_CHOICES = ['claude-code', 'agent-sdk'] as const
export type RunnerChoice = (typeof RUNNER_CHOICES)[number]

export const isRunnerChoice = (v: unknown): v is RunnerChoice => typeof v === 'string' && (RUNNER_CHOICES as readonly string[]).includes(v)

/** The runner a card asks for: a label `runner:<name>`. Null = it does not say. An unknown name is an error to say, never a silent default. */
export function cardRunner(task: { labels?: readonly string[] }): { runner: RunnerChoice } | { error: string } | null {
  for (const l of task.labels ?? []) {
    const m = /^runner:\s*(.+)$/i.exec(l.trim())
    if (!m) continue
    const name = m[1]!.trim().toLowerCase()
    return isRunnerChoice(name) ? { runner: name } : { error: `the card's label '${l.trim().slice(0, 60)}' names no runner (use ${RUNNER_CHOICES.map(r => `runner:${r}`).join(' or ')})` }
  }
  return null
}

/** An agent's own "Runs on" (its declaration's BOT_HARNESS) as a job runner: the Agent SDK one, else none. */
export const agentRunner = (harness: string | undefined): RunnerChoice | null => ((harness ?? '').trim() && aboutOf((harness ?? '').trim())?.account === 'api-key' ? 'agent-sdk' : null)

export type RunnerPick = { ok: true; runner: RunnerChoice; from: 'asked' | 'card' | 'agent' | 'placement' | 'default' } | { ok: false; error: string }

/** The order: what was asked for, the card, the agent's default, auto placement, claude-code. */
export function chooseRunner(o: { asked?: RunnerChoice; card?: { labels?: readonly string[] }; agentHarness?: string; placed?: RunnerChoice }): RunnerPick {
  if (o.asked) return { ok: true, runner: o.asked, from: 'asked' }
  const c = o.card ? cardRunner(o.card) : null
  if (c && 'error' in c) return { ok: false, error: c.error }
  if (c) return { ok: true, runner: c.runner, from: 'card' }
  const a = agentRunner(o.agentHarness)
  if (a) return { ok: true, runner: a, from: 'agent' }
  if (o.placed) return { ok: true, runner: o.placed, from: 'placement' }
  return { ok: true, runner: 'claude-code', from: 'default' }
}

/** The spending and length caps of an Agent SDK job (a key pays for it): the default, and the most anyone may ask for. */
export const DEFAULT_MAX_BUDGET_USD = 5
export const DEFAULT_MAX_TURNS = 100
export const CAP_MAX_BUDGET_USD = 100
export const CAP_MAX_TURNS = 1000

const posNum = (v: unknown, cap: number): number | undefined => {
  const n = typeof v === 'string' ? Number(v.trim()) : v
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(cap, n) : undefined
}

/**
 * The caps for a job. The ceiling is the default, or the owner's own value (workers/job-limits.ts), never above the
 * hard caps. A card's labels (`budget:2.50`, `turns:40`) and an agent's declaration (`BOT_JOB_MAX_BUDGET_USD`,
 * `BOT_JOB_MAX_TURNS`) can only LOWER it: the card label wins over the agent, and neither can go above the ceiling.
 * A value that is not a positive number is ignored, not guessed.
 */
export function jobLimits(o: { card?: { labels?: readonly string[] }; decl?: Record<string, string | undefined>; owner?: { maxBudgetUsd?: number; maxTurns?: number } }): { maxBudgetUsd: number; maxTurns: number } {
  const label = (name: string) => {
    for (const l of o.card?.labels ?? []) { const m = new RegExp(`^${name}:\\s*(.+)$`, 'i').exec(l.trim()); if (m) return m[1]!.trim() }
    return undefined
  }
  const budgetCeil = posNum(o.owner?.maxBudgetUsd, CAP_MAX_BUDGET_USD) ?? DEFAULT_MAX_BUDGET_USD
  const turnsCeil = Math.floor(posNum(o.owner?.maxTurns, CAP_MAX_TURNS) ?? DEFAULT_MAX_TURNS)
  const asked = posNum(label('budget'), CAP_MAX_BUDGET_USD) ?? posNum(o.decl?.BOT_JOB_MAX_BUDGET_USD, CAP_MAX_BUDGET_USD)
  const askedTurns = posNum(label('turns'), CAP_MAX_TURNS) ?? posNum(o.decl?.BOT_JOB_MAX_TURNS, CAP_MAX_TURNS)
  return {
    maxBudgetUsd: Math.round(Math.min(asked ?? budgetCeil, budgetCeil) * 100) / 100,
    maxTurns: Math.max(1, Math.min(Math.floor(askedTurns ?? turnsCeil), turnsCeil)),
  }
}

/** What each runner is billed to. The Agent SDK is always an API key; a Claude Code job is whatever that computer is logged in with, which the primary does not know, so it stays unknown unless set. */
export const billingOfRunner = (r: JobRunner | undefined): JobBilling | undefined => (r === 'agent-sdk' ? 'api-key' : undefined)

const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e12 ? Math.round(v) : undefined)

/**
 * What a `result` line of Claude Code's stream-json (and of the Agent SDK, which is the same message) reports:
 * `total_cost_usd`, and the totals of `modelUsage` (every model call, subagents included) else `usage`.
 * Only numbers that are there; nothing is estimated.
 */
export function usageOf(result: Record<string, unknown>): { costUsd?: number; tokens?: JobTokens } {
  const cost = typeof result.total_cost_usd === 'number' && Number.isFinite(result.total_cost_usd) && result.total_cost_usd >= 0 && result.total_cost_usd < 1e6 ? result.total_cost_usd : undefined
  let input = 0, output = 0, cacheRead = 0, cacheCreation = 0, seen = false
  const mu = result.modelUsage
  if (mu && typeof mu === 'object') {
    for (const u of Object.values(mu as Record<string, Record<string, unknown>>)) {
      if (!u || typeof u !== 'object') continue
      const i = count(u.inputTokens), o = count(u.outputTokens)
      if (i === undefined && o === undefined) continue
      seen = true
      input += i ?? 0; output += o ?? 0; cacheRead += count(u.cacheReadInputTokens) ?? 0; cacheCreation += count(u.cacheCreationInputTokens) ?? 0
    }
  }
  if (!seen && result.usage && typeof result.usage === 'object') {
    const u = result.usage as Record<string, unknown>
    const i = count(u.input_tokens), o = count(u.output_tokens)
    if (i !== undefined || o !== undefined) {
      seen = true
      input = i ?? 0; output = o ?? 0; cacheRead = count(u.cache_read_input_tokens) ?? 0; cacheCreation = count(u.cache_creation_input_tokens) ?? 0
    }
  }
  return {
    ...(cost !== undefined ? { costUsd: cost } : {}),
    ...(seen ? { tokens: { input, output, ...(cacheRead ? { cacheRead } : {}), ...(cacheCreation ? { cacheCreation } : {}) } } : {}),
  }
}

/** Tokens as the record keeps them: whole non-negative numbers only, or nothing. */
export function cleanTokens(raw: unknown): JobTokens | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const input = count(r.input), output = count(r.output)
  if (input === undefined || output === undefined) return undefined
  const cacheRead = count(r.cacheRead), cacheCreation = count(r.cacheCreation)
  return { input, output, ...(cacheRead ? { cacheRead } : {}), ...(cacheCreation ? { cacheCreation } : {}) }
}

/** "12.3k tokens" / "850 tokens": in plus out, for a small line. */
export function tokenWords(t: JobTokens | undefined): string | null {
  if (!t) return null
  const n = t.input + t.output + (t.cacheRead ?? 0) + (t.cacheCreation ?? 0)
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k tokens` : `${n} tokens`
}
