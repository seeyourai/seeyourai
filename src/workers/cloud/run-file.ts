// The run file: all that is known of one job a cloud account runs, one file each under <home>/cloud/runs. Only the job's own step
// (runner.ts) writes it, and a step reads it again when it starts: no two ever hold the same run.

import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { JOB_ID_RE } from '../job-store.ts'
import type { CloudState, Unread } from './protocol.ts'
import type { ToClear } from './to-clear.ts'

export interface Ending { kind: CloudState | 'failed' | 'cancelled'; why?: string; question?: string; report?: string; /** The commit the session named as its last. */ work?: string | null; /** Why it ends without fetching again. */ unfetched?: string }
export interface Run {
  job: string
  account: string
  repo: string
  /** The repo as the job spelled it: what git reads, with the sign-in the owner has for that spelling (https or ssh). The other spelling, when only that one could be read before the first start. */
  url: string
  start: number
  jobKey: string
  base?: string
  /** Before the first start: what was last said of why the repo cannot be read. */
  unread?: Unread
  /** And how often it refused access, and when last. */
  refusals?: { tries: number; at: number }
  /** Start calls that may have started a session: at most 2. */
  calls: number
  retryAt?: number
  /** Said once that a start waits for the repo to be switched on. */
  heldOff?: true
  /** The same for a plan that is used up. */
  heldSpent?: true
  session?: string
  /** A session of an earlier start call that claimed nothing. */
  before?: string
  /** What goes on the owner's list of sessions to clear when this run goes. */
  clear?: ToClear[]
  statusTip?: string
  workTip?: string
  eventSeq: number
  readAt?: number
  lastOkAt?: number
  /** How long nothing has moved, counted only while GitHub could be read. */
  quietMs: number
  note?: string
  said?: true
  mailed?: true
  end?: Ending
  /** Fetches that failed in a row, and when the last did. */
  fetchFails?: number
  failedAt?: number
  /** Bytes its fetches have added to the copy. */
  brought?: number
  /** The base's own history was fetched for it, and what its first fetch brought beside that was not counted: once, and no more. */
  history?: true
  /** Since when its end has been refused. */
  refusedAt?: number
  /** Its last status: it asked, and ended its turn. What it ends with when nobody answers. */
  asking?: { question: string; work: string | null; report?: string }
  /** The session's questions that went to the agent. `before`: how many the job had then, written first, so after a crash one that was filed is found again. `q`: its id on the job. */
  asks?: { text: string; at: number; before?: number; q?: string; /** Its answer did not go, so it was asked once more. */ again?: true }[]
  /** What became of each message that was tried, by its number. `sending` is written before the command starts. `nth`: they do not always go in the order of their numbers. `told`: it is on the job's record, and the agent has its mail. */
  messages?: Record<string, { state: 'sending' | 'sent' | 'unsure' | 'refused'; why?: string; nth: number; told?: true }>
  /** It was asked to stop, once: what became of that, in words. */
  stop?: string
}

export function runFiles(dir: string, log: (line: string) => void) {
  const fileOf = (id: string) => join(dir, `${id}.json`)
  /** null: there is none, or it cannot be read. */
  const load = async (id: string): Promise<Run | null> => {
    try {
      const r = JSON.parse(await readFile(fileOf(id), 'utf8')) as Run
      return r.job === id ? r : null
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log(`the run file of ${id} cannot be read: left as it is`)
      return null
    }
  }
  return {
    load,
    all: async (): Promise<Run[]> => {
      const ids = (await readdir(dir).catch(() => [] as string[])).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(id => JOB_ID_RE.test(id))
      return (await Promise.all(ids.map(load))).filter(r => r !== null)
    },
    save: async (run: Run): Promise<void> => { await mkdir(dir, { recursive: true, mode: 0o700 }); await writeFileAtomic(fileOf(run.job), JSON.stringify(run), { mode: 0o600 }) },
    remove: (id: string): Promise<void> => rm(fileOf(id), { force: true }),
  }
}
