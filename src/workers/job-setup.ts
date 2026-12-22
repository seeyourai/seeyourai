// A repo's `.seeyourai/job.json`: how to set it up before a job works in it. Pure: file text in, a typed
// result or a clear error out. Nothing reads the file or runs the command here.
//
//   { "setup": { "run": "bun install", "cache": { "key": ["bun.lock"], "paths": ["node_modules"] },
//                "hosts": ["registry.npmjs.org"], "timeout": "10m" },
//     "check": { "run": "node test/e2e.mjs", "timeout": "5m" } }
//
// `setup` runs before the agent (setup-phase.ts); `check` runs when the agent asks for it (check-phase.ts). At least one is there.

import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { validateAllowHosts } from './allow-hosts.ts'

export const MAX_JOB_JSON_BYTES = 8 * 1024
export const MAX_SETUP_RUN_CHARS = 1000
export const DEFAULT_SETUP_TIMEOUT_S = 15 * 60
export const MAX_SETUP_TIMEOUT_S = 30 * 60
export const DEFAULT_CHECK_TIMEOUT_S = 5 * 60
export const MAX_CHECK_TIMEOUT_S = 15 * 60
const MAX_CACHE_ENTRIES = 20

export interface JobSetup {
  run: string
  cache?: { key: string[]; paths: string[] }
  hosts: string[]
  timeoutSec: number
}

/** The repo's own check: one command with its own local servers and a browser, run by the worker when the agent asks. */
export interface JobCheck { run: string; timeoutSec: number }

export type JobSetupResult = { ok: true; setup?: JobSetup; check?: JobCheck } | { ok: false; error: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function unknownKeys(o: Record<string, unknown>, known: string[], where: string): string | null {
  const bad = Object.keys(o).find(k => !known.includes(k))
  return bad === undefined ? null : `${where}: unknown key ${JSON.stringify(maskSecrets(bad).slice(0, 40))} (allowed: ${known.join(', ')})`
}

/** A relative path inside the repo: not absolute, no `..`, no NUL or backslash, not empty. */
function relativePathProblem(p: unknown): string | null {
  if (typeof p !== 'string' || p.trim() === '') return 'must be a non-empty string'
  if (p.length > 200) return 'is too long'
  if (/[\0\\]/.test(p)) return 'has a character a path may not have'
  if (p.startsWith('/') || p.startsWith('~') || /^[A-Za-z]:/.test(p)) return 'must be relative to the repo, not absolute'
  if (p.split('/').includes('..')) return "must not contain '..'"
  return null
}

function stringList(v: unknown, where: string): { ok: true; list: string[] } | { ok: false; error: string } {
  if (!Array.isArray(v) || v.length === 0) return { ok: false, error: `${where} must be a non-empty list` }
  if (v.length > MAX_CACHE_ENTRIES) return { ok: false, error: `${where}: at most ${MAX_CACHE_ENTRIES} entries` }
  for (const x of v) {
    const why = relativePathProblem(x)
    if (why) return { ok: false, error: `${where}: ${JSON.stringify(maskSecrets(String(x)).slice(0, 60))} ${why}` }
  }
  return { ok: true, list: v as string[] }
}

/** `90s`, `10m`, `1h`, or a bare number of seconds; at most `max` seconds. */
function parseTimeout(v: unknown, where: string, max: number): { ok: true; sec: number } | { ok: false; error: string } {
  const m = typeof v === 'string' ? /^(\d+)([smh]?)$/.exec(v.trim()) : null
  if (!m) return { ok: false, error: `${where}: say e.g. "90s", "10m" or "1h", not ${JSON.stringify(typeof v === 'string' ? maskSecrets(v).slice(0, 20) : v)}` }
  const sec = Number(m[1]) * (m[2] === 'h' ? 3600 : m[2] === 'm' ? 60 : 1)
  if (sec < 1) return { ok: false, error: `${where} must be at least 1 second` }
  if (sec > max) return { ok: false, error: `${where} is at most ${max / 60} minutes, not ${JSON.stringify(v)}` }
  return { ok: true, sec }
}

/** Why this is not an acceptable setup command (`setup.run`, or the owner's `job run --setup`), or null. */
export function setupRunProblem(run: unknown): string | null {
  if (typeof run !== 'string' || run.trim() === '') return 'is required: a non-empty command'
  if (/[\r\n\0]/.test(run)) return 'must be a single line'
  if (run.length > MAX_SETUP_RUN_CHARS) return `is longer than ${MAX_SETUP_RUN_CHARS} characters`
  return null
}

/** Parse the text of `.seeyourai/job.json`. */
export function parseJobSetup(text: string): JobSetupResult {
  const fail = (error: string): JobSetupResult => ({ ok: false, error: `.seeyourai/job.json: ${error}` })
  if (typeof text !== 'string') return fail('not text')
  if (Buffer.byteLength(text, 'utf8') > MAX_JOB_JSON_BYTES) return fail(`larger than ${MAX_JOB_JSON_BYTES / 1024} KB`)
  let doc: unknown
  try { doc = JSON.parse(text) } catch (e) { return fail(`not valid JSON (${e instanceof Error ? maskSecrets(e.message).slice(0, 80) : 'parse error'})`) }
  if (!isObj(doc)) return fail('must be a JSON object')
  const top = unknownKeys(doc, ['setup', 'check'], 'top level')
  if (top) return fail(top)
  let check: JobCheck | undefined
  if (doc.check !== undefined) {
    const c = doc.check
    if (!isObj(c)) return fail('"check" must be an object')
    const ck = unknownKeys(c, ['run', 'timeout'], 'check')
    if (ck) return fail(ck)
    const why = setupRunProblem(c.run)
    if (why) return fail(`check.run ${why}`)
    let timeoutSec = DEFAULT_CHECK_TIMEOUT_S
    if (c.timeout !== undefined) {
      const t = parseTimeout(c.timeout, 'check.timeout', MAX_CHECK_TIMEOUT_S)
      if (!t.ok) return fail(t.error)
      timeoutSec = t.sec
    }
    check = { run: c.run as string, timeoutSec }
    if (doc.setup === undefined) return { ok: true, check }
  }
  const s = doc.setup
  if (!isObj(s)) return fail('"setup" is required (or a "check") and must be an object')
  const sk = unknownKeys(s, ['run', 'cache', 'hosts', 'timeout'], 'setup')
  if (sk) return fail(sk)

  const run = s.run
  const runWhy = setupRunProblem(run)
  if (runWhy) return fail(`setup.run ${runWhy}`)

  let cache: JobSetup['cache']
  if (s.cache !== undefined) {
    if (!isObj(s.cache)) return fail('setup.cache must be an object with key and paths')
    const ck = unknownKeys(s.cache, ['key', 'paths'], 'setup.cache')
    if (ck) return fail(ck)
    const key = stringList(s.cache.key, 'setup.cache.key')
    if (!key.ok) return fail(key.error)
    const paths = stringList(s.cache.paths, 'setup.cache.paths')
    if (!paths.ok) return fail(paths.error)
    cache = { key: key.list, paths: paths.list }
  }

  const hv = validateAllowHosts(s.hosts)
  if (!hv.ok) return fail(`setup.hosts: ${hv.error}`)

  let timeoutSec = DEFAULT_SETUP_TIMEOUT_S
  if (s.timeout !== undefined) {
    const t = parseTimeout(s.timeout, 'setup.timeout', MAX_SETUP_TIMEOUT_S)
    if (!t.ok) return fail(t.error)
    timeoutSec = t.sec
  }
  return { ok: true, setup: { run: run as string, ...(cache ? { cache } : {}), hosts: hv.hosts, timeoutSec }, ...(check ? { check } : {}) }
}
