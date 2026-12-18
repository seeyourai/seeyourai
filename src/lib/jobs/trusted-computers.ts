// The install-wide list of computers the owner trusts (docs/WORKERS.md, "Trusted computers"): enrolled workers by name, and
// `this-computer` for the primary's own jobs. On a computer on the list a job runs with normal network: its setup step with no
// allow lists, and both setup and agent may reach any public host over HTTPS through an any-host proxy (egress-proxy.ts), never
// this computer or its network through the proxy. Claude Code browser jobs also get the browser read exception (job-command.ts).
//
// Kept on the primary only, written by the owner's signed-in session, read by anyone. The answer travels with each job when it is
// handed out (TrustGrant), so a worker cannot mark itself trusted: it has no list of its own, and an older primary sends nothing,
// which is strict.
//
//   <home>/job-trusted-computers.json   { "computers": ["demo-mac", "this-computer"], "enrollments": { "demo-mac": "<token hash>" } }   (0600)
//
// Each worker is marked together with the enrollment it had when the owner marked it (its token hash, worker-tokens.ts), and the
// handout compares the two: a computer revoked and enrolled again under the same name is a new enrollment, and is not trusted
// until the owner marks it again. Revoking a worker also takes its name off the list (forgetTrustedComputer). A file written
// before marks carried their enrollment (names only) is still read: such a name is trusted by name until the owner saves again.
//
// Only jobs started by the owner or the owner's own agents get the trust. A job on outside input (an outside label such as
// mail, job-store.ts `outside`) keeps the strict rules on any computer: no setup unless its repo is on the trusted list, and
// a closed network for its agent.

import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { LOCAL_WORKER } from './run-record.ts'
import { loadWorkers, WORKER_NAME_RE } from './worker-tokens.ts'

/** Most computers on the list. */
export const MAX_TRUSTED_COMPUTERS = 64

/** A worker name, or `this-computer` (also spelled `local` or `this`); null when it is neither. */
export function normalizeComputerName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().toLowerCase()
  if (s === 'local' || s === 'this') return LOCAL_WORKER
  return WORKER_NAME_RE.test(s) ? s : null
}

export function validateTrustedComputers(raw: unknown): { ok: true; computers: string[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, computers: [] }
  if (!Array.isArray(raw)) return { ok: false, error: 'computers must be a list of computer names' }
  const computers: string[] = []
  for (const c of raw) {
    const n = normalizeComputerName(c)
    if (!n) return { ok: false, error: `not a computer name: ${JSON.stringify(String(c).slice(0, 80))} (a worker's name, or ${LOCAL_WORKER})` }
    if (!computers.includes(n)) computers.push(n)
  }
  if (computers.length > MAX_TRUSTED_COMPUTERS) return { ok: false, error: `at most ${MAX_TRUSTED_COMPUTERS} trusted computers` }
  return { ok: true, computers }
}

export const isTrustedComputer = (list: readonly string[], name: string | undefined): boolean => {
  const n = normalizeComputerName(name)
  return n !== null && list.includes(n)
}

const computersFile = (home: string) => join(home, 'job-trusted-computers.json')

/** The list as stored: the names, and for each marked worker the enrollment (token hash) it was marked with. */
export interface TrustedMarks { computers: string[]; enrollments: Record<string, string> }

const HASH_RE = /^[A-Za-z0-9_-]{16,128}={0,2}$/

export async function loadTrustedMarks(home: string): Promise<TrustedMarks> {
  const raw = await readFile(computersFile(home), 'utf8').catch(() => null)
  if (raw === null) return { computers: [], enrollments: {} }
  try {
    const j = JSON.parse(raw) as { computers?: unknown; enrollments?: unknown }
    const v = validateTrustedComputers(j.computers ?? [])
    if (!v.ok) return { computers: [], enrollments: {} }
    const enrollments: Record<string, string> = {}
    const e = j.enrollments
    if (typeof e === 'object' && e !== null && !Array.isArray(e)) {
      for (const [k, h] of Object.entries(e as Record<string, unknown>)) {
        if (v.computers.includes(k) && k !== LOCAL_WORKER && typeof h === 'string' && HASH_RE.test(h)) enrollments[k] = h
      }
    }
    return { computers: v.computers, enrollments }
  } catch { return { computers: [], enrollments: {} } }
}

export async function loadTrustedComputers(home: string): Promise<string[]> {
  return (await loadTrustedMarks(home)).computers
}

/**
 * The marks in effect now, as the page and `worker trusted` show them: this computer, each worker whose mark was made for the
 * enrollment it has now, and an old name-only mark. A mark left from an earlier enrollment of the name is not shown (it trusts
 * nothing), so the next save drops it unless the owner marks the computer again.
 */
export async function trustedComputersNow(home: string, authDirPath: string): Promise<string[]> {
  const m = await loadTrustedMarks(home)
  const enrolled = new Map((await loadWorkers(authDirPath)).workers.map(w => [w.name, w.tokenHash]))
  return m.computers.filter(c => c === LOCAL_WORKER || m.enrollments[c] === undefined || m.enrollments[c] === enrolled.get(c))
}

/** Save the list; `enrollments` binds each worker's mark to the enrollment it was marked with (the route always gives it). */
export async function saveTrustedComputers(home: string, computers: readonly string[], enrollments: Readonly<Record<string, string>> = {}): Promise<void> {
  const bound = Object.fromEntries(Object.entries(enrollments).filter(([k]) => computers.includes(k) && k !== LOCAL_WORKER))
  await writeFileAtomic(computersFile(home), `${JSON.stringify({ computers, ...(Object.keys(bound).length ? { enrollments: bound } : {}) }, null, 2)}\n`, { mode: 0o600 })
}

/** A worker was revoked: its name (and its enrollment) comes off the list. True when it was on it. */
export async function forgetTrustedComputer(home: string, name: string): Promise<boolean> {
  const n = normalizeComputerName(name)
  if (!n || n === LOCAL_WORKER) return false
  const m = await loadTrustedMarks(home)
  if (!m.computers.includes(n)) return false
  const { [n]: _gone, ...rest } = m.enrollments
  await saveTrustedComputers(home, m.computers.filter(c => c !== n), rest)
  return true
}

/**
 * Is the computer this job is on trusted? Decided on the primary when the job is handed out. For a worker, `enrollment` is the
 * token hash of the enrollment taking the job: a mark bound to another enrollment (the name enrolled again) is not trusted, and
 * a bound mark with no enrollment to compare is not trusted either.
 */
export async function computerTrustedFor(home: string, worker: string | undefined, enrollment?: string): Promise<boolean> {
  const m = await loadTrustedMarks(home)
  if (!isTrustedComputer(m.computers, worker)) return false
  const n = normalizeComputerName(worker)!
  if (n === LOCAL_WORKER) return true
  const bound = m.enrollments[n]
  return bound === undefined || (enrollment !== undefined && bound === enrollment)
}

/** The outside label every job made without the owner's signed-in session gets when it names none: the owner's own agents (job-routes.ts outsideOf). */
export const OWNER_AGENT_OUTSIDE = 'agent'

/** Is this job working on input from outside the owner (an outside label other than the owner's own agents')? Such a job never gets a computer's trust. */
export const onOutsideInput = (outside: string | undefined): boolean => typeof outside === 'string' && outside !== OWNER_AGENT_OUTSIDE

/** Does this job get its computer's trust: a marked computer (and enrollment), and a job started by the owner or the owner's agents. */
export async function jobTrustedComputer(home: string, job: { worker?: string; outside?: string }, enrollment?: string): Promise<boolean> {
  return !onOutsideInput(job.outside) && await computerTrustedFor(home, job.worker, enrollment)
}

/**
 * Could this job have read text from outside, whatever its label says? Yes when it is on outside input, has web search
 * (`--web`), may reach any host (`--allow-host`), works in a repository checkout (`--repo`), drives a browser
 * (`--needs browser`), or runs on a computer the owner trusts (its agent gets the open network through an any-host proxy).
 * Its proposals then wait for a tap (apply, then review: lib/jobs/auto-apply.ts); they are not held as outside input.
 */
export async function jobReadsOutside(home: string, job: { worker?: unknown; outside?: unknown; web?: unknown; allowHosts?: unknown; repo?: unknown; needs?: unknown }): Promise<boolean> {
  if (job.outside !== undefined && (typeof job.outside !== 'string' || onOutsideInput(job.outside))) return true
  if (job.web === true || (Array.isArray(job.allowHosts) && job.allowHosts.length > 0) || (typeof job.repo === 'string' && job.repo !== '')) return true
  if (Array.isArray(job.needs) && job.needs.includes('browser')) return true
  return typeof job.worker !== 'string' || await computerTrustedFor(home, job.worker)
}

/** What the worker makes of the primary's word: only a literal `true` opens anything; a missing or odd value is strict. */
export const trustedComputerOf = (raw: unknown): boolean => raw === true
