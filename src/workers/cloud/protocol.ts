// The two branches of one start, and reading them. The work branch holds the job's commits. The status branch shares no history
// with the code: `state.json` and `report.md`, pushed by a short script the task carries (text.ts). Its first push makes a new
// root commit on a branch that must not exist yet, so of two sessions given the same names exactly one gets it.
//
// Everything read from a branch is untrusted: sizes are checked before content, the JSON is read strictly, and nothing in it is
// used as a path, a command or an address. The repo is fetched into a bare copy that never checks a file out.

import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { execCapture, execGroup, type ExecResult } from '../../lib/core/proc.ts'
import { gitEnv } from '../repo.ts'

export const workBranch = (job: string, start: number): string => `claude/sya-${job}-${start}`
export const statusBranch = (job: string, start: number): string => `claude/sya-${job}-${start}-status`

export const STATE_MAX_BYTES = 8 * 1024
export const REPORT_MAX_BYTES = 64 * 1024
export const QUESTION_MAX_BYTES = 2000
const NOTE_MAX_CHARS = 300

export type CloudState = 'working' | 'asking' | 'done' | 'blocked'
export interface Status { seq: number; state: CloudState; note: string; question: { id: string; text: string } | null; work: string | null; /** The number of the last message the session says it has read; absent from a session started before there were messages. */ read?: number }

const SHA_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/
/** Words from a session on one line, without control characters. */
export const oneLine = (s: string): string => s.replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, '')

/** `state.json` of this job and start, or why it is not one. */
export function parseState(text: string, job: string, start: number): { ok: true; status: Status } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error })
  if (Buffer.byteLength(text) > STATE_MAX_BYTES) return bad('state.json is too large')
  let v: Record<string, unknown>
  try { v = JSON.parse(text) as Record<string, unknown> } catch { return bad('state.json is not JSON') }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return bad('state.json is not an object')
  if (v.v !== 1 || v.job !== job || v.start !== start) return bad('state.json is for another job or start')
  if (!Number.isInteger(v.seq) || (v.seq as number) < 0) return bad('state.json has no seq')
  if (v.state !== 'working' && v.state !== 'asking' && v.state !== 'done' && v.state !== 'blocked') return bad('state.json has an unknown state')
  if (v.note !== undefined && v.note !== null && typeof v.note !== 'string') return bad('state.json has a bad note')
  if (v.work !== undefined && v.work !== null && !(typeof v.work === 'string' && SHA_RE.test(v.work))) return bad('state.json has a bad work commit')
  if (v.read !== undefined && v.read !== null && !(Number.isSafeInteger(v.read) && (v.read as number) >= 0)) return bad('state.json has a bad read number')
  let question: Status['question'] = null
  if (v.question !== undefined && v.question !== null) {
    const q = v.question as { id?: unknown; text?: unknown }
    if (typeof q !== 'object' || typeof q.id !== 'string' || !/^c[0-9]{1,3}$/.test(q.id) || typeof q.text !== 'string' || !q.text.trim() || Buffer.byteLength(q.text) > QUESTION_MAX_BYTES) return bad('state.json has a bad question')
    question = { id: q.id, text: q.text }
  }
  if (v.state === 'asking' && !question) return bad('state.json asks without a question')
  return { ok: true, status: { seq: v.seq as number, state: v.state, note: oneLine((v.note as string | undefined) ?? '').slice(0, NOTE_MAX_CHARS), question, work: (v.work as string | undefined) ?? null, ...(typeof v.read === 'number' ? { read: v.read } : {}) } }
}

export type Git = (args: string[], o?: { cwd?: string; timeoutMs?: number; maxBytes?: number; env?: Record<string, string>; stdin?: string; /** Ends git and all it started. */ signal?: AbortSignal }) => Promise<ExecResult>
/** Git with the owner's own sign-in (for the remote) and no hooks. */
export const cloudGit: Git = (args, o = {}) => {
  const cmd = ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args]
  const opts = { ...(o.cwd ? { cwd: o.cwd } : {}), env: { ...gitEnv(), ...o.env }, timeoutMs: o.timeoutMs ?? 30_000 }
  // What talks to the remote starts ssh: they are ended together, or a hung ssh would hold the answer back past the time limit.
  return args.includes('fetch') || args[0] === 'ls-remote' ? execGroup(cmd, { ...opts, ...(o.signal ? { signal: o.signal } : {}) }) : execCapture(cmd, { ...opts, ...(o.stdin === undefined ? {} : { stdin: o.stdin }), ...(o.maxBytes ? { maxBytes: o.maxBytes } : {}) })
}

/** The commit each asked ref of the remote is at; a ref it does not have is left out. null: the remote could not be read. */
export async function remoteRefs(git: Git, url: string, refs: readonly string[]): Promise<Map<string, string> | null> {
  const r = await git(['ls-remote', '--', url, ...refs])
  if (r.code !== 0) return null
  const out = new Map<string, string>()
  for (const line of r.stdout.split('\n')) {
    const [sha, ref] = line.split('\t')
    if (sha && ref && SHA_RE.test(sha) && refs.includes(ref)) out.set(ref, sha)
  }
  return out
}

/** Is `older` an ancestor of (or) `newer`, in the bare copy? */
export const isAncestor = async (git: Git, dir: string, older: string, newer: string): Promise<boolean> =>
  (await git(['merge-base', '--is-ancestor', older, newer], { cwd: dir })).code === 0

// The code is fetched little: the commit the session was given at depth 1, then its branch, of which git sends only what that
// commit does not have (measured on a repo of 885 MB: under 1 MB for each job, where the last 50 commits were over 200 MB).
const ALL_OF_IT = '--depth=2147483647'
const CODE_TIMEOUT_MS = 10 * 60_000
const STATUS_TIMEOUT_MS = 2 * 60_000

/** The bare copy at `dir`, made when it is not there. Only while nothing else fetches into it. */
export async function ensureCopy(git: Git, dir: string): Promise<boolean> {
  if ((await git(['rev-parse', '--git-dir'], { cwd: dir }).catch(() => null))?.code === 0) {
    // A fetch that was killed (its time limit, the size cap, a restart) leaves this lock, and every later one would stop at it.
    await rm(join(dir, 'shallow.lock'), { force: true })
    return true
  }
  return (await git(['init', '--bare', '--quiet', '--', dir])).code === 0
}

/** The status branch, on its own: all of it is the session's, so all of it is checked on the way in. */
export const fetchStatus = async (git: Git, dir: string, url: string, spec: string, signal: AbortSignal): Promise<boolean> =>
  (await git(['-c', 'fetch.fsckObjects=true', 'fetch', '--quiet', '--no-tags', '--', url, spec], { cwd: dir, timeoutMs: STATUS_TIMEOUT_MS, signal })).code === 0

/** The commit the job was given, without its history, under a ref: the next fetch then leaves out what it already has. Old objects are
 *  not checked. It is taken as here only when a job's base ref is at it: git writes a ref once its fetch is whole, while a killed
 *  fetch can leave the commit without its files or its parents. */
export async function fetchBase(git: Git, dir: string, url: string, base: string, ref: string): Promise<boolean> {
  const whole = (await git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/sya/'], { cwd: dir })).stdout.split('\n').some(l => l.endsWith(`/base ${base}`))
  if (whole && (await git(['rev-list', '--count', base, '--'], { cwd: dir })).code === 0) return (await git(['update-ref', ref, base], { cwd: dir })).code === 0
  return (await git(['fetch', '--quiet', '--no-tags', '--depth=1', '--', url, `+${base}:${ref}`], { cwd: dir, timeoutMs: CODE_TIMEOUT_MS })).code === 0
}

/** Is `base..tip` exactly what is new? Not when the base is not under it, or when the range has a commit without a parent here: the
 *  end of another history, or where this shallow copy stops, so what is behind it (perhaps the base's own past) is not known. */
const reaches = async (git: Git, dir: string, base: string, tip: string): Promise<boolean> => {
  if (!await isAncestor(git, dir, base, tip)) return false
  const ends = await git(['rev-list', '--max-parents=0', `${base}..${tip}`], { cwd: dir })
  return ends.code === 0 && !ends.stdout.trim()
}

/** The work branch into `local`. Work that is not simply on top of the base gets all of both histories, to be told apart. */
export async function fetchWork(git: Git, dir: string, url: string, o: { branch: string; local: string; base: string; baseRef: string; want: string; signal: AbortSignal }): Promise<boolean> {
  if (o.want === o.base) return (await git(['update-ref', o.local, o.base], { cwd: dir })).code === 0
  const have = (await git(['rev-parse', '--verify', '--quiet', o.local], { cwd: dir })).stdout.trim()
  if (have === o.want && await reaches(git, dir, o.base, have)) return true
  const get = async (...more: string[]) => (await git(['fetch', '--quiet', '--no-tags', ...more], { cwd: dir, timeoutMs: CODE_TIMEOUT_MS, signal: o.signal })).code === 0
  const work = `+refs/heads/${o.branch}:${o.local}`
  if (!await get('--', url, work)) return false
  return await reaches(git, dir, o.base, o.local) || get(ALL_OF_IT, '--', url, work, `+${o.base}:${o.baseRef}`)
}

/** git's own object check over what the session added, and only that: an old repo's own old objects may fail it. */
export async function checkObjects(git: Git, dir: string, base: string, tip: string): Promise<boolean> {
  const tmp = await mkdtemp(join(dir, 'check-'))
  try {
    const packed = await git(['pack-objects', '--revs', '--quiet', join(tmp, 'p')], { cwd: dir, stdin: `${tip}\n^${base}\n`, timeoutMs: CODE_TIMEOUT_MS })
    return packed.code === 0 && (await git(['index-pack', '--fsck-objects', '-o', join(tmp, 'check.idx'), join(tmp, `p-${packed.stdout.trim()}.pack`)], { cwd: dir, timeoutMs: CODE_TIMEOUT_MS })).code === 0
  } finally { await rm(tmp, { recursive: true, force: true }) }
}

const sizeOf = async (dir: string): Promise<number> => {
  let n = 0
  // Files come and go while git runs: one that is gone counts nothing.
  for (const f of await readdir(dir, { recursive: true }).catch(() => [] as string[])) {
    const s = await lstat(join(dir, f)).catch(() => null)
    if (s?.isFile()) n += s.size
  }
  return n
}

/** Run a fetch, ending it once the copy has grown by more than `most` bytes. `grew`: by how much it did. */
export async function watchGrowth(dir: string, most: number, everyMs: number, fetch: (signal: AbortSignal) => Promise<boolean>): Promise<{ ok: boolean; grew: number; over: boolean }> {
  const before = await sizeOf(dir)
  const stop = new AbortController()
  let looking = false
  const timer = setInterval(() => {
    if (looking) return
    looking = true
    void sizeOf(dir).then(n => { if (n - before > most) stop.abort() }).finally(() => { looking = false })
  }, everyMs)
  try {
    const ok = await fetch(stop.signal)
    const grew = Math.max(0, await sizeOf(dir) - before)
    return { ok, grew, over: stop.signal.aborted || grew > most }
  } finally { clearInterval(timer) }
}

/** The text of one file of the status commit: a plain file, its size checked before it is read. null: it is not there. */
async function blob(git: Git, dir: string, tip: string, name: string, max: number): Promise<{ ok: true; text: string | null } | { ok: false; error: string }> {
  const ls = await git(['ls-tree', '-l', tip, '--', name], { cwd: dir, maxBytes: 4096 })
  if (ls.code !== 0) return { ok: false, error: 'the status branch cannot be read' }
  if (!ls.stdout.trim()) return { ok: true, text: null }
  const m = /^(\d{6}) (\w+) ([0-9a-f]{40}(?:[0-9a-f]{24})?) +(\d+|-)\t/.exec(ls.stdout)
  if (!m || m[1] !== '100644' || m[2] !== 'blob') return { ok: false, error: `${name} on the status branch is not a plain file` }
  if (Number(m[4]) > max) return { ok: false, error: `${name} on the status branch is over ${max / 1024} KB` }
  const r = await git(['cat-file', 'blob', m[3]!], { cwd: dir, maxBytes: max + 1 })
  return r.code === 0 ? { ok: true, text: r.stdout } : { ok: false, error: `${name} on the status branch cannot be read` }
}

/** What the status commit `tip` says. */
export async function readStatus(git: Git, dir: string, tip: string, job: string, start: number): Promise<{ ok: true; status: Status; report: string | null } | { ok: false; error: string }> {
  const state = await blob(git, dir, tip, 'state.json', STATE_MAX_BYTES)
  if (!state.ok) return state
  if (state.text === null) return { ok: false, error: 'the status branch has no state.json' }
  const parsed = parseState(state.text, job, start)
  if (!parsed.ok) return parsed
  const report = await blob(git, dir, tip, 'report.md', REPORT_MAX_BYTES)
  return report.ok ? { ok: true, status: parsed.status, report: report.text } : report
}
