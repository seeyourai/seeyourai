// The `api` way to decide (decide.ts): one call to Anthropic's Messages API with a key read from an
// owner-only file, the list cached for an hour, a forced tool for the answer. Billed per token.

import { readFileSync, statSync } from 'node:fs'
import { count, type DecideResult, type DecideWay, type Tokens } from './decide.ts'

export const API_URL = 'https://api.anthropic.com/v1/messages'
export const API_VERSION = '2023-06-01'
export const CALL_LIMIT_MS = 5000
/** The cache lifetime asked for on the list. */
export const CACHE_TTL = '1h'
export const MAX_TOKENS = 60

// ---- prices (the one place) -----------------------------------------------------------------------

/** US dollars per million tokens. A model that is not here is refused: its cost cannot be added up. */
export interface Price {
  input: number; output: number; cacheWrite1h: number; cacheRead: number
  /** A prompt of more than `longOver` tokens costs `longTimes` as much, all of it. */
  longOver?: number; longTimes?: number
}
export const PRICES: Record<string, Price> = {
  // https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-18). Check again when a model is added.
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite1h: 0.2, cacheRead: 0.01, longOver: 100_000, longTimes: 5 },
}

export interface Usage { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }

export function costOf(model: string, u: Usage): number | null {
  const p = PRICES[model]
  if (!p) return null
  const prompt = count(u.input_tokens) + count(u.cache_creation_input_tokens) + count(u.cache_read_input_tokens)
  const times = p.longOver && prompt > p.longOver ? p.longTimes ?? 1 : 1
  return (times * (count(u.input_tokens) * p.input + count(u.output_tokens) * p.output + count(u.cache_creation_input_tokens) * p.cacheWrite1h + count(u.cache_read_input_tokens) * p.cacheRead)) / 1e6
}

/** What a call may have cost when no answer said so (it timed out): its whole text written to the cache, at 3 characters a token. */
export const costUnknown = (model: string, body: string): number => costOf(model, { cache_creation_input_tokens: Math.ceil(body.length / 3), output_tokens: MAX_TOKENS }) ?? 0

export const tokensOf = (u: Usage): Tokens => ({ input: count(u.input_tokens), output: count(u.output_tokens), cacheWrite: count(u.cache_creation_input_tokens), cacheRead: count(u.cache_read_input_tokens) })

// ---- the request and the answer -------------------------------------------------------------------

export function buildRequest(model: string, system: string, user: string, label = 'notes', max = 3): Record<string, unknown> {
  return {
    model,
    max_tokens: MAX_TOKENS,
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral', ttl: CACHE_TTL } }],
    tools: [{
      name: `pick_${label}`,
      description: `The numbers of the ${label} to choose, at most ${max}; an empty list when none clearly fit.`,
      input_schema: { type: 'object', properties: { [label]: { type: 'array', items: { type: 'integer' }, maxItems: max } }, required: [label] },
    }],
    tool_choice: { type: 'tool', name: `pick_${label}` },
    messages: [{ role: 'user', content: user }],
  }
}

/** The numbers in an answer: only offered ones, once each, at most `max`, in the model's order. */
export function readAnswer(body: unknown, offered: ReadonlySet<number>, label = 'notes', max = 3): { picks: number[]; usage: Usage } | null {
  if (!body || typeof body !== 'object') return null
  const b = body as { content?: unknown; usage?: unknown }
  const usage = b.usage && typeof b.usage === 'object' ? (b.usage as Usage) : {}
  if (!Array.isArray(b.content)) return null
  const use = b.content.find(c => c && typeof c === 'object' && (c as { type?: unknown }).type === 'tool_use' && (c as { name?: unknown }).name === `pick_${label}`) as { input?: Record<string, unknown> } | undefined
  if (!use) return null
  const list = use.input?.[label]
  const picks: number[] = []
  for (const v of Array.isArray(list) ? list : []) {
    if (typeof v === 'number' && Number.isInteger(v) && offered.has(v) && !picks.includes(v)) picks.push(v)
    if (picks.length >= max) break
  }
  return { picks, usage }
}

/** A key file that others can read is refused. Returns the key, or the reason (never the key) it was refused. */
export function readKey(path: string): { key: string } | { why: string } {
  if (!path) return { why: 'NOTE_PICKER_KEY_FILE is not set' }
  let st
  try { st = statSync(path) } catch { return { why: 'the key file cannot be read' } }
  if (!st.isFile()) return { why: 'the key file is not a file' }
  if (st.mode & 0o077) return { why: 'the key file can be read by others; make it owner-only (chmod 600)' }
  let key = ''
  try { key = readFileSync(path, 'utf8').trim() } catch { return { why: 'the key file cannot be read' } }
  return key ? { key } : { why: 'the key file is empty' }
}

// ---- the way ---------------------------------------------------------------------------------------

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal; redirect?: 'manual' }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export function apiWay(o: { model: string; keyFile: string; workspace: string; fetch: Fetch }): DecideWay {
  let key = ''
  return {
    via: 'api',
    billed: true,
    oneAtATime: false,
    async ready() {
      if (!PRICES[o.model]) return `no known price for the model ${o.model.slice(0, 60)}`
      const k = readKey(o.keyFile)
      if ('why' in k) return k.why
      key = k.key
      return null
    },
    async run(c): Promise<DecideResult> {
      const t0 = Date.now()
      const fail = (kind: 'timeout' | 'refused' | 'unreadable' | 'failed', why: string, usd = 0): DecideResult => ({ ok: false, kind, why, usd, ms: Date.now() - t0, via: 'api' })
      if (!key) return fail('failed', 'has no key')
      const headers: Record<string, string> = { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': API_VERSION }
      if (o.workspace) headers['anthropic-workspace-id'] = o.workspace
      const body = JSON.stringify(buildRequest(o.model, c.system, c.user, c.label, c.max))
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), c.limitMs ?? CALL_LIMIT_MS)
      let res
      let raw: unknown
      try {
        res = await Promise.race([
          o.fetch(API_URL, { method: 'POST', headers, body, signal: ctl.signal }),
          new Promise<never>((_, no) => ctl.signal.addEventListener('abort', () => no(new Error('timed out')))),
        ])
        if (res.ok) raw = await res.json()
      } catch (e) {
        // It may have been answered, and billed, all the same: counted at its most.
        // Only what this code knows how to say: a fetch error's own text could carry request details.
        const timedOut = e instanceof Error && e.message === 'timed out'
        return fail(timedOut ? 'timeout' : 'failed', `failed (${timedOut ? 'timed out' : e instanceof Error ? e.name : 'failed'})`, costUnknown(o.model, body))
      } finally { clearTimeout(timer) }
      if (!res.ok) return fail('refused', `was refused (HTTP ${res.status})`)
      const ans = readAnswer(raw, c.offered, c.label, c.max)
      if (!ans) return fail('unreadable', 'got an answer it could not read', costUnknown(o.model, body))
      return { ok: true, picks: ans.picks, tokens: tokensOf(ans.usage), usd: costOf(o.model, ans.usage) ?? 0, ms: Date.now() - t0, via: 'api' }
    },
  }
}
