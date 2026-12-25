// The primary's memory of "this computer cannot read this repo": set when a job's clone or fetch there is refused access,
// kept for 24 hours or until a job there succeeds. Placement passes such a computer over for that repo. One small file;
// a repo is kept as a digest, so no URL (and nothing that could be in one) is written.
//
// And its memory of "this computer cannot reach this host" (a second small file): set when a job's clone or fetch there got no
// connection at all, kept for 10 minutes or until a fetch from that host works there. Then placement passes it over for every repo there.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { normalizeRepoUrl, repoHost } from './trusted-repos.ts'
import type { Unreachable } from './lost-words.ts'

export const UNREADABLE_MS = 24 * 3600_000
export const UNREACHABLE_MS = 10 * 60_000

/**
 * The worker's words for a clone or fetch of the shared copy that was refused access (workers/repo.ts); not the job's own
 * checkout. Not a bare 403: a proxy or a rate limit says that too.
 */
const ACCESS_WORDS = /(host key verification failed|permission denied \(|permission to \S+ denied|access to repository not granted|repository not found|repository '[^']*' not found|authentication failed|could not read (username|password)|terminal prompts disabled|returned error: 401)/i
const ACCESS_FAILURE = new RegExp(`^git (clone|fetch) failed: .*${ACCESS_WORDS.source}`, 'i')
/** Does what git printed say that the host refused access, or that there is no sign-in for it? */
export const isAccessRefused = (said: string): boolean => ACCESS_WORDS.test(said)

/**
 * Did the job end because its computer may not read the repo, before any agent started? Only the worker's own early end has
 * this shape: failed, no exit code, the git words first, and nothing an agent run reports.
 */
export function repoRefused(b: { status?: unknown; result?: unknown; exitCode?: unknown; tokens?: unknown; costUsd?: unknown; modelUsed?: unknown }): boolean {
  return b.status === 'failed' && (b.exitCode === null || b.exitCode === undefined) && !b.tokens && !b.costUsd && !b.modelUsed
    && typeof b.result === 'string' && ACCESS_FAILURE.test(b.result)
}

type Store = Record<string, Record<string, number>>

const storeFile = (home: string) => join(home, 'job-repo-access.json')
/** Per way in: a computer without an SSH key for a git host may still read the same repo over https. */
const repoKey = (repo: string) => createHash('sha256').update(`${/^\s*https?:/i.test(repo) ? 'https' : 'ssh'} ${normalizeRepoUrl(repo) ?? repo.trim()}`).digest('hex').slice(0, 24)
const read = async (home: string): Promise<Store> => {
  try {
    const v = JSON.parse(await readFile(storeFile(home), 'utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Store : {}
  } catch { return {} }
}

let chain: Promise<unknown> = Promise.resolve()

/** `readable` false: remember the refusal; true: a job there worked, so forget it. Old entries are dropped on the way. */
export function noteRepoAccess(home: string, computer: string, repo: string, readable: boolean, now: number): Promise<void> {
  const run = chain.then(async () => {
    const all = await read(home)
    const key = repoKey(repo)
    if (readable && all[key]?.[computer] === undefined) return
    const next: Store = {}
    for (const [k, by] of Object.entries(all)) {
      const live = Object.entries(by).filter(([c, at]) => now - at < UNREADABLE_MS && !(k === key && c === computer))
      if (live.length) next[k] = Object.fromEntries(live)
    }
    if (!readable) (next[key] ??= {})[computer] = now
    await writeFileAtomic(storeFile(home), JSON.stringify(next), { mode: 0o600 })
  })
  chain = run.catch(() => {})
  return run
}

/** The computers that could not read this repo in the last 24 hours. */
export async function cannotRead(home: string, repo: string, now: number): Promise<Set<string>> {
  const by = (await read(home))[repoKey(repo)] ?? {}
  return new Set(Object.entries(by).filter(([, at]) => now - at < UNREADABLE_MS).map(([c]) => c))
}

/** By computer, then host: since when it cannot be reached from there, and when that was last seen. */
type Reach = Record<string, Record<string, { since: number; at: number }>>
const reachFile = (home: string) => join(home, 'job-host-reach.json')
const readReach = async (home: string): Promise<Reach> => {
  try {
    const v = JSON.parse(await readFile(reachFile(home), 'utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Reach : {}
  } catch { return {} }
}
/** A time ahead of the clock (it was set back) holds nothing: it would hold for longer than it may. */
const holds = (e: { at: number } | undefined, now: number): boolean => !!e && now >= e.at && now - e.at < UNREACHABLE_MS

/** `reached` false: a fetch from the repo's host got no connection there; true: one worked, so forget a failure from before it. `at`: when that was. Old entries are dropped on the way. */
export function noteHostReach(home: string, computer: string, repo: string, reached: boolean, at: number): Promise<void> {
  const host = repoHost(repo)
  if (!host) return Promise.resolve()
  const run = chain.then(async () => {
    const all = await readReach(home)
    const had = all[computer]?.[host]
    // The fetch of a job that began before the network went says nothing of it now.
    if (reached && (!had || had.at > at)) return
    const next: Reach = {}
    for (const [c, by] of Object.entries(all)) {
      const live = Object.entries(by).filter(([h, e]) => (reached || holds(e, at)) && !(c === computer && h === host))
      if (live.length) next[c] = Object.fromEntries(live)
    }
    if (!reached) (next[computer] ??= {})[host] = { since: holds(had, at) ? had!.since : at, at }
    await writeFileAtomic(reachFile(home), JSON.stringify(next), { mode: 0o600 })
  })
  chain = run.catch(() => {})
  return run
}

/** What each computer cannot reach now. */
export async function unreachableFrom(home: string, now: number): Promise<Map<string, Unreachable[]>> {
  const out = new Map<string, Unreachable[]>()
  for (const [c, by] of Object.entries(await readReach(home))) {
    const live = Object.entries(by).filter(([, e]) => holds(e, now)).map(([host, e]) => ({ host, since: e.since }))
    if (live.length) out.set(c, live)
  }
  return out
}

/** The computers that cannot reach this repo's host now. */
export async function cannotReach(home: string, repo: string, now: number): Promise<Set<string>> {
  const host = repoHost(repo)
  return new Set(host ? [...await unreachableFrom(home, now)].filter(([, l]) => l.some(u => u.host === host)).map(([c]) => c) : [])
}
