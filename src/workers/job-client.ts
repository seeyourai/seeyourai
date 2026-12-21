// The calls the job commands make to this home's own daemon on loopback: the dependencies, the one client, the flag reader, the Stop that ends a command with a line.

import { busyDaemon, callBroke, type DaemonOwner, daemonOwner } from '../access/index.ts'
import { type Job } from './job-store.ts'
import { type RemoteFetch } from './job-bundle.ts'

export interface JobCliDeps {
  home: string
  port: number
  env: Record<string, string | undefined>
  cwd: string
  write: (s: string) => void
  /** Where an error line goes (default: `write`). The command passes stderr, so a caller that reads only stderr still sees why. */
  writeErr?: (s: string) => void
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  owner?: (port: number, home: string) => Promise<DaemonOwner>
  /** A job on this computer is the owner's hand only (a bot or a plain loopback call is refused): create it as the owner signed in at the terminal. */
  createAsOwner?: (body: object) => Promise<{ ok: true; job: Job } | { ok: false; error: string }>
  /** The owner's hand: a call made as the owner signed in at this terminal. Steering, answering and cancelling with no agent identity (a person at the terminal) go through it. */
  asOwnerCall?: (what: string, path: string, body: object) => Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; error: string }>
  /** The time zone times are shown in (default: this computer's). */
  tz?: string
  /** The clock, for the time a running job has taken (default: Date.now). */
  now?: () => number
  /** Seconds each long poll waits (default 25; tests less). */
  waitS?: number
  /** Registers what an attached `job run` does on Ctrl-C (SIGINT); returns the way to unregister. Default: the process's own SIGINT. Tests call the handler themselves. */
  onInterrupt?: (handler: () => void) => () => void
  /** `job fetch`: how a checkout that is behind is brought up to date once before giving up (default: git fetch from its own remote). */
  remoteFetch?: RemoteFetch
}

export const processInterrupt = (handler: () => void): (() => void) => { process.on('SIGINT', handler); return () => { process.off('SIGINT', handler) } }

export class Stop extends Error {
  constructor(msg: string, readonly code = 1) { super(msg) }
}

/** `30m`, `2h`, `90s`, `90` (seconds). */
export function parseTimeout(s: string, flag = '--timeout'): number {
  const m = /^(\d+)([smh]?)$/.exec(s.trim())
  if (!m) throw new Stop(`${flag}: say e.g. 30m, 2h or 90s, not ${JSON.stringify(s)}`)
  return Number(m[1]) * (m[2] === 'h' ? 3600 : m[2] === 'm' ? 60 : 1)
}

export function flags(args: string[], values: string[], bools: string[]): { pos: string[]; v: Record<string, string>; b: Set<string> } {
  const out = { pos: [] as string[], v: {} as Record<string, string>, b: new Set<string>() }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (!a.startsWith('--')) { out.pos.push(a); continue }
    const name = a.slice(2)
    if (bools.includes(name)) { out.b.add(name); continue }
    if (!values.includes(name)) throw new Stop(`unknown arg '${a}'`)
    const val = args[++i]
    if (val === undefined) throw new Stop(`${a} needs a value`)
    out.v[name] = val
  }
  return out
}

export type Api = (method: string, path: string, body?: unknown) => Promise<Record<string, unknown>>

/** Calls to this home's own daemon on loopback; refuses another home's, and never starts one. */
export async function client(d: JobCliDeps): Promise<Api> {
  const owner = await (d.owner ?? daemonOwner)(d.port, d.home)
  if (owner !== 'ours') {
    throw new Stop(owner === 'none'
      ? `the dashboard of this home is not running on port ${d.port}; jobs go through it (seeyourai daemon start)`
      : owner === 'busy' ? busyDaemon(d.port)
      : `the dashboard on port ${d.port} is not this home's (${d.home}); set SEEYOURAI_PORT to this home's port`)
  }
  const f = d.fetch ?? fetch
  return async (method, path, body) => {
    const res = await f(`http://127.0.0.1:${d.port}${path}`, {
      method, redirect: 'manual',
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }).catch((e: unknown) => { throw new Stop(callBroke(d.port, method, path, e)) })
    const b = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok || !b) throw new Stop(String(b?.error ?? `the dashboard answered ${res.status}`))
    return b
  }
}
