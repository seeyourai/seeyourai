// Asking this account's own dashboard to do or see something. On macOS it runs in the
// login session, where the login keychain is open; an SSH session is not. Never asked
// of another account's dashboard. null = it could not be asked (none, older, or it
// wants a sign-in).

import { daemonOwner, type DaemonOwner } from '../lib/access/daemon-proof.ts'
import type { MachineCheck } from './machine-check.ts'

export interface AskDeps {
  owner?: (port: number, home: string) => Promise<DaemonOwner>
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  sleep?: (ms: number) => Promise<void>
}

/** Started over SSH, as opposed to at the machine or by its service. */
export const overSsh = (env: Record<string, string | undefined>): boolean => Boolean(env.SSH_CONNECTION || env.SSH_TTY)

async function ask(port: number, home: string, path: string, d: AskDeps, init: RequestInit = {}): Promise<{ status: number; body: Record<string, unknown> } | null> {
  // A dashboard too busy to answer at once is not waited for: the caller does it itself.
  if ((await (d.owner ?? ((p: number, h: string) => daemonOwner(p, h, 700, 0)))(port, home)) !== 'ours') return null
  try {
    const res = await (d.fetch ?? fetch)(`http://localhost:${port}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init })
    const body: unknown = await res.json()
    return body && typeof body === 'object' ? { status: res.status, body: body as Record<string, unknown> } : null
  } catch {
    return null
  }
}

export async function daemonMachine(port: number, home: string, d: AskDeps = {}): Promise<MachineCheck[] | null> {
  const r = await ask(port, home, '/api/machine', d)
  return r?.status === 200 && Array.isArray(r.body.checks) ? (r.body.checks as MachineCheck[]) : null
}

/** What the dashboard did to start it. Throws its reason when it tried and could not. */
export async function daemonStart(port: number, home: string, bot: string, d: AskDeps = {}): Promise<string[] | null> {
  const path = `/api/bot/${encodeURIComponent(bot)}`
  const r = await ask(port, home, `${path}/start`, d, { method: 'POST' })
  if (!r) return null
  if (r.status === 200 && Array.isArray(r.body.did)) return r.body.did as string[]
  if (r.status === 202) {
    for (let i = 0; i < 60; i++) {
      await (d.sleep ?? ((ms: number) => new Promise<void>(done => setTimeout(done, ms))))(1000)
      const job = (await ask(port, home, `${path}/state`, d))?.body.job as { what: string; running: boolean; result?: { did: string[] }; failed?: { error?: string } } | undefined
      if (!job || job.running) continue
      if (job.failed) throw new Error(`the dashboard could not start it: ${job.failed.error}`)
      return job.result?.did ?? []
    }
    throw new Error('the dashboard was asked to start it and has not answered for a minute')
  }
  if (r.status === 409 || r.status === 500) throw new Error(`the dashboard could not start it: ${String(r.body.error)}`)
  return null
}

/** A Host's proposed settings change (commands/maintainer-routes.ts): the dashboard's answer, or null when it could not be asked. */
export async function daemonPropose(port: number, home: string, body: Record<string, unknown>, d: AskDeps = {}, route: 'propose' | 'do' = 'propose'): Promise<{ status: number; body: Record<string, unknown> } | null> {
  return ask(port, home, `/api/maintainer/${route}`, d, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}
