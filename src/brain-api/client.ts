// The other end of the brain socket: what `seeyourai brain find|read|list-agents|get-agent` uses. It never falls back to doing
// the work itself: if the daemon cannot be reached or started, the answer is an error that says why.

import { BRAIN_MCP_NAME } from '../lib/core/brain-mcp.ts'
import { chatsNotHere } from './chats.ts'
import { BRAIN_WIRE_VERSION, NARROWING_CLAIMS, brainSocketPath, wireMajor, type Envelope } from './socket.ts'
import type { ApiError, Outcome } from './types.ts'

/** What starting the daemon came to (service/daemon-service.ts EnsureDaemonOutcome). */
export type EnsureOutcome = 'running' | 'started' | 'spawned-detached' | 'left-to-supervisor' | 'spawn-failed'

export interface BrainClientOpts {
  home: string
  /** The environment the call is made in: sent from it are the agent whose session this is (BOT_NAME), and the claims that take access away. */
  env: Readonly<Record<string, string | undefined>>
  /** Starts the daemon when it is down. */
  ensure: () => Promise<EnsureOutcome>
  /** How long to wait for the socket after starting the daemon (default 10 s). */
  waitMs?: number
  sleep?: (ms: number) => Promise<void>
  /** Replaces the transport (tests). */
  post?: (path: string, body: string) => Promise<{ status: number; text: string }>
}

const err = (code: string, message: string, next: string): Outcome => ({ ok: false, error: { code, message, next } })
const DOWN = new Set(['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE'])

class Down extends Error {}

/** The system refused the connection itself: a sandbox (Codex's, for the commands it runs), or another user's socket. */
const BLOCKED = /\b(EPERM|EACCES)\b/

/** What happened and what works instead. The older verbs read the files in their own process, so a sandbox does not stop them; they need the owner's link. */
function blocked(path: string, code: string, name: string, args: Record<string, unknown>, self: boolean): Outcome {
  const agent = typeof args.agent === 'string' && /^[\w.-]+$/.test(args.agent) ? args.agent : '<agent>'
  const older = self || args.kind !== 'note' ? ''
    : name === 'find' ? `, or run: seeyourai brain search ${agent} "a few words"`
      : name === 'read' ? `, or run: seeyourai brain read ${agent} <note>` : ''
  return err('blocked', `the system refused the connection to the daemon's brain socket (${path}, ${code}). This usually means the command runs inside a sandbox, such as the one Codex runs commands in; the daemon itself may be fine`,
    `use the ${name} tool of the ${BRAIN_MCP_NAME} MCP server, which runs outside the sandbox${older}. No such tool in this session? The agent gets it when it restarts; a linked folder when its owner links it again. In your own terminal this command works as it is`)
}

const defaultPost = async (path: string, body: string): Promise<{ status: number; text: string }> => {
  try {
    const res = await fetch('http://localhost/brain', { method: 'POST', body, headers: { 'content-type': 'application/json' }, unix: path, signal: AbortSignal.timeout(30_000) } as RequestInit)
    return { status: res.status, text: await res.text() }
  } catch (e) {
    const code = (e as { code?: string }).code ?? ''
    // Bun may hide the code in the message of a failed connect.
    if (DOWN.has(code) || /ENOENT|ECONNREFUSED|Unable to connect|ConnectionRefused|FailedToOpenSocket/i.test(`${code} ${(e as Error).message}`)) throw new Down(code || 'not reachable')
    throw e
  }
}

const parse = (status: number, text: string): Outcome => {
  let r: { v?: unknown; ok?: unknown; result?: unknown; error?: ApiError }
  try { r = JSON.parse(text) } catch { return err('bad_reply', `the daemon's brain socket answered ${status} with something that is not JSON`, 'restart the daemon: seeyourai daemon restart') }
  if (r.error?.code === 'version_mismatch') return { ok: false, error: r.error }
  if (wireMajor(r.v) !== wireMajor(BRAIN_WIRE_VERSION)) return err('version_mismatch', `the running daemon speaks brain wire ${String(r.v ?? '(none)').slice(0, 20)}, this seeyourai ${BRAIN_WIRE_VERSION}`, 'restart the daemon so it matches: seeyourai daemon restart')
  if (r.ok === true && r.result && typeof r.result === 'object') return { ok: true, result: r.result as never }
  if (r.ok === false && r.error) return { ok: false, error: r.error }
  return err('bad_reply', 'the daemon\'s brain socket sent a reply this seeyourai does not understand', 'restart the daemon: seeyourai daemon restart')
}

/** One brain function by name, through the daemon: started if it is down, an error value (with the reason) if that fails. */
export async function callBrain(name: string, args: Record<string, unknown>, o: BrainClientOpts): Promise<Outcome> {
  const no = args.kind === 'chat' ? chatsNotHere(o.env) : null
  if (no) return { ok: false, error: no }
  const path = brainSocketPath(o.home)
  const post = o.post ?? defaultPost
  const sleep = o.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  // A claim narrows only when it is on, as the brain link reads it: BOT_RESTRICTED is set at every launch, to '0' or '1'.
  const limits = NARROWING_CLAIMS.filter(k => (k === 'BOT_RESTRICTED' ? o.env[k] === '1' : !!o.env[k]))
  // Inside an agent's session its own brain is the default, and `as` says whose session it is: it needs no link for that brain.
  const asked = !args.agent && o.env.BOT_NAME && (name === 'find' || name === 'read') ? { ...args, agent: o.env.BOT_NAME } : args
  const envelope: Envelope = { v: BRAIN_WIRE_VERSION, fn: name, args: asked, ...(o.env.BOT_NAME ? { as: o.env.BOT_NAME } : {}), ...(limits.length ? { limits } : {}) }
  const body = JSON.stringify(envelope)
  const once = async (): Promise<Outcome | null> => {
    try {
      const r = await post(path, body)
      return parse(r.status, r.text)
    } catch (e) {
      if (e instanceof Down) return null
      const code = BLOCKED.exec(`${(e as { code?: string }).code ?? ''} ${e instanceof Error ? e.message : ''}`)?.[1]
      // Starting the daemon would not help, and could not be done from in there either.
      if (code) return blocked(path, code, name, asked, !!o.env.BOT_NAME && asked.agent === o.env.BOT_NAME)
      return err('unreachable', `the daemon's brain socket (${path}) failed: ${e instanceof Error ? e.message : String(e)}`, 'check the daemon: seeyourai daemon status')
    }
  }
  const first = await once()
  if (first) return first
  let how: EnsureOutcome
  try { how = await o.ensure() } catch (e) { return err('daemon_unavailable', `the daemon is not running and could not be started: ${e instanceof Error ? e.message : String(e)}`, 'start it: seeyourai daemon start') }
  if (how === 'left-to-supervisor') return err('daemon_unavailable', 'the daemon is not running, and its service manager owns starting it (no process was started)', 'start it: seeyourai daemon start')
  if (how === 'spawn-failed') return err('daemon_unavailable', 'the daemon is not running and starting it failed', 'start it yourself and read why: seeyourai dashboard')
  // 'running' with no socket: an older daemon, or one still coming up. Give it a moment, not the full wait.
  const budget = how === 'running' ? Math.min(3_000, o.waitMs ?? 10_000) : o.waitMs ?? 10_000
  for (let waited = 0; waited < budget; waited += 100) {
    await sleep(100)
    const r = await once()
    if (r) return r
  }
  return how === 'running'
    ? err('daemon_unavailable', `the daemon is running but has no brain socket (${path}): it is older than this seeyourai`, 'restart it: seeyourai daemon restart')
    : err('daemon_unavailable', `the daemon was started but its brain socket (${path}) did not appear within ${Math.round(budget / 1000)} s`, 'read why: seeyourai daemon status')
}
