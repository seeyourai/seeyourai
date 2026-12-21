// The models installed in the Ollama a provider bot uses, for the model chooser in its Settings
// (model-choices.ts, same shape and cache as grok's). Read from `<BOT_PROVIDER_URL>/api/tags`, the
// address the bot's own .env names (providerUrl), with a short deadline; no model is run.
// Choosing one writes BOT_PROVIDER_MODEL, which a provider bot reads when it is launched.

import { createModelListCache, type ModelChoice } from './model-choices.ts'

const TIMEOUT_MS = 3000
const MAX_BYTES = 2_000_000
export const OLLAMA_CLOUD_TAG = /:([\w.-]+-)?cloud$/i

/** `/api/tags` → one choice per installed model, its size in the label when Ollama gives one. */
export function parseOllamaTags(text: string, localOnly = false): ModelChoice[] {
  const tags = JSON.parse(text) as { models?: unknown }
  if (!Array.isArray(tags?.models)) throw new Error('its answer is not what Ollama sends')
  const out: ModelChoice[] = []
  for (const m of tags.models.slice(0, 100) as Record<string, unknown>[]) {
    const name = m?.name
    if (!isOllamaModel(name)) continue
    if (localOnly && (m.remote_host || m.remote_model || OLLAMA_CLOUD_TAG.test(name))) continue
    out.push({ id: name, label: typeof m.size === 'number' && m.size > 0 ? `${name} (${(m.size / 1e9).toFixed(1)} GB)` : name })
  }
  return out
}

/** `x` and `x:latest` are the same Ollama model. */
export const sameOllamaModel = (a: string, b: string): boolean => a.replace(/:latest$/, '') === b.replace(/:latest$/, '')

/** The rule launch applies to BOT_PROVIDER_MODEL (harness/claude-code/local-model.ts): one word, not a flag. */
export function isOllamaModel(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 200 && !/[\s\x00-\x1f\x7f]/.test(name) && !name.startsWith('-')
}

/** GET <url>/api/tags: no redirects, a deadline, a size cap. */
export async function runOllamaTags(url: string, timeoutMs = TIMEOUT_MS): Promise<string> {
  const where = `Ollama is not running at ${url}`
  let res: Response
  try {
    res = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' })
  } catch (e) {
    throw new Error(`${where}${(e as Error).name === 'TimeoutError' ? ` (no answer in ${timeoutMs / 1000}s)` : ''}`)
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new Error(`${where}: it answered HTTP ${res.status}`)
  }
  const text = await res.text()
  if (text.length > MAX_BYTES) throw new Error(`${where}: its answer is too long`)
  return text
}

/** Why an Ollama address in the setting `name` is refused, or undefined. The address is never repeated: it could carry credentials. */
export function endpointProblem(url: string, name: string): string | undefined {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return `${name} is not a URL`
  }
  if (u.username || u.password || u.search || u.hash) return `${name} must not carry credentials, a query or a fragment`
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return `${name} must be http(s), not ${u.protocol}`
  if (/(^|\.)(anthropic\.com|claude\.ai)\.?$/i.test(u.hostname)) return `${name} points at Anthropic; an ordinary agent (no BOT_PROVIDER) does that`
  return undefined
}

type Cache = ReturnType<typeof createModelListCache>

/** One list per Ollama address, kept for the process; each is read again at most once a minute. */
export function createOllamaModelCaches(run: (url: string) => Promise<string> = u => runOllamaTags(u), now: () => number = Date.now) {
  const caches = new Map<string, Cache>()
  return (url: string, localOnly = false): Cache => {
    const key = localOnly ? `local:${url}` : url
    let c = caches.get(key)
    if (!c) {
      c = createModelListCache(() => run(url), text => parseOllamaTags(text, localOnly), 'Ollama has no models installed', now)
      caches.set(key, c)
    }
    return c
  }
}

export const ollamaModels = createOllamaModelCaches()
