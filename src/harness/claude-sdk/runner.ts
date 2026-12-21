// The Claude Agent SDK runner's loop, with everything it touches passed in: the query, the clock,
// the timers, the inbox watch. harness/claude-sdk/runner-run.ts gives it the real ones; a test gives it a
// fake stream and a hand-cranked clock.
//
// One query stays open for the runner's whole life, fed by an async iterable of user messages.
// At most one turn is in flight: the queue (sdk-queue.ts) is drained into one user message only
// when the last turn's result has come back. Messages from the query are read as they come:
// system/init says it is up, assistant messages go to the transcript, and a result ends the turn.
//
// When the stream ends or throws without a stop asked for, run() returns 1 and the watchdog
// relaunches (with its backoff). On a stop, intake stops, the prompt ends, the query is closed,
// and a turn still in flight stays in submitted/, which the next start reports as interrupted.

import { AGENT_INBOX, envelope, type Pending } from '../shared/agent-inbox.ts'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { writeFileAtomicSync } from '../../lib/core/atomic-write.ts'
import { SdkQueue } from './queue.ts'
import { appendTranscript, toolSummary, type TranscriptEntry } from './transcript.ts'
import { classifySdkError, HEARTBEAT_MS, SDK_CHANNELS, SDK_QUEUE, SDK_STATUS, SDK_TRANSCRIPT, type ChannelReady, type SdkRunState, type SdkStatus } from './program.ts'
import { redactSecrets } from '../../lib/core/redact-secrets.ts'

/** The user message the SDK takes on its prompt iterable (SDKUserMessage, structurally). */
export interface SdkUserMessage {
  type: 'user'
  message: { role: 'user'; content: string }
  parent_tool_use_id: null
}

/** What the runner needs of a query: messages to read, and a way to end it. */
export interface QueryLike extends AsyncIterable<unknown> {
  close(): void
  /** The SDK's startup answer: resolves without a turn (streaming input does not send system/init until the first one). */
  initializationResult?(): Promise<unknown>
  mcpServerStatus?(): Promise<unknown>
}

export interface RunnerTimers {
  /** Call `fn` every `ms`; returns a canceller. */
  every(ms: number, fn: () => void): () => void
}

export interface SdkRunnerDeps {
  stateDir: string
  botDir: string
  generation: number
  /** Start the query on this prompt iterable. */
  query: (prompt: AsyncIterable<SdkUserMessage>) => QueryLike
  now?: () => number
  timers?: RunnerTimers
  /** Watch the inbox; call `changed` on any change. Returns a canceller. Default none (the sweep finds it). */
  watch?: (dir: string, changed: () => void) => () => void
  /** A line for the harness log (redacted before it is called). */
  log?: (line: string) => void
  /** Strings that must never be written anywhere (the key). */
  secrets?: string[]
  pid?: number
  sweepMs?: number
  heartbeatMs?: number
  /** Turn ids; default time + counter. */
  turnId?: () => string
}

/** An async iterable fed by push(), ended by end(). */
export class PromptFeed implements AsyncIterable<SdkUserMessage> {
  private items: SdkUserMessage[] = []
  private waiting: ((r: IteratorResult<SdkUserMessage>) => void) | null = null
  private ended = false

  push(m: SdkUserMessage): void {
    if (this.ended) return
    if (this.waiting) {
      const w = this.waiting
      this.waiting = null
      w({ value: m, done: false })
    } else this.items.push(m)
  }

  end(): void {
    this.ended = true
    if (this.waiting) {
      const w = this.waiting
      this.waiting = null
      w({ value: undefined, done: true })
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<SdkUserMessage> {
    return {
      next: () => {
        const m = this.items.shift()
        if (m) return Promise.resolve({ value: m, done: false })
        if (this.ended) return Promise.resolve({ value: undefined, done: true })
        return new Promise(r => (this.waiting = r))
      },
      return: () => {
        this.end()
        return Promise.resolve({ value: undefined, done: true })
      },
    }
  }
}

/** The text of one turn: the waiting messages as channel envelopes, in order of arrival. */
export function turnText(items: Pending[]): string {
  return items.map(envelope).join('\n\n')
}

const realTimers: RunnerTimers = {
  every(ms, fn) {
    const t = setInterval(fn, ms)
    return () => clearInterval(t)
  },
}

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec => (v && typeof v === 'object' ? (v as Rec) : {})
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

export class SdkRunner {
  readonly queue: SdkQueue
  private readonly now: () => number
  private readonly secrets: string[]
  private readonly transcriptFile: string
  private readonly statusFile: string
  private feed = new PromptFeed()
  private q: QueryLike | null = null
  private inFlight: { turn: string; items: Pending[] } | null = null
  private stopping = false
  private cancels: (() => void)[] = []
  private turnCounter = 0
  status: SdkStatus

  constructor(private readonly d: SdkRunnerDeps) {
    this.now = d.now ?? Date.now
    this.secrets = d.secrets ?? []
    this.queue = new SdkQueue(join(d.stateDir, SDK_QUEUE), join(d.stateDir, AGENT_INBOX))
    this.transcriptFile = join(d.stateDir, SDK_TRANSCRIPT)
    this.statusFile = join(d.stateDir, SDK_STATUS)
    mkdirSync(d.stateDir, { recursive: true })
    const at = this.now()
    this.status = {
      generation: d.generation,
      pid: d.pid ?? process.pid,
      startedAt: at,
      heartbeat: at,
      state: 'starting',
      stateAt: at,
      initialized: false,
      providerOk: false,
      channels: Object.fromEntries(SDK_CHANNELS.map(c => [c, 'pending' as ChannelReady])),
      queued: 0,
      interrupted: 0,
    }
  }

  private log(line: string): void {
    this.d.log?.(redactSecrets(line, this.secrets))
  }

  private note(e: Omit<TranscriptEntry, 'at'>): void {
    try {
      appendTranscript(this.transcriptFile, { at: this.now(), ...e }, this.secrets)
    } catch (err) {
      this.log(`sdk: could not write the transcript: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /** Write the status snapshot whole. */
  writeStatus(): void {
    const c = this.queue.counts()
    this.status.queued = c.queued
    this.status.interrupted = c.interrupted
    this.status.heartbeat = this.now()
    if (this.status.error) this.status.error = redactSecrets(this.status.error, this.secrets)
    try {
      writeFileAtomicSync(this.statusFile, `${JSON.stringify(this.status)}\n`)
    } catch {
      // the next heartbeat tries again
    }
  }

  private setState(s: SdkRunState): void {
    if (this.status.state !== s) {
      this.status.state = s
      this.status.stateAt = this.now()
    }
    this.writeStatus()
  }

  private fail(kind: NonNullable<SdkStatus['errorKind']>, says: string): void {
    this.status.error = redactSecrets(says, this.secrets)
    this.status.errorKind = kind
    this.note({ kind: 'error', text: says })
    this.log(`sdk: ${says}`)
  }

  /** Take what the inbox holds, and start the next turn if none is in flight. */
  pump(): void {
    if (this.stopping) return
    const took = this.queue.intake()
    if (took) this.log(`sdk: queued ${took} message(s)`)
    if (this.inFlight) {
      if (took) this.writeStatus()
      return
    }
    if (!this.queue.counts().queued) {
      if (took) this.writeStatus()
      return
    }
    const turn = this.d.turnId?.() ?? `${this.now()}-${++this.turnCounter}`
    const items = this.queue.submit(turn)
    if (!items.length) {
      if (took) this.writeStatus()
      return
    }
    this.inFlight = { turn, items }
    this.status.turnId = turn
    for (const p of items) this.note({ kind: 'user', turn, source: p.source, text: p.content })
    this.feed.push({ type: 'user', message: { role: 'user', content: turnText(items) }, parent_tool_use_id: null })
    this.setState('busy')
  }

  /** One message from the query. */
  handle(raw: unknown): void {
    const m = rec(raw)
    const type = m.type
    if (type === 'system' && m.subtype === 'init') {
      this.status.initialized = true
      this.status.sessionId = str(m.session_id) ?? this.status.sessionId
      this.status.model = str(m.model) ?? this.status.model
      this.setChannels(m.mcp_servers)
      if (!this.inFlight) this.setState('idle')
      else this.writeStatus()
      this.log(`sdk: initialized (session ${this.status.sessionId ?? '?'}, model ${this.status.model ?? '?'})`)
      return
    }
    if (type === 'assistant') {
      const msg = rec(m.message)
      const turn = this.inFlight?.turn
      for (const b of Array.isArray(msg.content) ? msg.content : []) {
        const block = rec(b)
        if (block.type === 'text' && str(block.text)) this.note({ kind: 'assistant', turn, text: block.text as string })
        if (block.type === 'tool_use' && str(block.name)) this.note({ kind: 'tool', turn, tool: block.name as string, text: toolSummary(block.name as string, rec(block.input), this.d.botDir) })
      }
      const err = str(m.error)
      if (err) {
        const text = msg.content && Array.isArray(msg.content) ? msg.content.map(b => str(rec(b).text) ?? '').join(' ') : ''
        const c = err === 'authentication_failed' ? classifySdkError('authentication') : classifySdkError(`${err} ${text}`)
        this.fail(c.kind, c.says)
        this.writeStatus()
      }
      return
    }
    if (type === 'result') {
      this.status.sessionId = str(m.session_id) ?? this.status.sessionId
      const ok = m.subtype === 'success' && m.is_error !== true
      const cost = typeof m.total_cost_usd === 'number' ? m.total_cost_usd : undefined
      const turn = this.inFlight?.turn
      if (ok) {
        this.status.providerOk = true
        if (this.status.errorKind === 'key' || this.status.errorKind === 'workspace' || this.status.errorKind === 'provider') {
          delete this.status.error
          delete this.status.errorKind
        }
      } else {
        const why = str(m.result) ?? (Array.isArray(m.errors) ? m.errors.map(String).join('; ') : '') ?? ''
        const c = classifySdkError(`${String(m.subtype ?? 'error')} ${why}`)
        this.fail(c.kind, c.says)
      }
      this.note({ kind: 'result', turn, ok, text: ok ? 'turn finished' : 'turn failed', ...(cost !== undefined ? { costUsd: cost } : {}) })
      if (this.inFlight) {
        // A failed turn (key, workspace, provider, limits) answered nobody: keep its messages for a retry.
        if (ok) this.queue.complete(this.inFlight.turn)
        else this.queue.hold(this.inFlight.turn)
      }
      this.inFlight = null
      delete this.status.turnId
      this.setState('idle')
      this.pump()
      return
    }
  }

  private setChannels(list: unknown): void {
    for (const s of Array.isArray(list) ? list : []) {
      const name = str(rec(s).name)
      const st = str(rec(s).status)
      if (name && name in this.status.channels) this.status.channels[name] = st === 'connected' ? 'connected' : st === 'pending' ? 'pending' : 'failed'
    }
  }

  private async refreshChannels(): Promise<void> {
    if (this.stopping || !this.q?.mcpServerStatus) return
    try {
      this.setChannels(await this.q.mcpServerStatus())
      this.writeStatus()
    } catch {
      // the next heartbeat asks again
    }
  }

  /** Ready from the SDK's startup answer, without waiting for a turn to bring system/init. */
  async probe(): Promise<void> {
    if (!this.q?.initializationResult) return
    try {
      await this.q.initializationResult()
    } catch (e) {
      if (!this.stopping) this.log(`sdk: initialization: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    if (this.stopping) return
    this.status.initialized = true
    await this.refreshChannels()
    if (!this.inFlight && this.status.state === 'starting') this.setState('idle')
    else this.writeStatus()
    this.log('sdk: initialized')
  }

  /** Run until the stream ends (1) or a stop is asked for (0). */
  async run(): Promise<number> {
    const interrupted = this.queue.recover()
    if (interrupted.length) {
      const says = `${interrupted.length} turn(s) were cut off by the last stop and are held, not resent: their tools may already have acted. Retry with: seeyourai agent config <agent> sdk-retry`
      this.note({ kind: 'note', text: says })
      this.log(`sdk: ${says}`)
    }
    this.writeStatus()
    try {
      this.q = this.d.query(this.feed)
    } catch (e) {
      this.fail('stream', `the SDK did not start: ${e instanceof Error ? e.message : String(e)}`)
      this.setState('failed')
      return 1
    }
    const timers = this.d.timers ?? realTimers
    this.cancels.push(timers.every(this.d.heartbeatMs ?? HEARTBEAT_MS, () => {
      this.writeStatus()
      // A channel still connecting: ask again (the SDK has no event for it before a turn).
      if (this.status.initialized && Object.values(this.status.channels).includes('pending')) void this.refreshChannels()
    }))
    void this.probe()
    this.cancels.push(timers.every(this.d.sweepMs ?? 2_000, () => this.pump()))
    if (this.d.watch) this.cancels.push(this.d.watch(this.queue.inbox, () => this.pump()))
    this.pump()
    try {
      for await (const m of this.q) {
        this.handle(m)
        if (this.stopping) break
      }
    } catch (e) {
      if (!this.stopping) {
        this.fail('stream', `the SDK stream failed: ${e instanceof Error ? e.message : String(e)}`)
        this.end('failed')
        return 1
      }
    }
    if (this.stopping) {
      this.end('stopped')
      return 0
    }
    this.fail('stream', 'the SDK stream ended')
    this.end('failed')
    return 1
  }

  private end(state: SdkRunState): void {
    for (const c of this.cancels.splice(0)) c()
    this.feed.end()
    try {
      this.q?.close()
    } catch {
      // already closed
    }
    this.setState(state)
  }

  /** Stop: no more intake, the prompt ends, the query closes. A turn in flight stays submitted. */
  stop(): void {
    if (this.stopping) return
    this.stopping = true
    for (const c of this.cancels.splice(0)) c()
    this.feed.end()
    try {
      this.q?.close()
    } catch {
      // already closed
    }
  }
}
