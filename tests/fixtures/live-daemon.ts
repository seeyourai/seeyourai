// A real daemon for tests that dial it: both listeners (HTTP, and HTTPS with a throwaway
// certificate), a PIN and optionally a password, two bots with mailboxes, and a host
// verdict the test can set. Used by pin-signin.test.ts and mail-origin.test.ts.

import { spyOn } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authPin, authRequire, authSetPassword } from '../../src/commands/auth.ts'
import { startDaemon, type DaemonOpts } from '../../src/commands/daemon.ts'
import type { HostVerdict } from '../../src/lib/access/host-credential.ts'

export const PIN = '482913'
export const PW = 'correct horse battery'
export const DEVICE = { peerAccess: { allowAny: true, trustLoopback: false } }

export type H = { http: string; https: string; ws: string; home: string; logs: string[]; verdict: { v: HostVerdict } }
export type O = Partial<DaemonOpts> & { pin?: boolean; password?: boolean; mode?: 'on' | 'watch' }

export async function withDaemon(o: O, fn: (h: H) => Promise<void>) {
  const { pin = true, password = false, mode, ...daemon } = o
  const home = await mkdtemp(join(tmpdir(), 'bh-pin-'))
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') })
  const tlsPort = probe.port!
  probe.stop(true)
  for (const d of ['tls', 'bots', 'bot/memory', 'mail/alphabot/inbox', 'mail/alphabot/seen', 'mail/betabot/inbox', 'mail/betabot/seen']) await mkdir(join(home, d), { recursive: true })
  await writeFile(join(home, 'bots', 'alphabot.env'), `BOT_DIR=${join(home, 'bot')}\nBOT_CMD=true\n`)
  await writeFile(join(home, 'bots', 'betabot.env'), `BOT_DIR=${join(home, 'bot')}\nBOT_CMD=true\n`)
  const r = Bun.spawnSync(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
    '-keyout', join(home, 'tls', 'key.pem'), '-out', join(home, 'tls', 'cert.pem')], { stdout: 'ignore', stderr: 'ignore' })
  if (r.exitCode !== 0) throw new Error('openssl failed')
  const deps = { seeyouraiHome: home }
  if (pin) await authPin(PIN, deps)
  if (password) await authSetPassword(PW, deps)
  if (mode) await authRequire(mode, deps)
  const prev = process.env.SEEYOURAI_TLS_PORT
  process.env.SEEYOURAI_TLS_PORT = String(tlsPort)
  const logs: string[] = []
  const err = spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) })
  const write = spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => { logs.push(String(c)); return true }) as typeof process.stderr.write)
  const verdict: { v: HostVerdict } = { v: { kind: 'unknown' } }
  let s: Awaited<ReturnType<typeof startDaemon>>
  try {
    s = await startDaemon({
      port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, appApiPort: null, ownerName: null, remotePeers: async () => [], verifyHost: async () => verdict.v,
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      ...daemon,
    } as DaemonOpts)
  } finally {
    if (prev === undefined) delete process.env.SEEYOURAI_TLS_PORT
    else process.env.SEEYOURAI_TLS_PORT = prev
  }
  try {
    await fn({ http: `http://127.0.0.1:${s.port}`, https: `https://127.0.0.1:${tlsPort}`, ws: `ws://127.0.0.1:${s.port}`, home, logs, verdict })
  } finally {
    err.mockRestore()
    write.mockRestore()
    s.stop()
    await rm(home, { recursive: true, force: true })
  }
}

export const get = (url: string, init: RequestInit = {}) =>
  fetch(url, { redirect: 'manual', tls: { rejectUnauthorized: false }, signal: AbortSignal.timeout(20_000), ...init } as RequestInit)
export const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  get(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
export const said = async (r: Response): Promise<string> => ((await r.json()) as { error: string }).error
export const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0]!
export const signIn = async (base: string) => ({ cookie: cookieOf(await post(`${base}/auth/pin`, { pin: PIN })) })
