// Secrets the sync found, for the owner: one it holds back, and one an edit to a tracked file takes into git. Each stays
// here until a message about it went out, also when the file is gone by then. A record that cannot be read is itself told
// of, because an edit's secret is seen only once (lib/core/told-marker.ts has the rule).

import { join } from 'node:path'
import type { Logger } from '../lib/core/log.ts'
import { withMachineLock } from '../lib/core/machine-lock.ts'
import { justTried, markerObject, mayRepeat, past, readMarker, writeMarker } from '../lib/core/told-marker.ts'
import { isHeldDeletion, type Held } from './brain-guard.ts'
import type { SecretEdit } from './commit-gate.ts'
import { forOwner, namesOf } from './held-told.ts'

const FILE = 'SECRETS_FOR_OWNER'

/** `shared`: outside the agent's folder, so another agent may have told of it. */
type Waiting = Held & { shared?: true }

interface Secrets {
  /** The held ones the owner heard of, and when. */
  told: Record<string, number>
  held: Waiting[]
  edits: SecretEdit[]
  tried?: number
  /** The record was there and could not be read. */
  lost?: true
}

/** One secret in one file. A file told of for one kind is told of again for another. */
export const secretKey = (h: Held): string => `${h.path}\n${h.secret ?? ''}`

const sameEdit = (a: SecretEdit, b: SecretEdit): boolean => a.path === b.path && a.kind === b.kind

async function read(stateDir: string, now: number): Promise<Secrets> {
  const text = await readMarker(join(stateDir, FILE))
  const none: Secrets = { told: {}, held: [], edits: [] }
  if (text === null) return none
  const v = markerObject(text)
  const list = <T>(x: unknown, key: string): T[] | null =>
    Array.isArray(x) && x.every(e => e && typeof e === 'object' && typeof e.path === 'string' && typeof e[key] === 'string') ? x as T[] : null
  const held = list<Waiting>(v?.held, 'reason'), edits = list<SecretEdit>(v?.edits, 'kind')
  if (!v || !held || !edits) return { ...none, lost: true }
  const told = v.told && typeof v.told === 'object' ? Object.entries(v.told).filter(([, at]) => past(at, now) !== undefined) : []
  const tried = past(v.tried, now)
  return { told: Object.fromEntries(told) as Record<string, number>, held, edits, ...(tried === undefined ? {} : { tried }), ...(v.lost ? { lost: true as const } : {}) }
}

const save = (stateDir: string, s: Secrets): Promise<boolean> => writeMarker(join(stateDir, FILE), JSON.stringify(s))

/** One at a time from read to save: a tick and a restart's sync can be at it together. Without a lock to be had it goes on all the same. */
async function alone<T>(stateDir: string, fn: () => Promise<T>): Promise<T> {
  let began = false
  try {
    return await withMachineLock(join(stateDir, `${FILE}.lock`), () => { began = true; return fn() })
  } catch (e) {
    if (began) throw e
    return fn()
  }
}

/** Is there one the owner has not heard of? */
export async function secretWaits(stateDir: string, now: number): Promise<boolean> {
  const s = await read(stateDir, now)
  return s.held.length > 0 || s.edits.length > 0 || !!s.lost
}

/** Before a commit that takes secrets in. Returns those not noted before; null when it could not be written down. */
export async function noteEdits(stateDir: string, edits: readonly SecretEdit[], now: number): Promise<SecretEdit[] | null> {
  return alone(stateDir, async () => {
    const s = await read(stateDir, now)
    const added = edits.filter((e, i) => ![...s.edits, ...edits.slice(0, i)].some(x => sameEdit(x, e)))
    if (!added.length) return []
    return (await save(stateDir, { ...s, edits: [...s.edits, ...added] })) ? added : null
  })
}

/** That commit was not made: the next one finds them again. */
export async function dropEdits(stateDir: string, edits: readonly SecretEdit[], now: number): Promise<void> {
  if (!edits.length) return
  await alone(stateDir, async () => {
    const s = await read(stateDir, now)
    await save(stateDir, { ...s, edits: s.edits.filter(e => !edits.some(x => sameEdit(x, e))) })
  })
}

export interface SecretNews {
  stateDir: string
  now: number
  log: Logger
  /** The owner, with these words after the agent's name. */
  tellOwner: (icon: string, message: string) => Promise<boolean>
  /** Held files outside the agent's folder that some agent told of, by secretKey. */
  sharedTold: ReadonlySet<string>
  /** What this sync holds back. Absent: only what waits already. */
  held?: { all: readonly Held[]; isShared: (h: Held) => boolean }
}

/** What waits now, with what this sync holds back, written down as being told when it is time to (`go`). */
async function take(o: SecretNews): Promise<{ s: Secrets; mine: Held[]; go: boolean }> {
  const s = await read(o.stateDir, o.now)
  const before = JSON.stringify(s)
  if (o.held) {
    const { all, isShared } = o.held
    const there = new Set(all.filter(h => h.secret).map(secretKey))
    s.told = Object.fromEntries(Object.entries(s.told).filter(([k]) => there.has(k)))
    const news = all.filter(h => h.secret && s.told[secretKey(h)] === undefined && !(isShared(h) && o.sharedTold.has(secretKey(h))))
    for (const h of forOwner([...news, ...all.filter(isHeldDeletion)])) {
      if (!s.held.some(x => secretKey(x) === secretKey(h))) s.held.push({ ...h, ...(isShared(h) ? { shared: true as const } : {}) })
    }
  }
  s.held = s.held.filter(h => !(h.shared && o.sharedTold.has(secretKey(h))))
  const mine = [...s.held]
  const waits = s.held.length > 0 || s.edits.length > 0 || !!s.lost
  const go = waits && !justTried(s.tried, o.now)
  if (!waits) delete s.tried
  if (go) s.tried = o.now
  const kept = JSON.stringify(s) === before || (await save(o.stateDir, s))
  return { s, mine, go: go && (kept || mayRepeat(o.now)) }
}

/** Tells what waits. `mine`: the held files that are the owner's to hear of now. `told`: the shared ones that were. */
export async function tellSecrets(o: SecretNews): Promise<{ mine: Held[]; told: Held[] }> {
  const { s, mine, go } = await alone(o.stateDir, () => take(o))
  if (!go) return { mine, told: [] }

  const lostTold = !!s.lost && (await o.tellOwner('🚨', 'its list of secrets to tell you about could not be read, so one may have gone into the brain\'s git repository unnoticed.\nLook for "adds a secret" in that agent\'s log.'))
  const kept = s.held.some(isHeldDeletion) ? '\nSome deleted files were kept on the remote because a similar new file is held back (likely a move).' : ''
  const heldTold = s.held.length > 0 && (await o.tellOwner('⚠️', `not committing ${s.held.length} file${s.held.length === 1 ? '' : 's'} to the brain (${namesOf(s.held)}).\nMove them to the agent's data folder, or list them in .brain-allow.${kept}`))
  const shown = s.edits.slice(0, 3).map(e => `${e.path} (${e.kind})`).join(', ')
  const more = s.edits.length > 3 ? ` and ${s.edits.length - 3} more` : ''
  const editsTold = s.edits.length > 0 && (await o.tellOwner('🚨', `a secret is going into the brain's git repository: ${shown}${more}.\nThe file is already tracked, so the change is not held back. Replace the secret where it was issued, and remove it from the file.`))

  // Read again: another sync may have noted one while these were sent. Only what went is taken off.
  const allTold = (!s.lost || lostTold) && (!s.held.length || heldTold) && (!s.edits.length || editsTold)
  if (!allTold) await o.log('could not tell the owner of a secret (tried again later)')
  await alone(o.stateDir, async () => {
    const after = await read(o.stateDir, o.now)
    if (lostTold) delete after.lost
    if (heldTold) {
      for (const h of s.held) if (h.secret) after.told[secretKey(h)] = o.now
      after.held = after.held.filter(h => !s.held.some(x => secretKey(x) === secretKey(h)))
    }
    if (editsTold) after.edits = after.edits.filter(e => !s.edits.some(x => sameEdit(x, e)))
    if (allTold) delete after.tried
    await save(o.stateDir, after)
  })
  return { mine, told: heldTold ? s.held.filter(h => h.shared) : [] }
}
