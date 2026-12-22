// A made-up home with a Steward (`caretaker`) and an ordinary agent, behind the real gate and the real routes: one request at a
// time, as this computer, another computer, a device with no sign-in, or the owner's signed-in phone. Nothing listens.

import { afterAll } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from '../tmp.ts'
import { authDir, createSession, loadAuth, saveAuth } from '../../src/access/auth-store.ts'
import { createGate } from '../../src/access/gate.ts'
import type { HostVerifier } from '../../src/access/host-credential.ts'
import { appendMessage } from '../../src/chat/store.ts'
import { webRoute } from '../../src/commands/web-routes.ts'

const temps: string[] = []
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }) })

export type Mode = 'off' | 'watch' | 'on'
export type Who = 'here' | 'computer' | 'plain' | 'proxied' | 'owner-phone'
export const MODES: Mode[] = ['off', 'watch', 'on']
export const TAILNET = '100.64.0.9'
export const SECRET = 'only for the owner'

export async function setup(mode: Mode, o: { risks?: string[]; web?: Record<string, unknown> } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'syai-host-far-'))
  temps.push(home)
  mkdirSync(join(home, 'bots'))
  const declare = (name: string, extra = '') => {
    const dir = join(home, 'agents', `${name}-folder`)
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    writeFileSync(join(dir, 'CLAUDE.md'), `# ${name}\n`)
    writeFileSync(join(home, 'bots', `${name}.env`), `BOT_ID=bot_${name.padEnd(32, '0')}\nBOT_DIR=${dir}\nBOT_CMD=claude\n${extra}`)
  }
  declare('caretaker', 'BOT_ROLE=maintainer\nBOT_USERNAME=keeper\n')
  declare('helperbot')
  await appendMessage(home, 'caretaker', 'main', 'out', SECRET)
  await appendMessage(home, 'helperbot', 'main', 'out', 'hello from helperbot')
  const aDir = authDir(home)
  mkdirSync(aDir, { recursive: true })
  await saveAuth(aDir, { ...(await loadAuth(aDir)), pinHash: 'x', enforce: mode === 'on', ...(mode === 'watch' ? { watch: true } : {}), hosts: [{ name: 'demo-host', nodeId: 'n1', addedAt: 1, chat: true }] })
  const token = (await createSession(aDir, 'test phone', {}))!
  const verifyHost: HostVerifier = async ip => (ip === TAILNET ? { kind: 'listed', name: 'demo-host', aliases: [], chat: true } : { kind: 'unknown' })
  const gate = createGate({
    authDirPath: aDir, botsHome: home, peerAccess: { trustLoopback: true }, loginOnly: { cidrs: [] },
    verifyHost,
    tokenOf: r => /sya_session=([^;]+)/.exec(r.headers.get('cookie') ?? '')?.[1],
    logRefusal: () => {}, log: () => {}, loopbackRisks: async () => o.risks ?? [],
  })
  const web = webRoute({ seeyouraiHome: home, port: 4300, verifyHost, hasSession: async () => false, ...o.web } as never)
  /** One request, as the daemon answers it: the gate, then the routes. */
  const ask = async (who: Who, method: string, path: string, body?: unknown): Promise<{ status: number; text: string }> => {
    const headers: Record<string, string> = { host: who === 'here' ? 'localhost:4300' : '100.64.0.1:4300' }
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (who === 'computer') headers['x-seeyourai-call'] = 'host'
    if (who === 'proxied') headers['x-forwarded-for'] = TAILNET
    if (who === 'owner-phone') headers.cookie = `sya_session=${token}`
    const peer = who === 'here' || who === 'proxied' ? '127.0.0.1' : TAILNET
    const url = new URL(`http://${headers.host}${path}`)
    const req = new Request(url.href, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const g = await gate(req, url, peer)
    const res = 'response' in g ? g.response : (await web(req, { peerIp: peer, ...g })) ?? new Response('not found', { status: 404 })
    return { status: res.status, text: await res.text() }
  }
  return { home, ask }
}
