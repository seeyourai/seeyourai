// Worker auto-update (docs/WORKERS.md): once this computer runs a newer release than an enrolled
// worker, it asks that worker to update to the same release, over the worker's own outbound
// commands loop (worker-commands.ts). An enrolled worker is this computer's to manage, as a CI
// runner is its server's; nothing here reaches any other computer. On by default, install-wide:
// WORKER_AUTO_UPDATE=off in the install config turns it off.
//
// The daemon calls tick() when it starts and on a timer, so it runs after this computer's own update too (the update
// restarts the daemon, and the new one starts ticking). The workers are updated ONE at a time, so the others keep
// taking jobs: one has the turn, takes no new job (worker-updating.ts), is asked once it is idle, and the turn moves on
// when its new release has passed its self-check, or when it cannot (gone, refused, failed). A worker that takes no jobs
// anyway (too old, or paused by a failed check: worker-fit.ts) needs no turn. A worker that refuses or fails is told on
// its card and in `seeyourai worker list`, and asked again later, a few times at most per release.

import { chmod, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { setLiveEnvLine } from '../lib/core/env-file.ts'
import { globalConfigPath } from '../lib/core/global-config.ts'
import { semverOrder } from '../lib/core/semver-order.ts'
import { workerBehind, workerUnfit } from './worker-fit.ts'
import { BRIEFLY_AWAY_MS } from './worker-list.ts'
import { loadWorkers } from './worker-tokens.ts'
import { commandsDir, isCommandFinal, OFFICIAL_RELEASE_SOURCE, RELEASE_VERSION_RE, WORKER_BUSY, type WorkerCachedState, type WorkerCommandService } from './worker-commands.ts'

/** The install config key; any of off/0/false/no turns auto-update off. */
export const WORKER_AUTO_UPDATE_KEY = 'WORKER_AUTO_UPDATE'

export function workerAutoUpdateOn(config: Readonly<Record<string, string | undefined>>): boolean {
  const v = (config[WORKER_AUTO_UPDATE_KEY] ?? '').trim().toLowerCase()
  return !['off', '0', 'false', 'no'].includes(v)
}

/** Turn auto-update on (the default: the line is removed) or off, in the install config. */
export async function setWorkerAutoUpdate(home: string, on: boolean): Promise<void> {
  const p = globalConfigPath(home)
  const text = await readFile(p, 'utf8').catch(() => '')
  await mkdir(dirname(p), { recursive: true })
  await writeFileAtomic(p, setLiveEnvLine(text, WORKER_AUTO_UPDATE_KEY, on ? null : 'off'), { mode: 0o600 })
  await chmod(p, 0o600).catch(() => {})
}

export type AutoUpdateStatus = 'queued' | 'waiting' | 'done' | 'failed' | 'held'

/** Where one worker's auto-update stands, as the owner reads it. */
export interface AutoUpdateRecord {
  enrollment: string
  /** The release this computer asked for (its own). */
  target: string
  /** The worker's version when it was asked. */
  from?: string
  status: AutoUpdateStatus
  /** The release the worker reported after its update, when that differs from target (an older worker takes the newest official one). */
  reached?: string
  /** Why it waits, failed or is held (a worker command error, or words). */
  reason?: string
  /** What the worker said went wrong, cleaned (worker-update-failure.ts); absent from an older worker. */
  detail?: string
  commandId?: string
  /** When this record last changed (ms). */
  at: number
  /** Failed tries for this target. */
  attempts: number
  /** Not asked again before this (ms). */
  nextAt?: number
  /** Only clones (long-lived copies) keep it from updating: since when (ms), and when they were told they will end (ms). */
  clonesSince?: number
  clonesToldAt?: number
  /** It has the turn: it takes no new job until it is updated. At most one record has this. */
  turn?: true
  /** It has the turn and no job or clone of ours runs there: since when (ms). It should update now; TURN_IDLE_MS is the most it may take. */
  idleSince?: number
  /** Since when (ms) it has been behind without having been updated. */
  behindSince?: number
  /** When (ms) it last had the turn and could not finish it: it goes after those that have not. */
  passedAt?: number
  /** While it waits for its turn: the worker that has it. */
  after?: string
}

export type AutoUpdateState = Record<string, AutoUpdateRecord>

export const autoUpdatePath = (home: string): string => join(commandsDir(home), 'auto-update.json')

/** Wait this long after a worker said it was busy with a job. */
export const BUSY_RETRY_MS = 2 * 60_000
/** Wait this long after any other failure, and stop after MAX_ATTEMPTS for one release. */
export const FAIL_RETRY_MS = 60 * 60_000
export const MAX_ATTEMPTS = 3
/** A pending update waits until every clone has been quiet this long (no message to or from it), then tells them they will end (WORKER_CLONE_GRACE_MIN in the install config changes it). */
export const CLONE_GRACE_MS = 30 * 60_000
/** From telling a clone to ending it. */
export const CLONE_NOTICE_MS = 5 * 60_000
export const WORKER_CLONE_GRACE_KEY = 'WORKER_CLONE_GRACE_MIN'
/** The grace in ms from the install config (minutes; default 30; 0 = no grace). */
export function cloneGraceMs(config: Readonly<Record<string, string | undefined>>): number {
  const n = Number((config[WORKER_CLONE_GRACE_KEY] ?? '').trim())
  return (config[WORKER_CLONE_GRACE_KEY] ?? '').trim() !== '' && Number.isFinite(n) && n >= 0 ? n * 60_000 : CLONE_GRACE_MS
}
/** A clone that stays active this long (from when the update became pending) no longer holds it back: it is told, then ended, as before. */
export const CLONE_MAX_WAIT_MS = 24 * 3_600_000
export const WORKER_CLONE_MAX_WAIT_KEY = 'WORKER_CLONE_MAX_WAIT_HOURS'
/** The ceiling in ms from the install config (hours; default 24). */
export function cloneMaxWaitMs(config: Readonly<Record<string, string | undefined>>): number {
  const raw = (config[WORKER_CLONE_MAX_WAIT_KEY] ?? '').trim()
  const n = Number(raw)
  return raw !== '' && Number.isFinite(n) && n >= 0 ? n * 3_600_000 : CLONE_MAX_WAIT_MS
}
/** The thread lines this updater writes itself: they are never a clone's activity. */
export const CLONE_NOTICE_PREFIX = 'This computer is updating to v'
export const CLONE_WITHDRAWN_TEXT = 'Never mind, the update waits for you.'
export const isUpdateNotice = (text: string): boolean => text.startsWith(CLONE_NOTICE_PREFIX) || text === CLONE_WITHDRAWN_TEXT
export const WAITING_CLONES = 'clones are running'
export const WAITING_TURN = 'another worker has the turn'
/** A worker behind this long takes the next turn, before an idle or a less busy one. */
export const TURN_OVERDUE_MS = 24 * 3_600_000
/** The most a worker with nothing left to finish may keep the turn: one that never takes the update, or keeps saying it is busy, would hold up all the others. */
export const TURN_IDLE_MS = 30 * 60_000

export async function readAutoUpdateState(home: string): Promise<AutoUpdateState> {
  const text = await readFile(autoUpdatePath(home), 'utf8').catch(() => null)
  if (!text) return {}
  try {
    const parsed = JSON.parse(text) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as AutoUpdateState : {}
  } catch { return {} }
}

/** One line for the owner: where a worker's auto-update stands. */
export function autoUpdateWords(r: AutoUpdateRecord | undefined, words: (error: string, detail?: string) => string = e => e): string | null {
  if (!r) return null
  switch (r.status) {
    case 'queued': return `updating to v${r.target}…`
    case 'waiting': return `will update to v${r.target}: ${r.reason === WAITING_TURN ? `its turn comes after ${r.after}` : r.reason === WAITING_CLONES ? (r.clonesToldAt ? 'its clones were told they will end for the update' : 'waiting for its clones to go quiet; they end for the update if they have not by then') : r.reason === WORKER_BUSY ? 'waiting for its job to finish' : r.reason === 'worker_not_connected' ? 'waiting for it to connect' : r.reason === 'worker_paused' ? 'it is paused' : 'waiting'}`
    case 'done': return `updated to v${r.reached ?? r.target}${r.from ? ` (from v${r.from})` : ''}`
    case 'held': return `not updated to v${r.target}: ${r.reason ?? 'held'}`
    case 'failed': return `update to v${r.target} failed: ${words(r.reason ?? 'command_failed', r.detail)}${r.attempts >= MAX_ATTEMPTS ? ' (gave up for this release; update it by hand)' : ''}`
  }
}

export interface WorkerAutoUpdaterOpts {
  home: string
  authDirPath: string
  service: WorkerCommandService
  /** The release this computer runs. */
  version: () => string
  /** Where this computer's release came from: 'official', or a mirror's URL. */
  source: () => string
  /** The install-wide setting, read each tick (no restart to change it). */
  enabled: () => boolean
  /** Is a job of this computer's running on that worker now? Then it is not asked yet. */
  busy?: (worker: string) => Promise<boolean>
  /** How long (ms) the jobs on that worker may still run: the turn goes to the least. Not given = not known. */
  left?: (worker: string) => Promise<number>
  /** The clones (live copies, by their `i-` id) running on that worker now. `busy` must not count them. */
  clones?: (worker: string) => Promise<string[]>
  /** Say it in a clone's thread and on its card. */
  tellClone?: (id: string, text: string) => Promise<void>
  /** End a clone, with this reason. */
  endClone?: (id: string, reason: string) => Promise<void>
  /** When a clone last had a message to or from it (`at`), and when its owner last wrote to it (`ownerAt`), in ms. The updater's own notices do not count. Unknown = counted from when the update became pending. */
  activity?: (id: string) => Promise<{ at?: number; ownerAt?: number }>
  /** The ceiling: a clone active this long since the update became pending no longer holds it (default 24 hours), read each tick. */
  maxWaitMs?: () => number
  /** How long only clones may hold an update back before they are told (default 30 minutes), read each tick. */
  graceMs?: () => number
  /** From telling to ending (default 5 minutes). */
  noticeMs?: number
  now?: () => number
  log?: (line: string) => void
}

export interface WorkerAutoUpdater {
  tick: () => Promise<void>
}

export function createWorkerAutoUpdater(o: WorkerAutoUpdaterOpts): WorkerAutoUpdater {
  const now = o.now ?? Date.now
  const log = o.log ?? ((l: string) => process.stderr.write(`daemon: worker auto-update: ${l}\n`))
  let running: Promise<void> | null = null

  const save = async (state: AutoUpdateState) => {
    await mkdir(commandsDir(o.home), { recursive: true, mode: 0o700 })
    await writeFileAtomic(autoUpdatePath(o.home), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
  }

  const once = async () => {
    const before = await readAutoUpdateState(o.home)
    const state: AutoUpdateState = {}
    const ts = now()
    const enrolled = (await loadWorkers(o.authDirPath)).workers
    // Only enrolled workers, by their current enrollment: a revoked or re-enrolled one starts over.
    for (const w of enrolled) {
      const r = before[w.name]
      if (r && r.enrollment === w.tokenHash) state[w.name] = r
    }

    // What the commands asked last time came to.
    for (const [name, r] of Object.entries(state)) {
      if (r.status !== 'queued' || !r.commandId) continue
      const cmd = await o.service.get(r.commandId)
      if (cmd && !isCommandFinal(cmd.status)) continue
      if (!cmd) {
        // Lost with a restart of this daemon: ask again.
        state[name] = { ...r, status: 'waiting', reason: 'lost', at: ts, nextAt: ts }
        continue
      }
      if (cmd.status === 'done') {
        const res = (cmd.result ?? {}) as { newVersion?: unknown }
        const reached = typeof res.newVersion === 'string' ? res.newVersion : undefined
        // A worker from before auto-update ignores the pinned version and takes the newest official
        // release. Below the target, that is a failed try (a few per release), not done.
        if (reached !== undefined && semverOrder(reached, r.target) < 0) {
          const attempts = r.attempts + 1
          state[name] = { ...r, turn: undefined, passedAt: ts, status: 'failed', reached, reason: `it updated to v${reached} only; update seeyourai on it by hand once`, at: ts, attempts, nextAt: attempts < MAX_ATTEMPTS ? ts + FAIL_RETRY_MS : undefined }
          log(`${name}: asked for v${r.target}, reached v${reached}`)
          continue
        }
        state[name] = { ...r, status: 'done', at: ts, reason: undefined, nextAt: undefined, ...(reached !== undefined && reached !== r.target ? { reached } : {}) }
        log(`${name}: updated to v${reached ?? r.target}`)
        continue
      }
      const error = cmd.error ?? 'command_failed'
      if (error === WORKER_BUSY || error === 'worker_not_connected' || error === 'worker_paused') {
        // Paused: it cannot finish now, so another goes first. Busy or briefly gone: it keeps its turn.
        state[name] = { ...r, ...(error === 'worker_paused' ? { turn: undefined, passedAt: ts } : {}), status: 'waiting', reason: error, at: ts, nextAt: ts + (error === 'worker_not_connected' ? 0 : BUSY_RETRY_MS) }
        continue
      }
      const attempts = r.attempts + 1
      state[name] = { ...r, turn: undefined, passedAt: ts, status: 'failed', reason: error, detail: cmd.reason, at: ts, attempts, ...(attempts < MAX_ATTEMPTS ? { nextAt: ts + FAIL_RETRY_MS } : { nextAt: undefined }) }
      log(`${name}: update to v${r.target} failed: ${error}${cmd.reason ? `: ${cmd.reason}` : ''}`)
    }

    const own = o.version()
    const seen = new Map<string, WorkerCachedState>()
    for (const w of enrolled) seen.set(w.name, await o.service.cachedInfo(w.name, w.tokenHash))
    const gone = (c: WorkerCachedState) => !c.connected && (c.lastSeen === null || ts - c.lastSeen >= BRIEFLY_AWAY_MS)

    // Whose turn is over.
    for (const [name, r] of Object.entries(state)) {
      if (!r.turn) continue
      const cached = seen.get(name)!
      const info = cached.info
      const passOn = () => { state[name] = { ...state[name]!, turn: undefined, idleSince: undefined, passedAt: ts } }
      if (gone(cached)) {
        passOn()
        // Not taken yet: withdrawn, or it would update later beside the one whose turn it is by then.
        if (r.status === 'queued' && r.commandId && await o.service.cancel(r.commandId)) state[name] = { ...state[name]!, status: 'waiting', reason: 'worker_not_connected', commandId: undefined, at: ts }
      }
      else if (info && semverOrder(info.version, r.target) >= 0) {
        const done: AutoUpdateRecord = r.status === 'done' ? r : { ...r, status: 'done', reason: undefined, detail: undefined, nextAt: undefined, at: ts }
        // The new release proves itself before the next one starts (a check still running, or not yet reported, is waited for).
        const checked = !info.selfCheck || (info.selfCheck.version === info.version && info.selfCheck.status !== 'running')
        state[name] = checked || ts - done.at >= BRIEFLY_AWAY_MS ? { ...done, turn: undefined, idleSince: undefined, behindSince: undefined, passedAt: undefined } : done
      }
      // This computer went back to an older release: nothing to update to.
      else if (info && !workerBehind(info, own)) state[name] = { ...r, turn: undefined, idleSince: undefined }
      else if (r.status === 'done' && ts - r.at >= BRIEFLY_AWAY_MS) passOn() // it never said it runs the new release
      else if (workerUnfit(info, own) !== null) passOn() // it takes no jobs anyway: no turn needed
      else if (r.status !== 'done') {
        const working = await o.busy?.(name) || !!(await o.clones?.(name))?.length
        const idleSince = working ? undefined : r.target === own ? r.idleSince ?? ts : ts
        if (idleSince === undefined || ts - idleSince < TURN_IDLE_MS) { state[name] = { ...r, idleSince }; continue }
        // It cannot be withdrawn any more: the update runs right now. Let it end; the command has a time limit of its own.
        if (r.status === 'queued' && r.commandId && !await o.service.cancel(r.commandId)) { state[name] = { ...r, idleSince }; continue }
        const attempts = r.attempts + 1
        passOn()
        state[name] = { ...state[name]!, status: 'failed', reason: 'it had no job left, but did not finish the update in 30 minutes', detail: undefined, commandId: undefined, at: ts, attempts, nextAt: attempts < MAX_ATTEMPTS ? ts + FAIL_RETRY_MS : undefined }
        log(`${name}: did not finish the update to v${r.target} in 30 minutes, the turn passes on`)
      }
    }

    if (!o.enabled()) {
      // Switched off: nobody has a turn, and what the workers have not taken yet is withdrawn.
      for (const [name, r] of Object.entries(state)) if (r.turn) state[name] = { ...r, turn: undefined }
      for (const [name, r] of Object.entries(state)) {
        if (r.status !== 'queued' || !r.commandId) continue
        if (await o.service.cancel(r.commandId)) {
          state[name] = { ...r, status: 'held', reason: 'auto-update is off', commandId: undefined, nextAt: undefined, at: ts }
          log(`${name}: auto-update is off, update to v${r.target} withdrawn`)
        }
      }
    } else {
      const release = /^\d+\.\d+\.\d+/.test(own)
      // The turn: kept while it can be finished, else given to an overdue worker, else an idle one, else the one soonest done.
      let holder = enrolled.find(w => state[w.name]?.turn)?.name
      for (const [name, r] of Object.entries(state)) if (r.turn && name !== holder) state[name] = { ...r, turn: undefined }
      if (!holder && RELEASE_VERSION_RE.test(own) && o.source() === OFFICIAL_RELEASE_SOURCE) {
        const ready: { name: string; key: number[] }[] = []
        for (const w of enrolled) {
          const cached = seen.get(w.name)!
          const r = state[w.name]
          if (!cached.info || gone(cached) || !workerBehind(cached.info, own) || workerUnfit(cached.info, own) !== null) continue
          if (r?.target === own && (r.status === 'done' || (r.status === 'failed' && (r.nextAt === undefined || ts < r.nextAt)) || (r.reason === 'worker_paused' && ts < (r.nextAt ?? 0)))) continue
          const since = r?.behindSince ?? ts
          // Clones never finish by themselves, so a worker with one is the furthest from done.
          const left = (await o.clones?.(w.name))?.length ? Number.MAX_SAFE_INTEGER : await o.busy?.(w.name) ? Math.max(1, await o.left?.(w.name) ?? 1) : 0
          ready.push({ name: w.name, key: [ts - since >= TURN_OVERDUE_MS ? 0 : 1, r?.passedAt ?? 0, left, since] })
        }
        ready.sort((a, b) => { const i = a.key.findIndex((v, n) => v !== b.key[n]); return i < 0 ? a.name.localeCompare(b.name) : a.key[i]! - b.key[i]! })
        holder = ready[0]?.name
        if (holder) {
          const w = enrolled.find(x => x.name === holder)!
          state[holder] = { ...(state[holder] ?? { enrollment: w.tokenHash, target: own, status: 'waiting', at: ts, attempts: 0, behindSince: ts }), turn: true, idleSince: ready[0]!.key[2] === 0 ? ts : undefined }
          log(`${holder}: its turn to update to v${own}`)
        }
      }
      // A development run has no version to compare with: nothing is asked.
      for (const w of release ? enrolled : []) {
        const r = state[w.name]
        if (r?.status === 'queued') continue
        const cached = seen.get(w.name)!
        const theirs = cached.info?.version
        // Not known yet: it reports its version when it connects.
        if (!theirs) continue
        if (semverOrder(theirs, own) >= 0) {
          if (r && r.status !== 'done' && semverOrder(theirs, r.target) >= 0) state[w.name] = { ...r, status: 'done', reason: undefined, detail: undefined, nextAt: undefined, behindSince: undefined, passedAt: undefined, at: ts }
          else if (r?.behindSince !== undefined && !r.turn) state[w.name] = { ...r, behindSince: undefined, passedAt: undefined }
          continue
        }
        const same = r?.target === own
        const turn = w.name === holder ? { turn: true as const, ...(r?.idleSince !== undefined ? { idleSince: r.idleSince } : {}) } : {}
        // What every record of a worker behind carries, whatever it says.
        const base = { enrollment: w.tokenHash, target: own, from: theirs, behindSince: r?.behindSince ?? ts, ...(r?.passedAt !== undefined ? { passedAt: r.passedAt } : {}), ...turn }
        // It needs no turn when it takes no jobs anyway.
        const mayBeAsked = w.name === holder || workerUnfit(cached.info, own) !== null
        // A test build here is no release the worker can fetch: say so, ask nothing.
        if (!RELEASE_VERSION_RE.test(own)) {
          if (!same || r?.status !== 'held' || r.reason !== 'this computer runs a test build, not a release') state[w.name] = { ...base, status: 'held', reason: 'this computer runs a test build, not a release', at: ts, attempts: 0 }
          continue
        }
        // A mirror is no source the worker takes (it updates from the official releases only): say so, ask nothing.
        if (o.source() !== OFFICIAL_RELEASE_SOURCE) {
          if (!same || r?.status !== 'held' || r.reason !== 'this computer got its release from a mirror (SEEYOURAI_RELEASE_URL), not the official releases') state[w.name] = { ...base, status: 'held', reason: 'this computer got its release from a mirror (SEEYOURAI_RELEASE_URL), not the official releases', at: ts, attempts: 0 }
          continue
        }
        // Done (its new version shows once it reports in again after the restart), or given up for this release.
        if (same && r && (r.status === 'done' || (r.nextAt === undefined && r.status === 'failed'))) continue
        if (same && r?.nextAt !== undefined && ts < r.nextAt && (mayBeAsked || r.status === 'failed' || r.reason === 'worker_paused')) continue
        if (!cached.connected) {
          if (!same || r?.status !== 'waiting' || r.reason !== 'worker_not_connected') state[w.name] = { ...base, status: 'waiting', reason: 'worker_not_connected', at: ts, attempts: same ? r!.attempts : 0 }
          continue
        }
        if (!mayBeAsked) {
          if (holder) state[w.name] = { ...base, status: 'waiting', reason: WAITING_TURN, after: holder, at: same && r?.reason === WAITING_TURN ? r.at : ts, attempts: same ? r!.attempts : 0 }
          continue
        }
        const keep = { clonesSince: undefined, clonesToldAt: undefined }
        if (await o.busy?.(w.name)) {
          state[w.name] = { ...base, status: 'waiting', reason: WORKER_BUSY, at: ts, attempts: same ? r!.attempts : 0, ...keep }
          continue
        }
        // Only clones are left: they never finish, so once every one has been quiet for a grace they are told, then ended, and the update goes ahead.
        // A message to a clone after the notice withdraws it. Clones still active after MAX_WAIT since the update became pending are told and ended regardless.
        const clones = o.clones ? await o.clones(w.name) : []
        if (clones.length > 0) {
          const since = same && r?.clonesSince !== undefined ? r.clonesSince : ts
          let toldAt = same ? r?.clonesToldAt : undefined
          const grace = o.graceMs?.() ?? CLONE_GRACE_MS
          const forced = ts - since >= (o.maxWaitMs?.() ?? CLONE_MAX_WAIT_MS)
          const acts = await Promise.all(clones.map(async id => ({ id, a: await o.activity?.(id).catch(() => ({} as { at?: number; ownerAt?: number })) ?? {} })))
          const lastAt = Math.max(...acts.map(x => x.a.at ?? since))
          const wait = (extra: Partial<AutoUpdateRecord>) => { state[w.name] = { ...base, status: 'waiting', reason: WAITING_CLONES, at: same && r ? r.at : ts, attempts: same ? r!.attempts : 0, clonesSince: since, ...extra } }
          if (toldAt !== undefined && !forced && acts.some(x => (x.a.ownerAt ?? 0) > toldAt!)) {
            for (const id of clones) await o.tellClone?.(id, CLONE_WITHDRAWN_TEXT).catch(e => log(`${w.name}: could not tell clone ${id}: ${e instanceof Error ? e.message : String(e)}`))
            log(`${w.name}: a clone was written to after the notice; the notice is withdrawn`)
            toldAt = undefined
            wait({ at: ts }); continue
          }
          if (toldAt === undefined) {
            if (!forced && ts - lastAt < grace) { wait({}); continue }
            const mins = Math.round((o.noticeMs ?? CLONE_NOTICE_MS) / 60_000)
            const text = `${CLONE_NOTICE_PREFIX}${own}; this clone will end in ${mins} minutes. Start a new one afterwards.`
            for (const id of clones) await o.tellClone?.(id, text).catch(e => log(`${w.name}: could not tell clone ${id}: ${e instanceof Error ? e.message : String(e)}`))
            toldAt = ts
            log(`${w.name}: ${clones.length} clone(s) told they end in ${mins} minutes for the update to v${own}`)
            wait({ clonesToldAt: toldAt, at: ts }); continue
          }
          if (ts - toldAt < (o.noticeMs ?? CLONE_NOTICE_MS)) { wait({ clonesToldAt: toldAt }); continue }
          for (const id of clones) await o.endClone?.(id, `update (this computer is updating to v${own}; start a new clone)`).catch(e => log(`${w.name}: could not end clone ${id}: ${e instanceof Error ? e.message : String(e)}`))
          log(`${w.name}: ${clones.length} clone(s) ended for the update to v${own}`)
        }
        const enq = await o.service.enqueue({ worker: w.name, kind: 'update', version: own, source: o.source() })
        if (!enq.ok) { log(`${w.name}: could not ask for an update: ${enq.error}`); continue }
        state[w.name] = { ...base, status: 'queued', commandId: enq.command.id, at: ts, attempts: same ? r!.attempts : 0 }
        log(`${w.name}: asked to update v${theirs} → v${own}`)
      }
    }

    if (JSON.stringify(state) !== JSON.stringify(before)) await save(state)
  }

  return {
    // One at a time: a slow tick is never overlapped by the next.
    tick: () => {
      running ??= once().finally(() => { running = null })
      return running
    },
  }
}
