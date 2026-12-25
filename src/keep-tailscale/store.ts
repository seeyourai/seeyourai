// What the keeper remembers, in <home>/.watchdog/keep-tailscale.json: a restart of the dashboard service must not make it
// forget that the owner switched Tailscale off, or tell the same thing twice.

import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { machineWatchdogDir } from '../lib/core/clock-stamp.ts'
import type { AppRun } from './tailscale.ts'
import { isKeepTrouble, type KeepAct, type KeepTrouble } from './view.ts'

export interface Outage { why: KeepTrouble; told: boolean; /** Messages that could not be sent, and when to try again. */ unsent: number; nextTellAt: number }

export interface KeepState {
  run: AppRun | null
  /** Seen connected in this run of the app: switched off after that is the owner's doing. */
  seenConnected: boolean
  /** Looks in a row that found it off after it was connected. At OFF_LOOKS it is off by hand, which outlives the run. */
  offLooks: number
  tries: number
  nextTryAt: number
  outage: Outage | null
  last: KeepAct | null
  /** When it was reconnected, newest last, for the activity feed. */
  reconnected: number[]
}

const MAX_KEPT = 20
const file = (home: string) => join(machineWatchdogDir(home), 'keep-tailscale.json')
const fresh = (): KeepState => ({ run: null, seenConnected: false, offLooks: 0, tries: 0, nextTryAt: 0, outage: null, last: null, reconnected: [] })

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {})
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0
/** A moment a Date can hold: the activity feed writes it as one. */
const isTime = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 8.64e15

/** Each field on its own: one that is damaged counts as not there. */
export function readState(home: string): KeepState {
  try {
    const v = record(JSON.parse(readFileSync(file(home), 'utf8')))
    const run = record(v.run), o = record(v.outage), last = record(v.last)
    return {
      run: count(run.pid) && isTime(run.startedAt) ? { pid: run.pid, startedAt: run.startedAt } : null,
      seenConnected: v.seenConnected === true,
      offLooks: count(v.offLooks) ? v.offLooks : 0,
      tries: count(v.tries) ? v.tries : 0,
      nextTryAt: isTime(v.nextTryAt) ? v.nextTryAt : 0,
      outage: isKeepTrouble(o.why) ? { why: o.why, told: o.told === true, unsent: count(o.unsent) ? o.unsent : 0, nextTellAt: isTime(o.nextTellAt) ? o.nextTellAt : 0 } : null,
      last: isTime(last.at) ? { at: last.at, ok: last.ok === true, ...(isKeepTrouble(last.why) ? { why: last.why } : {}) } : null,
      reconnected: Array.isArray(v.reconnected) ? v.reconnected.filter(isTime) : [],
    }
  } catch { return fresh() }
}

export function writeState(home: string, s: KeepState): void {
  mkdirSync(machineWatchdogDir(home), { recursive: true })
  writeFileAtomicSync(file(home), JSON.stringify({ ...s, reconnected: s.reconnected.slice(-MAX_KEPT) }) + '\n', { mode: 0o600 })
}
