// The two private files of the owner's API keys, on the main computer only: <home>/job-credentials/api-keys.json (the keys, and where
// agents' jobs may use them) and api-key-use.json (what was used, per key and day). Folder 700, files 600; no backup takes them, and
// the sandbox of a job closes that folder. Read strictly: anything unexpected in one means that no key is used (KeyFilesError).

import { chmod, lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isWorkspaceId, keyProblem } from '../harness/index.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { DAY_MS, dayOf, dayStart } from './month.ts'
import type { KeyDate } from './types.ts'

/** A computer in the list: a worker's enrollment (one enrolled again under its old name is another one), or this computer. */
export type ComputerId = string

export interface StoredKey {
  id: string
  name: string
  key: string
  workspaceId?: string
  amountUsd: number
  on: boolean
  useUp?: true
  expires?: KeyDate
  /** With one date that does not repeat: the day its amount counts from. */
  since?: string
  /** What is still counted from before its date was changed (month.ts withDate). */
  kept?: { since: string; until: string }
  computers: ComputerId[]
  /** Anthropic refused it, or it failed KEY_FAILS jobs in a row, and when. */
  refused?: { is: 'credit' | 'wrong' | 'failing'; at: number }
  /** How many runs in a row ended on an error of the API before any answer. */
  fails?: number
  /** Anthropic was too busy: it is left alone until then. */
  restsUntil?: number
  /** Another key was pasted, or the owner said that it is good: what a job started before says of it no longer counts. */
  rev: number
}
export interface KeyList { keys: StoredKey[]; /** Where agents' jobs may use one. */ agents: ComputerId[] }

export interface Use {
  /** US dollars by key id and day. */
  days: Record<string, Record<string, number>>
  /** Runs that go on now: what is set aside for each. */
  open: Record<string, { key: string; usd: number; rev: number }>
  /** Runs whose cost nobody knows, counted at all they had set aside, until it is known. */
  guessed: Record<string, { key: string; usd: number; day: string }>
}

export const MAX_KEYS = 20
export const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u
export const KEY_ID_RE = /^k-[0-9a-f]{8}$/
const KEEP_DAYS_MS = 400 * DAY_MS

export class KeyFilesError extends Error {
  constructor(readonly what: 'list' | 'count') { super(what === 'list' ? 'the list of API keys cannot be read' : 'the count of what the API keys used cannot be read') }
}

const listFile = (home: string): string => join(home, 'job-credentials', 'api-keys.json')
const useFile = (home: string): string => join(home, 'job-credentials', 'api-key-use.json')

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export const isMoney = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e6
export const isKeyDate = (v: unknown): v is KeyDate => isObject(v) && typeof v.on === 'string' && dayStart(v.on) !== null && (v.monthly === undefined || v.monthly === true)
/** Long enough that its last 4 characters give nothing away. A Claude sign-in (a plan's) or an admin key starts no job, and is worth more: it does not belong here. */
export const newKeyProblem = (key: string): string | null => keyProblem(key) ?? (key.trim().length < 20 ? 'That is too short for an API key.'
  : /^sk-ant-(?:oat|ort|sid|admin)/i.test(key.trim()) ? 'That is a sign-in token or an admin key, not an API key: make an API key in the Console.' : null)
const idList = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 200 && v.every(x => typeof x === 'string' && x.length > 0 && x.length <= 200)

function isStoredKey(k: unknown): k is StoredKey {
  return isObject(k) && typeof k.id === 'string' && KEY_ID_RE.test(k.id) && typeof k.name === 'string' && NAME_RE.test(k.name)
    && typeof k.key === 'string' && newKeyProblem(k.key) === null && (k.workspaceId === undefined || (typeof k.workspaceId === 'string' && isWorkspaceId(k.workspaceId)))
    && isMoney(k.amountUsd) && typeof k.on === 'boolean' && (k.useUp === undefined || k.useUp === true) && (k.expires === undefined || isKeyDate(k.expires))
    && (k.since === undefined || (typeof k.since === 'string' && dayStart(k.since) !== null))
    && (k.kept === undefined || (isObject(k.kept) && [k.kept.since, k.kept.until].every(d => typeof d === 'string' && dayStart(d) !== null)))
    && idList(k.computers) && Number.isSafeInteger(k.rev)
    && (k.refused === undefined || (isObject(k.refused) && (k.refused.is === 'credit' || k.refused.is === 'wrong' || k.refused.is === 'failing') && Number.isFinite(k.refused.at)))
    && (k.fails === undefined || (Number.isSafeInteger(k.fails) && (k.fails as number) > 0)) && (k.restsUntil === undefined || Number.isFinite(k.restsUntil))
}

/** The file's JSON; undefined when there is none. One that others on this computer can read is put back to private, or refused. */
async function readPrivate(file: string): Promise<unknown> {
  let st
  try { st = await lstat(file) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw e }
  if (!st.isFile()) throw new Error('not a file')
  if (st.mode & 0o077) {
    await chmod(file, 0o600)
    if ((await lstat(file)).mode & 0o077) throw new Error('others can read it')
  }
  return JSON.parse(await readFile(file, 'utf8'))
}

export async function readList(home: string): Promise<KeyList> {
  let j: unknown
  try { j = await readPrivate(listFile(home)) } catch { throw new KeyFilesError('list') }
  if (j === undefined) return { keys: [], agents: [] }
  if (!isObject(j) || !Array.isArray(j.keys) || !j.keys.every(isStoredKey) || !idList(j.agents) || new Set(j.keys.map(k => k.id)).size !== j.keys.length) throw new KeyFilesError('list')
  return { keys: j.keys, agents: j.agents }
}

export const emptyUse = (): Use => ({ days: {}, open: {}, guessed: {} })

/** What was used. It is there from the first key on, so a missing one is a lost one: never a count of 0. */
export async function readUse(home: string): Promise<Use> {
  let j: unknown
  try { j = await readPrivate(useFile(home)) } catch { throw new KeyFilesError('count') }
  const ok = isObject(j) && isObject(j.days) && isObject(j.open) && isObject(j.guessed)
    && Object.values(j.days).every(d => isObject(d) && Object.entries(d).every(([day, usd]) => dayStart(day) !== null && isMoney(usd)))
    && Object.values(j.open).every(r => isObject(r) && typeof r.key === 'string' && isMoney(r.usd) && Number.isSafeInteger(r.rev))
    && Object.values(j.guessed).every(r => isObject(r) && typeof r.key === 'string' && isMoney(r.usd) && typeof r.day === 'string' && dayStart(r.day) !== null)
  if (!ok) throw new KeyFilesError('count')
  return j as unknown as Use
}

async function write(home: string, file: string, what: object): Promise<void> {
  const dir = join(home, 'job-credentials')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
  await writeFileAtomic(file, `${JSON.stringify(what, null, 1)}\n`, { mode: 0o600 })
}

export const writeList = (home: string, list: KeyList): Promise<void> => write(home, listFile(home), list)

export function writeUse(home: string, use: Use, now: number): Promise<void> {
  const oldest = dayOf(now - KEEP_DAYS_MS)
  const days = Object.fromEntries(Object.entries(use.days).map(([k, d]) => [k, Object.fromEntries(Object.entries(d).filter(([day]) => day >= oldest))]).filter(([, d]) => Object.keys(d as object).length))
  const guessed = Object.fromEntries(Object.entries(use.guessed).filter(([, g]) => g.day >= oldest))
  return write(home, useFile(home), { days, open: use.open, guessed })
}
