// The record of the changes to "jobs at once" an agent made because its owner asked (workers/slots-ask.ts writes it, Activity
// reads it): <home>/slots-asked.json. A shared shape, so it is here: who, which computer, from what to what, the owner's words
// (secrets masked already), when. A file that cannot be read as written here is damaged: nothing is changed from it.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from './atomic-write.ts'
import { withMachineLock } from './machine-lock.ts'

/** The two numbers that can be changed this way. `auto` and `inUseCap` are a worker's only; `inUseCap` 0 is no limit. */
export interface SlotsSetting { auto?: boolean; cap: number; inUseCap?: number }

export interface SlotsAsked {
  id: string
  agent: string
  /** A worker's name, `this-computer` or `cloud.<account>`. */
  computer: string
  at: number
  said: string
  before: SlotsSetting
  after: SlotsSetting
  undoneAt?: number
}

/** Records kept; far above what the limit for a day allows. */
const KEEP = 500

export const slotsAskedPath = (home: string): string => join(home, 'slots-asked.json')

const num = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 0
const setting = (v: unknown): boolean => {
  const s = v as SlotsSetting | null
  return !!s && typeof s === 'object' && num(s.cap) && (s.auto === undefined || typeof s.auto === 'boolean') && (s.inUseCap === undefined || num(s.inUseCap))
}
const record = (v: unknown): boolean => {
  const r = v as SlotsAsked | null
  return !!r && typeof r === 'object' && [r.id, r.agent, r.computer, r.said].every(x => typeof x === 'string') && num(r.at)
    && setting(r.before) && setting(r.after) && (r.undoneAt === undefined || num(r.undoneAt))
}

/** Oldest first. Null: the file is there and cannot be read. */
export async function readSlotsAsked(home: string): Promise<SlotsAsked[] | null> {
  try {
    const list: unknown = JSON.parse(await readFile(slotsAskedPath(home), 'utf8'))
    return Array.isArray(list) && list.every(record) ? list as SlotsAsked[] : null
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null
  }
}

/** One change of the record at a time, on this computer: `fn` gets the list and `save`. A damaged file gives null. */
export function withSlotsAsked<T>(home: string, fn: (list: SlotsAsked[] | null, save: (next: SlotsAsked[]) => Promise<void>) => Promise<T>): Promise<T> {
  return withMachineLock(`${slotsAskedPath(home)}.lock`, async () =>
    fn(await readSlotsAsked(home), next => writeFileAtomic(slotsAskedPath(home), `${JSON.stringify(next.slice(-KEEP), null, 2)}\n`, { mode: 0o600 })))
}

const jobs = (n: number): string => `${n} ${n === 1 ? 'job' : 'jobs'}`

/** The one line Activity shows: "helperbot set demo-linux to at most 8 jobs at once, as you asked". */
export function slotsAskedWords(r: SlotsAsked): string {
  const { before: was, after: now } = r
  const inUse = now.inUseCap === was.inUseCap ? null : now.inUseCap === 0 ? 'no limit' : `at most ${now.inUseCap}`
  const main = now.cap === was.cap && now.auto === was.auto ? null
    : now.auto === false ? `${jobs(now.cap)} at once` : `${was.auto === false ? 'Auto, ' : ''}at most ${jobs(now.cap)} at once`
  const what = [main, inUse && `${inUse} while someone is using it`].filter(Boolean).join(' and ')
  return `${r.agent} set ${r.computer === 'this-computer' ? 'this computer' : r.computer} to ${what}, as you asked${r.undoneAt === undefined ? '' : ' (you undid it)'}`
}
