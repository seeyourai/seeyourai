// The models an Ollama has installed, for the Runs on page, `seeyourai provider` and the AI setup (agent-settings saves an agent's choice).

import { readFileSync } from 'node:fs'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { providerUrl } from '../harness/index.ts'

/** Smallest context worth running Claude Code in (docs/OLLAMA.md). */
export const MIN_CONTEXT = 32768

export interface OllamaModel {
  name: string
  size?: number
  /** The num_ctx it was made with; null = none set (Ollama's default applies); absent = unknown. */
  numCtx?: number | null
  /** The most its architecture takes. */
  maxContext?: number
  /** false = it cannot call tools, so it can neither work nor reply. */
  tools?: boolean
  /** Runs on Ollama's servers, not on this machine. */
  cloud?: boolean
}
export type ModelList = { ok: true; url: string; models: OllamaModel[] } | { ok: false; url?: string; reason: string }

const MAX_MODELS = 100
const MAX_DETAILS = 40

/** JSON from one fixed path below `base`: no redirects, a deadline, a size cap. Never returns or quotes a raw body. */
async function ollamaJson(base: string, path: string, signal: AbortSignal, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(base + path, {
    signal,
    redirect: 'manual',
    ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new Error(`it answered HTTP ${res.status}`)
  }
  const chunks: Uint8Array[] = []
  let n = 0
  for await (const c of res.body ?? []) {
    n += c.length
    if (n > 2_000_000) throw new Error('its answer is too long')
    chunks.push(c)
  }
  let v: unknown
  try {
    v = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('its answer is not JSON')
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('its answer is not what Ollama sends')
  return v as Record<string, unknown>
}

const caps = (v: unknown): boolean | undefined => (Array.isArray(v) ? v.includes('tools') : undefined)

/** What the Ollama at a checked URL (providerUrl) has installed. */
export async function listModels(url: string, timeoutMs = 3000): Promise<ModelList> {
  let tags: Record<string, unknown>
  try {
    tags = await ollamaJson(url, '/api/tags', AbortSignal.timeout(timeoutMs))
    if (!Array.isArray(tags.models)) throw new Error('its answer is not what Ollama sends')
  } catch (e) {
    const err = e as Error
    const why = /^it(s)? answer/.test(err.message) ? `: ${err.message}` : err.name === 'TimeoutError' ? ` (no answer in ${timeoutMs / 1000}s)` : ''
    return { ok: false, url, reason: `Ollama is not running at ${url}${why}` }
  }
  const models: OllamaModel[] = []
  for (const m of (tags.models as Record<string, unknown>[]).slice(0, MAX_MODELS)) {
    const name = m?.name
    if (typeof name !== 'string' || name.length > 200 || /[\s\x00-\x1f\x7f]/.test(name) || name.startsWith('-')) continue
    const tools = caps(m.capabilities)
    models.push({
      name,
      ...(typeof m.size === 'number' ? { size: m.size } : {}),
      ...(tools === undefined ? {} : { tools }),
      ...(m.remote_host || m.remote_model ? { cloud: true } : {}),
    })
  }
  // Details are extra: whatever has not arrived in time is left unknown.
  const deadline = AbortSignal.timeout(timeoutMs)
  const queue = models.slice(0, MAX_DETAILS)
  const worker = async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      try {
        const d = await ollamaJson(url, '/api/show', deadline, { model: m.name })
        const ctx = typeof d.parameters === 'string' ? /^num_ctx\s+"?(\d{1,9})"?\s*$/m.exec(d.parameters) : null
        m.numCtx = ctx ? Number(ctx[1]) : null
        const info = (d.model_info && typeof d.model_info === 'object' ? d.model_info : {}) as Record<string, unknown>
        const max = Object.entries(info).find(([k, v]) => k.endsWith('.context_length') && typeof v === 'number')
        if (max) m.maxContext = max[1] as number
        m.tools ??= caps(d.capabilities)
      } catch {
        /* unknown */
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  return { ok: true, url, models }
}

const inFlight = new Map<string, Promise<ModelList>>()

/** The models of the Ollama this bot's .env names (or the default one). The caller cannot choose the address. */
export async function listProviderModels(envPath: string, timeoutMs = 3000): Promise<ModelList> {
  const endpoint = providerUrl(parseEnvFile(readFileSync(envPath, 'utf8')))
  if (endpoint.error) return { ok: false, reason: endpoint.error }
  let p = inFlight.get(endpoint.url)
  if (!p) {
    p = listModels(endpoint.url, timeoutMs).finally(() => inFlight.delete(endpoint.url))
    inFlight.set(endpoint.url, p)
  }
  return p
}
