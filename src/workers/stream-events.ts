// Claude Code and Antigravity (`agy`) `--output-format stream-json` lines, as a job's typed
// events (job-store.ts). Pure: one line in, what it means out. The model's words become
// `progress` (they go on the card, joined and rate-limited); tool calls become `tool` (shown
// in the stream, never on the card); the final `result` record is the job's answer.

import { maskSecrets } from '../lib/core/mask-secrets.ts'
import type { JobEvent } from './job-store.ts'
import { toolLine } from './job-terminal-view.ts'
import { usageOf, type JobTokens } from './job-runner.ts'

export type StreamLine =
  | { kind: 'events'; events: JobEvent[]; /** The text as it came, when it is only a piece of what the model says: a secret may lie across two, so whoever shows it joins them first. */ piece?: string; /** The step a piece is from. */ step?: unknown }
  | { kind: 'result'; ok: boolean; text: string; events: JobEvent[]; costUsd?: number; tokens?: JobTokens; limit?: 'budget' | 'turns' }
  | { kind: 'none' }

const MAX_TEXT = 6000
const textCut = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s)
/** What the model says to the person goes whole (Markdown, line breaks) up to this many characters: a clone's thread shows it. */
const SAY_MAX = 20_000
const SAY_CUT = '… (cut, full text in the clone log)'
const sayCut = (s: string) => (s.length > SAY_MAX ? `${s.slice(0, SAY_MAX - SAY_CUT.length)}${SAY_CUT}` : s)

/** Web addresses in an answer, as card links (at most three; http and https only). */
export function linksIn(text: string): JobEvent[] {
  const out: JobEvent[] = []
  for (const m of text.matchAll(/https?:\/\/[^\s<>()"'`\]]+/g)) {
    const url = m[0].replace(/[.,;:!?]+$/, '')
    // An address that holds a secret is no link.
    if (maskSecrets(url) === url && !out.some(e => e.type === 'link' && e.url === url)) out.push({ type: 'link', url })
    if (out.length >= 3) break
  }
  return out
}

/** What happens to a text before it is cut (a secret is masked whole or not at all): `tool` a tool's line, `text` other words. `whole`: words are not cut. */
export interface BeforeCut { tool?: (s: string) => string; text?: (s: string) => string; whole?: true }

export function parseStreamLine(line: string, before: BeforeCut = {}): StreamLine {
  const words = before.text ?? ((s: string) => s)
  const say = (s: string) => (before.whole ? words(s) : sayCut(words(s)))
  const cut = (s: string) => (before.whole ? words(s) : textCut(words(s)))
  let o: Record<string, unknown>
  try { o = JSON.parse(line) as Record<string, unknown> } catch { return { kind: 'none' } }
  if (!o || typeof o !== 'object') return { kind: 'none' }
  if (o.type === 'assistant') {
    const content = (o.message as { content?: unknown } | undefined)?.content
    const events: JobEvent[] = []
    for (const c of Array.isArray(content) ? content : []) {
      const b = c as Record<string, unknown>
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) events.push({ type: 'progress', text: say(b.text) })
      if (b.type === 'tool_use' && typeof b.name === 'string') events.push({ type: 'tool', text: toolLine(b.name, b.input, 200, before.tool) })
    }
    // The same structure as an agent's transcript (auth-health.ts): the error field, never the words of the notice. Last, so any later words clear it.
    if (o.error === 'rate_limit') events.push({ type: 'limit' })
    return events.length ? { kind: 'events', events } : { kind: 'none' }
  }
  if (o.type === 'result') {
    const text = typeof o.result === 'string' ? o.result : ''
    const ok = o.is_error !== true && o.subtype === 'success'
    const events: JobEvent[] = ok ? linksIn(text) : [{ type: 'error', text: cut(`claude reported ${String(o.subtype)}: ${text}`) }]
    const limit = o.subtype === 'error_max_budget_usd' ? 'budget' as const : o.subtype === 'error_max_turns' ? 'turns' as const : undefined
    return { kind: 'result', ok, text, events, ...usageOf(o), ...(limit ? { limit } : {}) }
  }
  if (o.event === 'step_update') {
    const s = o.step_update as Record<string, unknown> | undefined
    if (s && typeof s === 'object' && s.step_type === 'agent_response' && typeof s.text_delta === 'string' && s.text_delta) {
      // A piece that is only space matters too: it may be the line's end.
      return { kind: 'events', events: s.text_delta.trim() ? [{ type: 'progress', text: say(s.text_delta) }] : [], piece: s.text_delta, step: s.step_index }
    }
    return { kind: 'none' }
  }
  if (o.event === 'result') {
    const r = o.result as Record<string, unknown> | undefined
    if (!r || typeof r !== 'object') return { kind: 'none' }
    const ok = r.status === 'SUCCESS'
    const text = typeof r.response === 'string' ? r.response : (typeof r.error === 'string' ? r.error : '')
    const events: JobEvent[] = ok
      ? linksIn(text)
      : [{ type: 'error', text: cut(`antigravity reported ${String(r.status ?? 'error')}${text ? `: ${text}` : ''}`) }]
    return { kind: 'result', ok, text, events }
  }
  if (o.event === 'error') {
    const msg = typeof o.error === 'string' ? o.error : (typeof o.message === 'string' ? o.message : '')
    return msg ? { kind: 'events', events: [{ type: 'error', text: cut(msg) }] } : { kind: 'none' }
  }
  return { kind: 'none' }
}
