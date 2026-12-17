// A repo's `.seeyourai/job.json`: how to set it up before a job works in it, and how to serve a preview of it while the job
// runs. Pure: file text in, a typed result or a clear error out. Nothing reads the file or runs the command here.
//
//   { "setup": { "run": "bun install", "cache": { "key": ["bun.lock"], "paths": ["node_modules"] },
//                "hosts": ["registry.npmjs.org"], "timeout": "10m" },
//     "preview": { "run": "node serve.js" } }
//
// Either part may be left out, not both. The preview command serves on a Unix socket, PREVIEW_SOCKET, and never on a TCP port
// (macOS's sandbox cannot pin a TCP listener to loopback; see preview-sidecar.ts). `"listen": "socket"` may be written; a
// TCP form ("port") is refused with that reason.

import { validateAllowHosts } from './allow-hosts.ts'

export const MAX_JOB_JSON_BYTES = 8 * 1024
export const MAX_SETUP_RUN_CHARS = 1000
export const DEFAULT_SETUP_TIMEOUT_S = 15 * 60
export const MAX_SETUP_TIMEOUT_S = 30 * 60
const MAX_CACHE_ENTRIES = 20

/** The repo's preview server (preview-sidecar.ts): one command, serving on the Unix socket PREVIEW_SOCKET. */
export interface JobPreview {
  run: string
}

export interface JobSetup {
  run: string
  cache?: { key: string[]; paths: string[] }
  hosts: string[]
  timeoutSec: number
}

/** `setup` and `preview` are each null when the file leaves that part out (never both). */
export type JobSetupResult = { ok: true; setup: JobSetup | null; preview: JobPreview | null } | { ok: false; error: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function unknownKeys(o: Record<string, unknown>, known: string[], where: string): string | null {
  const bad = Object.keys(o).find(k => !known.includes(k))
  return bad === undefined ? null : `${where}: unknown key ${JSON.stringify(bad.slice(0, 40))} (allowed: ${known.join(', ')})`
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
    if (why) return { ok: false, error: `${where}: ${JSON.stringify(String(x).slice(0, 60))} ${why}` }
  }
  return { ok: true, list: v as string[] }
}

/** `90s`, `10m`, `1h`, or a bare number of seconds; capped at 30 minutes. */
function parseSetupTimeout(v: unknown): { ok: true; sec: number } | { ok: false; error: string } {
  const m = typeof v === 'string' ? /^(\d+)([smh]?)$/.exec(v.trim()) : null
  if (!m) return { ok: false, error: `setup.timeout: say e.g. "90s", "10m" or "1h", not ${JSON.stringify(typeof v === 'string' ? v.slice(0, 20) : v)}` }
  const sec = Number(m[1]) * (m[2] === 'h' ? 3600 : m[2] === 'm' ? 60 : 1)
  if (sec < 1) return { ok: false, error: 'setup.timeout must be at least 1 second' }
  if (sec > MAX_SETUP_TIMEOUT_S) return { ok: false, error: `setup.timeout is at most ${MAX_SETUP_TIMEOUT_S / 60} minutes, not ${JSON.stringify(v)}` }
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
  try { doc = JSON.parse(text) } catch (e) { return fail(`not valid JSON (${e instanceof Error ? e.message.slice(0, 80) : 'parse error'})`) }
  if (!isObj(doc)) return fail('must be a JSON object')
  const top = unknownKeys(doc, ['setup', 'preview'], 'top level')
  if (top) return fail(top)
  let preview: JobPreview | null = null
  if (doc.preview !== undefined) {
    const p = doc.preview
    if (!isObj(p)) return fail('"preview" must be an object with run (and listen)')
    const pk = unknownKeys(p, ['run', 'listen'], 'preview')
    if (pk) return fail(pk)
    const why = setupRunProblem(p.run)
    if (why) return fail(`preview.run ${why}`)
    if (p.listen === 'port') return fail('preview.listen "port" is not supported: a preview serves on a Unix socket (PREVIEW_SOCKET) only, because the macOS sandbox cannot pin a TCP listener to loopback')
    if (p.listen !== undefined && p.listen !== 'socket') return fail(`preview.listen is "socket" (the only form), not ${JSON.stringify(String(p.listen).slice(0, 20))}`)
    preview = { run: p.run as string }
  }
  if (doc.setup === undefined && preview) return { ok: true, setup: null, preview }
  const s = doc.setup
  if (!isObj(s)) return fail('"setup" is required and must be an object (or "preview" alone)')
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
    const t = parseSetupTimeout(s.timeout)
    if (!t.ok) return fail(t.error)
    timeoutSec = t.sec
  }
  return { ok: true, setup: { run: run as string, ...(cache ? { cache } : {}), hosts: hv.hosts, timeoutSec }, preview }
}
