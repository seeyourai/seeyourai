// The primary's end of each worker's Steward (docs/STEWARD.md#from-your-primary): what the owner says waits here for the worker's
// next poll (steward-loop.ts), and what the worker last sent of the chat is kept here to show, also while it is offline.
//
//   const hub = createWorkerStewards({ home, authDirPath, connected })
//   await hub.list()                         the Stewards the owner may talk to, and how each is
//   await hub.look('demo-linux')             one of them, with its messages; null when there is none to show
//   await hub.ask('demo-linux', { kind: 'send', text })    say it there; the answer is the worker's
//
// Who may call these is the route's to check (steward-routes.ts): the owner's own signed-in session. Only a worker the owner marked
// trusted is here at all, for the enrollment it was marked with, asked again at every step.
//
// AT MOST ONCE. An ask is given to a worker one time. When the worker took it and was not heard from again, the owner is told that
// it is not known, never offered a silent second try. Nothing is kept for a worker that is offline.
//
//   <home>/worker-stewards/<worker>.json   the last look, bound to the enrollment that sent it (0600); gone when the worker is

import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { StewardAnswer, StewardAsk, StewardLook } from '../host/view.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { ASK_ID_RE, LOOK_SIG_RE, parseAnswer, parseLook, type StewardLine } from './steward-wire.ts'
import { computerTrustedFor } from './trusted-computers.ts'
import { loadWorkers, WORKER_NAME_RE } from './worker-tokens.ts'

/** No poll for this long, and none open: offline. */
export const ONLINE_MS = 60_000
/** How long the owner's message waits to be taken, and then for the worker's answer (the first one may make the Steward). */
export const TAKE_MS = 15_000
export const ANSWER_MS = 55_000
/** A page of older messages is read on a request that is held for less. */
export const PAGE_MS = 8_000
const MAX_WAITING = 8
const SEEN_EVERY_MS = 5 * 60_000
/** After this dashboard starts, a worker that has not asked yet is not called old: it may be about to. */
export const SETTLE_MS = 90_000

/** ready: it can be talked to. off: the switch on that computer. offline: not heard from. update: connected, but too old to ask. */
export type WorkerStewardState = 'ready' | 'off' | 'offline' | 'update'
export interface WorkerStewardView {
  worker: string
  state: WorkerStewardState
  /** When it was last heard from (ms); null: never. */
  seenAt: number | null
  steward: StewardLook['state']
  messages: StewardLine[]
  more: boolean
}

interface Kept { enrollment: string; seenAt: number; sig: string; look: NonNullable<ReturnType<typeof parseLook>> }
interface Waiting { id: string; worker: string; enrollment: string; what: StewardAsk; taken: boolean; done: (a: StewardAnswer) => void }

const dirOf = (home: string): string => join(home, 'worker-stewards')
const fileOf = (home: string, worker: string): string => join(dirOf(home), `${worker}.json`)

/** A worker was removed: what is kept of its Steward goes too. */
export async function forgetWorkerSteward(home: string, worker: string): Promise<void> {
  if (WORKER_NAME_RE.test(worker)) await rm(fileOf(home, worker), { force: true })
}

export interface WorkerStewards {
  next: (worker: string, enrollment: string, waitMs: number, gone?: AbortSignal) => Promise<{ trusted: boolean; have: string; ask?: { id: string } & StewardAsk }>
  keep: (worker: string, enrollment: string, raw: unknown) => Promise<{ ok: true } | { ok: false; error: string; status: number }>
  answered: (worker: string, enrollment: string, id: string, raw: unknown) => boolean
  list: () => Promise<WorkerStewardView[]>
  look: (worker: string) => Promise<WorkerStewardView | null>
  ask: (worker: string, what: StewardAsk) => Promise<StewardAnswer>
  close: () => void
}

export interface WorkerStewardsOpts {
  home: string
  authDirPath: string
  /** Is this worker connected at all (any call of its own in the last minute)? */
  connected: (worker: string, enrollment: string) => Promise<boolean>
  now?: () => number
  /** Call `fn` after `ms`; returns how to cancel (tests fire it by hand). */
  after?: (ms: number, fn: () => void) => () => void
}

export function createWorkerStewards(o: WorkerStewardsOpts): WorkerStewards {
  const now = o.now ?? Date.now
  const after = o.after ?? ((ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) })
  const startedAt = now()
  const memory = new Map<string, Kept | null>()
  /** By enrollment: when it last asked, and its newest open poll (an older one is a dead connection and is given nothing). */
  const seen = new Map<string, number>()
  const polls = new Map<string, symbol>()
  const waiting = new Map<string, Waiting>()
  let wakers = new Set<() => void>()
  const wake = () => { const w = wakers; wakers = new Set(); for (const f of w) f() }
  let closed = false

  const trusted = (worker: string, enrollment: string): Promise<boolean> => computerTrustedFor(o.home, worker, enrollment)
  const enrolledAs = async (worker: string): Promise<string | null> =>
    WORKER_NAME_RE.test(worker) ? (await loadWorkers(o.authDirPath)).workers.find(w => w.name === worker)?.tokenHash ?? null : null

  const load = async (worker: string, enrollment: string): Promise<Kept | null> => {
    let k = memory.get(worker)
    if (k === undefined) {
      k = null
      try {
        const j = JSON.parse(await readFile(fileOf(o.home, worker), 'utf8')) as Partial<Kept>
        const look = parseLook(j.look, now())
        if (look && typeof j.enrollment === 'string' && typeof j.seenAt === 'number' && typeof j.sig === 'string') k = { enrollment: j.enrollment, seenAt: j.seenAt, sig: j.sig, look }
      } catch { /* none yet, or not readable: the worker sends it again */ }
      memory.set(worker, k)
    }
    // Another enrollment under this name is another computer.
    return k?.enrollment === enrollment ? k : null
  }
  const save = async (worker: string, k: Kept): Promise<void> => {
    await mkdir(dirOf(o.home), { recursive: true, mode: 0o700 })
    await writeFileAtomic(fileOf(o.home, worker), `${JSON.stringify(k)}\n`, { mode: 0o600 })
    memory.set(worker, k)
  }

  const viewOf = async (worker: string, enrollment: string): Promise<WorkerStewardView | null> => {
    if (!await trusted(worker, enrollment)) return null
    const k = await load(worker, enrollment)
    const at = Math.max(seen.get(enrollment) ?? 0, k?.seenAt ?? 0) || null
    const base = { worker, seenAt: at, steward: k?.look.state ?? { allowed: true, made: false, running: false }, messages: k?.look.messages ?? [], more: k?.look.more ?? false }
    if (at === null) return now() - startedAt >= SETTLE_MS && await o.connected(worker, enrollment) ? { ...base, state: 'update' } : null
    if (!polls.has(enrollment) && now() - (seen.get(enrollment) ?? 0) >= ONLINE_MS) return { ...base, state: 'offline' }
    return { ...base, state: k && !k.look.state.allowed ? 'off' : 'ready' }
  }

  const ask = async (worker: string, what: StewardAsk): Promise<StewardAnswer> => {
    const enrollment = await enrolledAs(worker)
    const v = enrollment ? await viewOf(worker, enrollment) : null
    if (!enrollment || !v) return { ok: false, error: `there is no Steward to talk to on '${worker}'`, status: 404 }
    if (v.state === 'offline') return { ok: false, error: `${worker} is offline. Nothing was sent.`, status: 503 }
    if (v.state === 'update') return { ok: false, error: `Update ${worker} to talk to its Steward.`, status: 409 }
    if (v.state === 'off') return { ok: false, error: `Talking to this Steward from here is turned off on ${worker} (its Settings, Steward).`, status: 403 }
    if (closed || [...waiting.values()].filter(w => w.enrollment === enrollment).length >= MAX_WAITING) return { ok: false, error: `${worker} is still busy with your earlier messages. Nothing was sent.`, status: 429 }
    return new Promise<StewardAnswer>(resolve => {
      const id = `a-${randomBytes(8).toString('hex')}`
      const stops: (() => void)[] = []
      const done = (a: StewardAnswer) => { if (!waiting.delete(id)) return; for (const s of stops) s(); resolve(a) }
      const w: Waiting = { id, worker, enrollment, what, taken: false, done }
      waiting.set(id, w)
      const page = what.kind === 'page'
      stops.push(after(page ? PAGE_MS : TAKE_MS, () => { if (page || !w.taken) done({ ok: false, error: page ? `${worker} did not answer.` : `${worker} did not take it. Nothing was sent.`, status: 504 }) }))
      if (!page) stops.push(after(ANSWER_MS, () => done({ ok: false, error: `${worker} took it but has not answered, so it is not known whether it arrived. Look at the chat before you send it again.`, status: 504 })))
      wake()
    })
  }

  return {
    next: async (worker, enrollment, waitMs, gone) => {
      const me = Symbol(worker)
      seen.set(enrollment, now()); polls.set(enrollment, me)
      const until = performance.now() + waitMs
      try {
        for (;;) {
          const ok = await trusted(worker, enrollment)
          const k = await load(worker, enrollment)
          if (ok && k && now() - k.seenAt > SEEN_EVERY_MS) await save(worker, { ...k, seenAt: now() }).catch(() => {})
          const free = !closed && !gone?.aborted && polls.get(enrollment) === me
          // From here to `taken` nothing waits, so no two polls are given the same one.
          const w = ok && free ? [...waiting.values()].find(x => x.enrollment === enrollment && !x.taken) : undefined
          if (w) w.taken = true
          const left = until - performance.now()
          if (w || !free || left <= 0) return { trusted: ok, have: k?.sig ?? '', ...(w ? { ask: { id: w.id, ...w.what } } : {}) }
          await new Promise<void>(resolve => {
            const go = () => { clearTimeout(t); wakers.delete(go); gone?.removeEventListener('abort', go); resolve() }
            const t = setTimeout(go, left)
            wakers.add(go)
            gone?.addEventListener('abort', go, { once: true })
          })
        }
      } finally {
        if (polls.get(enrollment) === me) { polls.delete(enrollment); if (!gone?.aborted) seen.set(enrollment, now()) }
      }
    },
    keep: async (worker, enrollment, raw) => {
      if (!await trusted(worker, enrollment)) return { ok: false, error: 'this computer is not marked trusted here', status: 403 }
      const look = parseLook(raw, now())
      const sig = (raw as { sig?: unknown } | null)?.sig
      if (!look || typeof sig !== 'string' || !LOOK_SIG_RE.test(sig)) return { ok: false, error: 'expected the state and messages of a Steward', status: 400 }
      seen.set(enrollment, now())
      await save(worker, { enrollment, seenAt: now(), sig, look })
      return { ok: true }
    },
    answered: (worker, enrollment, id, raw) => {
      const w = ASK_ID_RE.test(id) ? waiting.get(id) : undefined
      if (!w || !w.taken || w.enrollment !== enrollment || w.worker !== worker) return false
      w.done(parseAnswer(raw, now()) ?? { ok: false, error: `${worker} gave an answer this computer does not understand.`, status: 502 })
      return true
    },
    list: async () => {
      const out: WorkerStewardView[] = []
      for (const w of (await loadWorkers(o.authDirPath)).workers) {
        const v = await viewOf(w.name, w.tokenHash)
        if (v) out.push(v)
      }
      return out.sort((a, b) => a.worker.localeCompare(b.worker))
    },
    look: async worker => {
      const enrollment = await enrolledAs(worker)
      return enrollment ? viewOf(worker, enrollment) : null
    },
    ask,
    close: () => {
      closed = true
      for (const w of [...waiting.values()]) w.done({ ok: false, error: 'This dashboard is stopping. Look at the chat before you send it again.', status: 503 })
      wake()
    },
  }
}
