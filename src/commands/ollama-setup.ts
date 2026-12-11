// Get a model from Ollama for a bot: is Ollama there, pull a model, make a copy of it
// with room for Claude Code. Everything goes through Ollama's own API on this machine;
// nothing here loads a model, and no model that exists is changed. docs/OLLAMA.md.

import { statfs } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { freeMemoryPct } from '../lib/system/free-memory.ts'
import { DEFAULT_OLLAMA_URL } from '../lib/bot/provider.ts'
import { listModels, MIN_CONTEXT, type ModelList, type OllamaModel } from './bot-provider.ts'

/** Offered first. Small enough for most machines; docs/OLLAMA.md has how it did. */
export const DEFAULT_MODEL = { name: 'qwen3.5:2b', bytes: 2.7e9, what: '2.7 GB download' }
export const OLLAMA_DOWNLOAD = 'https://ollama.com/download'
/** Left free on the disk after a pull. */
const DISK_MARGIN = 2e9
/** Verifying a large download says nothing for a while. */
const QUIET_MS = 5 * 60_000

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export interface OllamaDeps {
  fetch?: Fetch
  /** Bytes free where Ollama most likely keeps models; null = unknown. */
  freeDisk?: () => Promise<number | null>
  freeMemory?: () => Promise<number | null>
  models?: () => Promise<ModelList>
  url?: string
  quietMs?: number
}

const urlOf = (d: OllamaDeps) => d.url ?? DEFAULT_OLLAMA_URL
const list = (d: OllamaDeps) => (d.models ?? (() => listModels(urlOf(d))))()
export const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`

/** `a` and `a:latest` are one model. */
export const sameModel = (a: string, b: string) => a.replace(/:latest$/, '') === b.replace(/:latest$/, '')

/** Why this cannot be a model's name; null = it can. */
export function modelNameError(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return 'Choose a model.'
  if (v.length > 200 || !/^[A-Za-z0-9][\w.-]*(\/[\w.-]+){0,3}(:[\w.-]+)?$/.test(v) || v.includes('..')) return 'That is not a model name, such as qwen3.5:2b.'
  return null
}

/** Ollama's name for what runs on its servers. */
const CLOUD_TAG = /:([\w.-]+-)?cloud$/i
const cloudSays = (model: string) => `${model} runs on Ollama's servers, not on this machine, so setup does not use it. Choose another.`

async function freeDisk(): Promise<number | null> {
  for (let at = process.env.OLLAMA_MODELS || join(homedir(), '.ollama', 'models'); ; at = dirname(at)) {
    try {
      const s = await statfs(at)
      return s.bavail * s.bsize
    } catch {
      if (dirname(at) === at) return null
    }
  }
}

export interface OllamaNow {
  running: boolean
  version?: string
  reason?: string
  models: OllamaModel[]
}

export function readOllamaVersion(d: OllamaDeps = {}): Promise<string | undefined> {
  return (d.fetch ?? fetch)(`${urlOf(d)}/api/version`, { redirect: 'error', signal: AbortSignal.timeout(3000) })
    .then(async r => {
      const v = r.ok ? ((await r.json()) as { version?: unknown }).version : undefined
      return typeof v === 'string' && /^[\w.+-]{1,40}$/.test(v) ? v : undefined
    }).catch(() => undefined)
}

export async function ollamaNow(d: OllamaDeps = {}): Promise<OllamaNow> {
  const [version, l] = await Promise.all([readOllamaVersion(d), list(d)])
  return l.ok ? { running: true, ...(version ? { version } : {}), models: l.models } : { running: false, reason: l.reason, models: [] }
}

// --- pull --------------------------------------------------------------------

export interface PullView {
  state: 'idle' | 'running' | 'done' | 'failed' | 'cancelled'
  model?: string
  /** 'downloading', 'verifying' … in our words. */
  step?: string
  done?: number
  total?: number
  detail?: string
}

/** What Ollama says it is doing, in our words only. */
function stepOf(status: string): string {
  if (/^(pulling|downloading)/i.test(status)) return /manifest/i.test(status) ? 'Looking it up' : 'Downloading'
  if (/^verifying/i.test(status)) return 'Checking the download'
  if (/^(writing|removing)/i.test(status)) return 'Finishing'
  return 'Working'
}

function pullFailure(error: string): string {
  if (/file does not exist|not found|pull model manifest/i.test(error)) return 'There is no model with that name at Ollama.'
  if (/no space|disk/i.test(error)) return 'The disk is full.'
  if (/newer version|requires a newer/i.test(error)) return 'This model needs a newer Ollama. Update Ollama and try again.'
  if (/no such host|dial tcp|timeout|connection|network|EOF|TLS/i.test(error)) return 'The download stopped: Ollama could not reach its servers. What has arrived is kept; try again to go on.'
  return 'Ollama could not get the model. What has arrived is kept; its own log says why.'
}

export class OllamaPull {
  private view: PullView = { state: 'idle' }
  private abort: AbortController | null = null
  private run = 0

  constructor(private readonly d: OllamaDeps = {}) {}

  state(): PullView {
    return { ...this.view }
  }

  get busy(): boolean {
    return this.view.state === 'running'
  }

  async start(model: string): Promise<{ refused?: string; status?: number }> {
    const bad = modelNameError(model)
    if (bad) return { refused: bad, status: 400 }
    if (CLOUD_TAG.test(model)) return { refused: cloudSays(model), status: 400 }
    if (this.busy) return { refused: `${this.view.model} is being downloaded right now.`, status: 409 }
    const run = ++this.run
    const abort = (this.abort = new AbortController())
    this.view = { state: 'running', model, step: 'Starting' }
    const l = await list(this.d).catch((): ModelList => ({ ok: false, reason: 'Ollama did not answer.' }))
    if (run !== this.run || !this.busy) return {}
    if (!l.ok) return this.end(run, 'failed', l.reason)
    const there = l.models.find(m => sameModel(m.name, model))
    if (there?.cloud) return this.end(run, 'failed', cloudSays('It'))
    if (there) return this.end(run, 'done', 'It was already there.')
    if (sameModel(model, DEFAULT_MODEL.name)) {
      const short = await this.short(DEFAULT_MODEL.bytes)
      if (run !== this.run || !this.busy) return {}
      if (short) return this.end(run, 'failed', short)
    }
    void this.pull(run, model, abort)
    return {}
  }

  cancel(): void {
    if (!this.busy) return
    this.end(this.run, 'cancelled', 'Stopped. What has arrived is kept; the same download goes on from there.')
  }

  clear(): void {
    if (!this.busy) this.view = { state: 'idle' }
  }

  /** Why the disk is too small for this many more bytes; null = it is not, or it cannot be told. */
  private async short(bytes: number): Promise<string | null> {
    const free = await (this.d.freeDisk ?? freeDisk)().catch(() => null)
    if (free === null || free >= bytes + DISK_MARGIN) return null
    return `Not enough room: it needs ${gb(bytes)} and ${gb(DISK_MARGIN)} to spare, and ${gb(free)} are free.`
  }

  private async pull(run: number, model: string, abort: AbortController): Promise<void> {
    const parts = new Map<string, { total: number; done: number }>()
    let checked = 0
    let quiet: ReturnType<typeof setTimeout> | undefined
    const alive = () => {
      clearTimeout(quiet)
      quiet = setTimeout(() => this.end(run, 'failed', 'Ollama said nothing for a while, so the download was stopped. Try again to go on from where it was.'), this.d.quietMs ?? QUIET_MS)
      quiet.unref?.()
    }
    alive()
    try {
      const res = await (this.d.fetch ?? fetch)(`${urlOf(this.d)}/api/pull`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, stream: true }), redirect: 'error', signal: abort.signal,
      })
      let buf = ''
      let ok = false
      const line = async (text: string): Promise<void> => {
        if (!text.trim() || run !== this.run || !this.busy) return
        const v = JSON.parse(text) as { status?: unknown; error?: unknown; digest?: unknown; total?: unknown; completed?: unknown }
        if (typeof v.error === 'string') return this.end(run, 'failed', pullFailure(v.error)) as unknown as void
        if (v.status === 'success') { ok = true; return }
        if (typeof v.digest === 'string' && typeof v.total === 'number' && v.total > 0 && parts.size < 200) {
          const done = typeof v.completed === 'number' ? Math.min(Math.max(0, v.completed), v.total) : 0
          parts.set(v.digest, { total: v.total, done })
        }
        // Ollama names the parts one after another, so their sum grows as it goes. The
        // default's size is known from the start.
        const listed = [...parts.values()].reduce((a, p) => a + p.total, 0)
        const total = listed && sameModel(model, DEFAULT_MODEL.name) ? Math.max(listed, DEFAULT_MODEL.bytes) : listed
        const done = [...parts.values()].reduce((a, p) => a + p.done, 0)
        this.view = { state: 'running', model, step: stepOf(String(v.status ?? '')), ...(total ? { total, done } : {}) }
        // Again whenever another large part is named.
        if (total > checked + 50e6) {
          checked = total
          const short = await this.short(total - done)
          if (short) this.end(run, 'failed', short)
        }
      }
      if (!res.ok) {
        const e = await res.json().catch(() => null) as { error?: unknown } | null
        this.end(run, 'failed', typeof e?.error === 'string' ? pullFailure(e.error) : `Ollama answered HTTP ${res.status}.`)
        return
      }
      const decoder = new TextDecoder()
      for await (const chunk of res.body ?? []) {
        alive()
        buf += decoder.decode(chunk, { stream: true })
        if (buf.length > 1_000_000) throw new Error('too long')
        const lines = buf.split('\n')
        buf = lines.pop()!
        for (const l of lines) await line(l)
        if (run !== this.run || !this.busy) return
      }
      await line(buf)
      if (run !== this.run || !this.busy) return
      // What is there decides, not what it said.
      const l = await list(this.d).catch((): ModelList => ({ ok: false, reason: '' }))
      if (l.ok && l.models.some(m => sameModel(m.name, model))) this.end(run, 'done', 'Downloaded.')
      else this.end(run, 'failed', ok ? 'Ollama says it is done, but does not list the model.' : 'The download stopped before it was finished. What has arrived is kept; try again to go on.')
    } catch {
      this.end(run, 'failed', 'Ollama stopped answering. What has arrived is kept; try again to go on.')
    } finally {
      clearTimeout(quiet)
    }
  }

  /** The one way out; the request is always ended. */
  private end(run: number, state: PullView['state'], detail: string): Record<string, never> {
    if (run === this.run && this.busy) {
      const { model, total, done } = this.view
      this.view = { state, model, detail, ...(total ? { total, done: state === 'done' ? total : done } : {}) }
      this.abort?.abort()
      this.abort = null
    }
    return {}
  }
}

// --- a copy with room ----------------------------------------------------------

export interface Prepared {
  /** The model a bot should use. */
  model: string
  context: number
  /** A copy that was not there before. */
  made: boolean
  /** What was done, one sentence. */
  did: string
}

let preparing: { model: string; result: Promise<Prepared> } | null = null

/** The model itself when it has room for Claude Code, else a copy of it that does, made if there is none. */
export async function prepareModel(model: string, d: OllamaDeps = {}): Promise<Prepared> {
  const bad = modelNameError(model)
  if (bad) throw new Error(bad)
  if (CLOUD_TAG.test(model)) throw new Error(cloudSays(model))
  // Two pages that watched the same download both ask.
  if (preparing) {
    if (sameModel(preparing.model, model)) return preparing.result
    throw new Error('A model is being set up right now. Wait for it to finish.')
  }
  const mine = (preparing = { model, result: prepare(model, d) })
  try {
    return await mine.result
  } finally {
    if (preparing === mine) preparing = null
  }
}

async function prepare(wanted: string, d: OllamaDeps): Promise<Prepared> {
  const l = await list(d)
  if (!l.ok) throw new Error(l.reason)
  const m = l.models.find(x => sameModel(x.name, wanted))
  if (!m) throw new Error(`Ollama has no model ${wanted}.`)
  if (m.cloud) throw new Error(cloudSays(m.name))
  if (m.tools === false) throw new Error(`${m.name} cannot use tools, so an agent on it could neither work nor reply. Choose another.`)
  if (m.numCtx && m.numCtx >= MIN_CONTEXT) return { model: m.name, context: m.numCtx, made: false, did: `${m.name} has room for ${m.numCtx} tokens.` }
  if (m.maxContext && m.maxContext < MIN_CONTEXT) throw new Error(`${m.name} takes at most ${m.maxContext} tokens; Claude Code needs ${MIN_CONTEXT}. Choose another.`)

  const base = copyName(m.name)
  for (let n = 1; n <= 50; n++) {
    const name = n === 1 ? base : `${base}-${n}`
    const there = l.models.find(x => sameModel(x.name, name))
    if (there) {
      if (there.numCtx === MIN_CONTEXT && there.tools !== false && (await copyOf(name, m.name, d))) return { model: name, context: MIN_CONTEXT, made: false, did: `${name}, the copy of ${m.name} with room for ${MIN_CONTEXT} tokens, was already there.` }
      continue // someone's model: never changed
    }
    if (await exists(name, d)) continue
    await create(name, m.name, d)
    return { model: name, context: MIN_CONTEXT, made: true, did: `Made ${name}: ${m.name} with room for ${MIN_CONTEXT} tokens. It shares the download.` }
  }
  throw new Error(`Every name for a copy of ${m.name} is taken. Make one by hand (docs/OLLAMA.md).`)
}

const untagged = (n: string) => n.replace(/:latest$/, '')

/** A name of our own for a copy: no tag, no registry. */
export function copyName(model: string): string {
  return `${untagged(model).split('/').pop()!.replace(/[^\w.-]+/g, '-')}-32k`
}

async function show(name: string, d: OllamaDeps): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await (d.fetch ?? fetch)(`${urlOf(d)}/api/show`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: name }), redirect: 'error', signal: AbortSignal.timeout(10_000),
  })
  return { status: r.status, body: ((await r.json().catch(() => ({}))) ?? {}) as Record<string, unknown> }
}

/** `name` was made from `model`: it says so, or they have the same weights. */
async function copyOf(name: string, model: string, d: OllamaDeps): Promise<boolean> {
  const [copy, base] = [await show(name, d), await show(model, d)]
  const parent = (copy.body.details as { parent_model?: unknown } | undefined)?.parent_model
  if (typeof parent === 'string' && parent && untagged(parent) === untagged(model)) return true
  const weights = (v: unknown) => (typeof v === 'string' ? /^FROM (\S*sha256\S+)$/m.exec(v)?.[1] : undefined)
  return weights(copy.body.modelfile) !== undefined && weights(copy.body.modelfile) === weights(base.body.modelfile)
}

/** Asked again right before making one: Ollama overwrites without a word. Anything but a plain "no" counts as taken. */
const exists = async (name: string, d: OllamaDeps) => (await show(name, d)).status !== 404

async function create(name: string, from: string, d: OllamaDeps): Promise<void> {
  const r = await (d.fetch ?? fetch)(`${urlOf(d)}/api/create`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: name, from, parameters: { num_ctx: MIN_CONTEXT }, stream: false }), redirect: 'error', signal: AbortSignal.timeout(60_000),
  })
  const body = (await r.json().catch(() => null)) as { status?: unknown; error?: unknown } | null
  if (!r.ok || body?.error !== undefined) throw new Error(`Ollama could not make a copy of ${from} with a larger context (HTTP ${r.status}).`)
  const l = await list(d)
  const made = l.ok ? l.models.find(x => sameModel(x.name, name)) : undefined
  if (!made || made.numCtx !== MIN_CONTEXT) throw new Error(`Ollama made ${name}, but does not show a context of ${MIN_CONTEXT} on it.`)
}

// --- will it fit ----------------------------------------------------------------

/** What to know before a model runs here. Nothing is loaded to find out. */
export async function memoryNotes(otherBots: number, d: OllamaDeps = {}): Promise<string[]> {
  const out: string[] = []
  const pct = await (d.freeMemory ?? freeMemoryPct)().catch(() => null)
  if (pct !== null && pct < 40) out.push(`Only ${pct}% of this machine's memory is free. A model has to fit into that, or the whole machine slows to a crawl.`)
  if (otherBots > 0) out.push(`${otherBots} other agent${otherBots === 1 ? ' runs' : 's run'} on this machine and need${otherBots === 1 ? 's' : ''} memory too.`)
  return out
}
