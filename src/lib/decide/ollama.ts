// The `ollama` way to decide (decide.ts): POST <url>/api/chat on an Ollama server the owner names,
// with the answer's JSON schema as `format`, no streaming, no thinking, temperature 0. Never chosen by
// itself: the address and the model are settings with no default.
//
// The list and the message go to that server in the clear over http, so an address that is neither this
// computer nor a tailnet address is warned about. Ollama cuts a prompt longer than its context window
// without saying so, so the size is checked first and a list that would not fit is not sent.
// The first call of a model loads it (a minute or more): that call gets its own longer limit and is
// marked in the log. The note picker runs after delivery, so it never holds a message up.

import { isIP } from 'node:net'
import { endpointProblem, isOllamaModel } from '../harness/ollama-models.ts'
import { isTailnet } from '../access/peer-access.ts'
import { answerSchema, count, picksFrom, type DecideResult, type DecideWay } from './decide.ts'
import type { Fetch } from './api.ts'

export const OLLAMA_LIMIT_MS = 12_000
/** The first call of a model, which loads it. */
export const OLLAMA_FIRST_LIMIT_MS = 180_000
export const OLLAMA_DEFAULT_CONTEXT = 32_768
export const OLLAMA_DEFAULT_KEEP_ALIVE = '30m'
/** Room kept for the answer, in tokens. */
const ANSWER_ROOM = 256

/** A cautious count: 3 characters a token (English runs nearer 4), so a list that fits here fits there. */
export const tokensAbout = (text: string): number => Math.ceil(text.length / 3)

/** Is this address this computer or a tailnet one (WireGuard between the owner's computers)? */
export function privateAddress(url: string): boolean {
  let host = ''
  try { host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '') } catch { return false }
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true
  if (isIP(host) === 4 && host.startsWith('127.')) return true
  if (isIP(host)) return isTailnet(host)
  return host.endsWith('.ts.net')
}

export function ollamaBody(o: { model: string; system: string; user: string; label: string; max: number; context: number; keepAlive: string }): Record<string, unknown> {
  return {
    model: o.model,
    stream: false,
    think: false,
    format: answerSchema(o.label, o.max),
    options: { temperature: 0, num_ctx: o.context },
    keep_alive: o.keepAlive,
    messages: [{ role: 'system', content: o.system }, { role: 'user', content: o.user }],
  }
}

/** Models this process has had an answer from, by address: their next call is not a first load. */
const warm = new Set<string>()

export interface OllamaWayOptions {
  url: string
  model: string
  context: number
  keepAlive: string
  fetch: Fetch
  /** Said once by the caller: the address is not private. */
  warn: (s: string) => void
}

export function ollamaWay(o: OllamaWayOptions): DecideWay {
  const url = o.url.replace(/\/+$/, '')
  const slot = `${url}\n${o.model}`
  return {
    via: 'ollama',
    billed: false,
    oneAtATime: true,
    async ready() {
      if (!url) return 'NOTE_PICKER_OLLAMA_URL is not set'
      const bad = endpointProblem(url, 'NOTE_PICKER_OLLAMA_URL')
      if (bad) return bad
      if (!o.model) return 'NOTE_PICKER_OLLAMA_MODEL is not set'
      if (!isOllamaModel(o.model)) return 'NOTE_PICKER_OLLAMA_MODEL is not a model name'
      if (!privateAddress(url)) o.warn('NOTE_PICKER_OLLAMA_URL is neither this computer nor a tailnet address: the note list and the message go there in the clear')
      return null
    },
    async run(c): Promise<DecideResult> {
      const t0 = Date.now()
      const firstLoad = !warm.has(slot)
      const fail = (kind: 'timeout' | 'refused' | 'unreadable' | 'failed', why: string): DecideResult => ({ ok: false, kind, why, usd: 0, ms: Date.now() - t0, via: 'ollama', ...(firstLoad ? { firstLoad } : {}) })
      const need = tokensAbout(c.system) + tokensAbout(c.user) + ANSWER_ROOM
      if (need > o.context) return fail('refused', `was not sent: it needs about ${need} tokens, more than NOTE_PICKER_OLLAMA_CONTEXT=${o.context} (Ollama would cut it without saying so)`)
      const body = JSON.stringify(ollamaBody({ model: o.model, system: c.system, user: c.user, label: c.label, max: c.max, context: o.context, keepAlive: o.keepAlive }))
      const limit = c.limitMs ?? (firstLoad ? OLLAMA_FIRST_LIMIT_MS : OLLAMA_LIMIT_MS)
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), limit)
      let raw: unknown
      try {
        const res = await Promise.race([
          o.fetch(`${url}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: ctl.signal, redirect: 'manual' }),
          new Promise<never>((_, no) => ctl.signal.addEventListener('abort', () => no(new Error('timed out')))),
        ])
        if (!res.ok) { warm.delete(slot); return fail('refused', `was refused (HTTP ${res.status})`) }
        raw = await res.json()
      } catch (e) {
        warm.delete(slot) // unloaded, or never loaded: the next call may load it again
        const timedOut = e instanceof Error && e.message === 'timed out'
        return fail(timedOut ? 'timeout' : 'failed', timedOut ? `failed (timed out after ${Math.round(limit / 100) / 10}s${firstLoad ? ', loading the model' : ''})` : `failed (Ollama is not answering at the address)`)
      } finally { clearTimeout(timer) }
      const r = (raw && typeof raw === 'object' ? raw : {}) as { message?: { content?: unknown }; prompt_eval_count?: unknown; eval_count?: unknown }
      let parsed: unknown
      try { parsed = JSON.parse(String(r.message?.content ?? '')) } catch { return fail('unreadable', 'got an answer it could not read') }
      const picks = picksFrom(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>)[c.label] : undefined, c.offered, c.max)
      if (!picks) return fail('unreadable', 'got an answer it could not read')
      warm.add(slot)
      return {
        ok: true, picks, usd: 0, ms: Date.now() - t0, via: 'ollama',
        tokens: { input: count(r.prompt_eval_count), output: count(r.eval_count), cacheWrite: 0, cacheRead: 0 },
        ...(firstLoad ? { firstLoad } : {}),
      }
    },
  }
}
