// The brain functions on a PRIVATE local socket: <home>/run/brain.sock, in a folder only its owner can enter (0700), the
// socket itself 0600, so the kernel lets only the same user connect. It speaks HTTP (one POST /brain per call) because that
// gives framing, a size cap and the same Origin/Host refusals the other loopback listener uses. It is its own listener: the
// dashboard's TCP routes and /mcp never see these functions.
//
// Wire (v1): request { v, fn, args, as?, limits? } -> response { v, ok: true, result } | { v, ok: false, error: { code, message, next } }.
// There is no sign-in here: reaching the socket already means this computer and this user, who can read the brain's files anyway.
// `as` is the agent whose session is calling, in its own words: it reads its own brain with no link, private notes hidden. Anyone
// else, and an agent asking for another's brain, follows the brain link's rules. `limits` can only NARROW a caller (a job, a
// clone, a locked-down agent says so) and wins over `as`. A caller on another computer would need a real sign-in; none can connect.
//
// Only the read functions are served here. remember and learn stay in the calling process.

import { chmodSync, lstatSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { functionNamed, invoke } from './call.ts'
import type { ApiError, Caller, Outcome } from './types.ts'

/** The wire's MAJOR version: a client and a daemon that differ here do not talk. */
export const BRAIN_WIRE_VERSION = '1.0'
export const wireMajor = (v: unknown): string => (typeof v === 'string' ? v.split('.')[0] ?? '' : '')

/** The functions the socket serves: the reads. */
export const SOCKET_FUNCTIONS: readonly string[] = ['find', 'read', 'list_agents', 'get_agent']

/** The only environment claims a request may carry: each one removes access (see callerRefusal), none adds any. */
export const NARROWING_CLAIMS: readonly string[] = ['SEEYOURAI_JOB', 'SEEYOURAI_INSTANCE', 'BOT_RESTRICTED']

export const MAX_REQUEST_BYTES = 64 * 1024
/** macOS allows about 104 bytes in a socket path. */
const MAX_PATH_BYTES = 100

export const brainSocketPath = (home: string): string => join(home, 'run', 'brain.sock')

export interface Envelope { v: string; fn: string; args: Record<string, unknown>; as?: string; limits?: string[] }
export type Reply = { v: string; ok: true; result: unknown } | { v: string; ok: false; error: ApiError }

const fail = (code: string, message: string, next: string): Reply => ({ v: BRAIN_WIRE_VERSION, ok: false, error: { code, message, next } })
const asReply = (o: Outcome): Reply => ({ v: BRAIN_WIRE_VERSION, ...o })
const json = (r: Reply, status = 200): Response => new Response(JSON.stringify(r), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

/** The caller a request stands for: the agent it says it is (or a tool, when it names none), narrowed by its limits. */
export function callerFor(home: string, limits: readonly string[] | undefined, as?: string): Caller {
  const env: Record<string, string> = as ? { BOT_NAME: as } : {}
  for (const k of limits ?? []) if (NARROWING_CLAIMS.includes(k)) env[k] = '1'
  return { home, env }
}

/** The request handler, apart from the listener so it can be tried without a socket. */
export function brainSocketHandler(home: string): (req: Request) => Promise<Response> {
  return async req => {
    // A browser cannot open a Unix socket; these refusals stay as a second lock.
    if (req.headers.has('origin')) return json(fail('refused', 'a request with an Origin header is a web page; the brain socket is not for those', 'use the seeyourai command'), 403)
    const host = (req.headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '')
    if (host !== 'localhost') return json(fail('refused', 'the brain socket answers to Host: localhost only', 'use the seeyourai command'), 403)
    const url = new URL(req.url)
    if (url.pathname !== '/brain') return json(fail('not_found', 'no such route', 'POST /brain'), 404)
    if (req.method !== 'POST') return json(fail('bad_request', 'POST only', 'POST /brain'), 405)
    const len = Number(req.headers.get('content-length') ?? '0')
    if (len > MAX_REQUEST_BYTES) return json(fail('too_big', `a request is at most ${MAX_REQUEST_BYTES} bytes`, 'ask for less'), 413)
    const body = await req.text()
    if (body.length > MAX_REQUEST_BYTES) return json(fail('too_big', `a request is at most ${MAX_REQUEST_BYTES} bytes`, 'ask for less'), 413)
    let env: Partial<Envelope>
    try { env = JSON.parse(body) as Partial<Envelope> } catch { return json(fail('bad_request', 'the request is not JSON', 'send { v, fn, args }'), 400) }
    if (typeof env !== 'object' || env === null || Array.isArray(env)) return json(fail('bad_request', 'the request must be an object', 'send { v, fn, args }'), 400)
    if (wireMajor(env.v) !== wireMajor(BRAIN_WIRE_VERSION)) {
      return json(fail('version_mismatch', `this daemon speaks brain wire ${BRAIN_WIRE_VERSION}, the caller ${String(env.v ?? '(none)').slice(0, 20)}`, 'restart the daemon so it matches this seeyourai: seeyourai daemon restart'), 409)
    }
    if (typeof env.fn !== 'string') return json(fail('bad_request', 'fn is needed', 'send { v, fn, args }'), 400)
    const args = env.args ?? {}
    if (typeof args !== 'object' || args === null || Array.isArray(args)) return json(fail('bad_request', 'args must be an object', 'send { v, fn, args }'), 400)
    if (env.as !== undefined && typeof env.as !== 'string') return json(fail('bad_request', 'as must be an agent name', 'send { v, fn, args }'), 400)
    if (env.limits !== undefined && (!Array.isArray(env.limits) || env.limits.some(x => typeof x !== 'string'))) return json(fail('bad_request', 'limits must be a list of names', 'send { v, fn, args }'), 400)
    if (!SOCKET_FUNCTIONS.includes(env.fn)) {
      return json(functionNamed(env.fn)
        ? fail('not_on_socket', `'${env.fn}' is not served over the brain socket`, `the socket serves: ${SOCKET_FUNCTIONS.join(', ')}`)
        : fail('no_function', `no brain function '${env.fn.slice(0, 40)}'`, `the socket serves: ${SOCKET_FUNCTIONS.join(', ')}`), 200)
    }
    return json(asReply(await invoke(env.fn, args as Record<string, unknown>, callerFor(home, env.limits, env.as))))
  }
}

export interface BrainSocket { path: string; stop: () => void }

/**
 * Start serving. The folder is made 0700 and the socket is bound under a name of its own, set to 0600, then renamed over
 * brain.sock in one step: no moment where another user could reach it, and a stale file is simply replaced. Call this only
 * AFTER the dashboard's port is bound (that bind is the lock that keeps two daemons from sharing a home).
 * Returns null (and says why through `log`) rather than serving with wrong modes or a path too long to bind.
 */
export function startBrainSocket(opts: { home: string; log?: (line: string) => void }): BrainSocket | null {
  const log = opts.log ?? ((l: string) => process.stderr.write(`brain-socket: ${l}\n`))
  const dir = join(opts.home, 'run')
  const path = brainSocketPath(opts.home)
  const tmp = `${path}.${process.pid}`
  if (Buffer.byteLength(tmp) > MAX_PATH_BYTES) { log(`the path ${tmp} is too long for a socket: the brain socket is OFF (use a shorter SEEYOURAI_HOME)`); return null }
  let server: ReturnType<typeof Bun.serve> | undefined
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    // A link in its place could point the socket anywhere: only a real folder is used.
    if (!lstatSync(dir).isDirectory()) throw new Error(`${dir} is a link or not a folder`)
    chmodSync(dir, 0o700)
    const d = statSync(dir)
    if (typeof process.getuid === 'function' && d.uid !== process.getuid()) throw new Error(`${dir} belongs to another user`)
    rmSync(tmp, { force: true })
    server = Bun.serve({ unix: tmp, maxRequestBodySize: MAX_REQUEST_BYTES, fetch: brainSocketHandler(opts.home) })
    chmodSync(tmp, 0o600)
    const dm = statSync(dir).mode & 0o777
    const sm = statSync(tmp).mode & 0o777
    if (dm !== 0o700 || sm !== 0o600) throw new Error(`wrong modes (folder ${dm.toString(8)}, socket ${sm.toString(8)}): refusing to serve`)
    renameSync(tmp, path)
  } catch (err) {
    server?.stop(true)
    rmSync(tmp, { force: true })
    log(`could NOT serve ${path}: the brain socket is OFF: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
  const ino = statSync(path).ino
  log(`serving the brain functions on ${path} (this user only)`)
  return {
    path,
    stop: () => {
      server!.stop(true)
      // Remove the file only if it is still ours: a newer daemon may have replaced it.
      try { if (statSync(path).ino === ino) rmSync(path, { force: true }) } catch { /* already gone */ }
    },
  }
}
