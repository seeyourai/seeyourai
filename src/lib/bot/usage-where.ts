// Where a slice of LLM work ran (design: docs/design/usage-per-card.md, "Where the work ran"). Pure: no files read.
//
//   session  the agent's own session, on the computer it runs on
//   clone    a clone's own turns (`i-` id), on the computer it runs on
//   job      a job, on its worker (LOCAL_WORKER is this computer)
//
// A ledger line carries it as `where`. Lines written before it have none and are read by `whereOf`.

import { hostname } from 'node:os'
import { LOCAL_WORKER } from '../jobs/run-record.ts'

export interface UsageWhere { kind: 'session' | 'clone' | 'job'; host: string; clone?: string; worker?: string }
export const WHERE_KINDS: readonly UsageWhere['kind'][] = ['session', 'clone', 'job']

/** This computer's name, as shown beside its work ("demo-host"). */
export const localHost = (): string => hostname().replace(/\.local$/i, '') || 'this computer'

/** The computer a worker runs on: its own name, or this computer's for LOCAL_WORKER. */
export const hostOfWorker = (worker: string, local = localHost()): string => (worker === LOCAL_WORKER ? local : worker)

/** What a ledger line says about where it ran, or what an old line without it is read as. */
export function whereOf(l: { kind: 'job' | 'turns'; source?: string; key?: string; where?: UsageWhere }, local = localHost()): UsageWhere {
  const w = l.where
  if (w && WHERE_KINDS.includes(w.kind) && typeof w.host === 'string') {
    return { kind: w.kind, host: w.host || (w.worker ? hostOfWorker(w.worker, local) : local), ...(w.clone ? { clone: w.clone } : {}), ...(w.worker ? { worker: w.worker } : {}) }
  }
  // Old lines: own turns are the agent's session on this computer; a job ran on a worker that was not recorded (its name is not in the line).
  if (l.kind === 'job') return l.source === 'clone' ? { kind: 'clone', host: '' } : { kind: 'job', host: '' }
  return l.source === 'clone' ? { kind: 'clone', host: local } : { kind: 'session', host: local }
}

/** One place, one key: lines with the same key add up together. */
export const whereKey = (w: UsageWhere): string => [w.kind, w.host, w.clone ?? '', w.worker ?? ''].join('\u0000')

/** "session on demo-host", "clone i-3f9a on demo-host", "job on demo-linux". An unknown computer reads "an unrecorded computer". */
export function whereLabel(w: UsageWhere): string {
  const host = w.host || 'an unrecorded computer'
  if (w.kind === 'session') return `session on ${host}`
  if (w.kind === 'clone') return `clone${w.clone ? ` ${w.clone}` : ''} on ${host}`
  return `job on ${host}`
}
