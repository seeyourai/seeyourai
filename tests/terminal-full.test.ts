// The full terminal, end to end: a real daemon, a real socket, and a real tmux server of the
// test's own (TMUX_TMPDIR; the preload strips $TMUX, which would win over it). Who may open
// one, that what is typed runs, that the switch and a revoke end it, and that ending it never
// ends the bot's session.

import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { hasSession, newSession } from '../src/lib/system/tmux.ts'
import { killTestServer } from './tmux-sandbox.ts'
import { mkdtempSync } from './tmp'
import { DEVICE, get, post, signIn, withDaemon, type H } from './fixtures/live-daemon.ts'
import type { InstanceService } from '../src/commands/instances.ts'
import type { Instance } from '../src/lib/jobs/instance.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe, afterAll, beforeAll } = needs('listen', 'tmux')

const hasTmux = Bun.which('tmux') !== null
const sockDir = mkdtempSync('/tmp/bht-term-')
const before = process.env.TMUX_TMPDIR
beforeAll(async () => {
  if (process.env.TMUX) throw new Error('not isolated from the live tmux server')
  process.env.TMUX_TMPDIR = sockDir
  if (hasTmux) expect(await newSession('alphabot', { cwd: '/', command: ['sh'] })).toBe(true)
  if (hasTmux) expect(await newSession('alphabot--i-0123abcd', { cwd: '/', command: ['sh'] })).toBe(true)
})
afterAll(async () => {
  await killTestServer(sockDir)
  if (before === undefined) delete process.env.TMUX_TMPDIR
  else process.env.TMUX_TMPDIR = before
})

const OPTS = { ...DEVICE, hasSession, socketSweepMs: 50 }
const origin = (h: H) => ({ origin: h.http })

type Dialed = { ws: WebSocket; closed: Promise<number>; until: (re: RegExp) => Promise<string> }
/** Open a socket: resolves when open, rejects with the refusal's status when the upgrade is refused. */
const dial = (url: string, headers: Record<string, string>) => new Promise<Dialed>((ready, fail) => {
  const ws = new WebSocket(url, { headers } as unknown as string[])
  ws.binaryType = 'arraybuffer'
  let text = ''
  const waiters: Array<() => void> = []
  ws.onmessage = e => {
    text += typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data as ArrayBuffer)
    for (const w of waiters.splice(0)) w()
  }
  const closed = new Promise<number>(done => { ws.onclose = e => { done(e.code); for (const w of waiters.splice(0)) w() } })
  /** Resolves when what came in matches: woken by each frame, never polled. */
  const until = async (re: RegExp) => {
    while (!re.test(text)) {
      if (ws.readyState === WebSocket.CLOSED) throw new Error(`closed before ${re}: ${JSON.stringify(text.slice(-300))}`)
      await new Promise<void>(w => waiters.push(w))
    }
    return text
  }
  ws.onopen = () => ready({ ws, closed, until })
  ws.onerror = () => fail(new Error('refused'))
})
const TERM = (h: H, bot = 'alphabot') => `${h.ws}/ws/terminal/${bot}?cols=100&rows=30`
const send = (d: Dialed, keys: string) => d.ws.send(JSON.stringify({ t: 'in', d: keys }))
/** The page's "Start typing" / "Stop typing". */
const typing = (d: Dialed, on = true) => d.ws.send(JSON.stringify({ t: 'interactive', on }))

/** This browser's own session handle, from the devices page's data. */
const mine = async (h: H, c: { cookie: string }) => ((await (await get(`${h.http}/api/devices`, { headers: c })).json()) as { mine: string }).mine
const setTerminal = (h: H, c: { cookie: string }, id: string, on: boolean) => post(`${h.http}/api/devices/capability`, { id, name: 'terminal', on }, c)

describe.if(hasTmux)('the full terminal', () => {
  test('a signed-in device types, reads back what ran, and closing leaves the bot running', async () => {
    await withDaemon({ mode: 'on', ...OPTS }, async h => {
      const c = await signIn(h.http)
      const t = await dial(TERM(h), { ...c, ...origin(h) })
      typing(t)
      // Arithmetic, so the match is what the shell RAN, not the echo of what was typed.
      send(t, 'echo te$((40+2))st\r')
      expect(await t.until(/te42st/)).toContain('te42st')
      t.ws.close()
      await t.closed
      expect(await hasSession('alphabot')).toBe(true)
      expect(h.logs.join('\n')).toMatch(/TERMINAL OPENED alphabot for .*\[s-/)
    })
  }, 30_000)

  test('it opens view only: keys are dropped until the page says "Start typing", and again after "Stop typing"', async () => {
    await withDaemon({ mode: 'on', ...OPTS }, async h => {
      const c = await signIn(h.http)
      const t = await dial(TERM(h), { ...c, ...origin(h) })
      // Frames are handled in order, so once the later line has run, the earlier one had its chance.
      send(t, 'echo vi$((3+3))ew\r')
      typing(t)
      send(t, 'echo ty$((4+4))pe\r')
      await t.until(/ty8pe/)
      typing(t, false)
      send(t, 'echo lo$((5+5))ck\r')
      typing(t)
      send(t, 'echo ag$((5+6))ain\r')
      const text = await t.until(/ag11ain/)
      expect(text).not.toContain('vi6ew')
      expect(text).not.toContain('lo10ck')
      t.ws.close()
      expect(h.logs.join('\n')).toMatch(/TERMINAL alphabot TYPING ON for /)
      expect(h.logs.join('\n')).toMatch(/TERMINAL alphabot VIEW ONLY for /)
    })
  }, 30_000)

  test('refused: no session, no Origin, another site, an unknown bot', async () => {
    await withDaemon({ mode: 'on', ...OPTS }, async h => {
      await expect(dial(TERM(h), origin(h))).rejects.toThrow('refused')
      const c = await signIn(h.http)
      await expect(dial(TERM(h), c)).rejects.toThrow('refused')
      await expect(dial(TERM(h), { ...c, origin: 'http://evil.example' })).rejects.toThrow('refused')
      await expect(dial(TERM(h, 'nosuchbot'), { ...c, ...origin(h) })).rejects.toThrow('refused')
      // The same answers over plain HTTP, where the reason can be read.
      const up = { upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-version': '13', 'sec-websocket-key': btoa('sixteen byte key') }
      expect((await get(TERM(h).replace('ws:', 'http:'), { headers: { ...up, ...c } })).status).toBe(403)
      expect((await get(TERM(h, 'nosuchbot').replace('ws:', 'http:'), { headers: { ...up, ...c, ...origin(h) } })).status).toBe(404)
      expect(h.logs.join('\n')).toMatch(/TERMINAL REFUSED alphabot .*not opened by a page of this dashboard/)
    })
  }, 30_000)

  test('a device with Terminal off is refused, and turning it off closes what it has open', async () => {
    await withDaemon({ mode: 'on', ...OPTS }, async h => {
      const owner = await signIn(h.http)
      const other = await signIn(h.http)
      const id = await mine(h, other)
      const t = await dial(TERM(h), { ...other, ...origin(h) })
      typing(t)
      send(t, 'echo o$((1+1))k\r')
      await t.until(/o2k/)
      expect((await setTerminal(h, owner, id, false)).status).toBe(200)
      expect(await t.closed).toBe(4403)
      expect(await hasSession('alphabot')).toBe(true)
      await expect(dial(TERM(h), { ...other, ...origin(h) })).rejects.toThrow('refused')
      const access = await (await get(`${h.http}/api/terminal-access`, { headers: other })).json()
      expect(access).toMatchObject({ allowed: false, reason: 'device-off' })
      // The owner's own browser is untouched, and on again it opens.
      expect(await (await get(`${h.http}/api/terminal-access`, { headers: owner })).json()).toEqual({ allowed: true })
      expect((await setTerminal(h, owner, id, true)).status).toBe(200)
      const again = await dial(TERM(h), { ...other, ...origin(h) })
      again.ws.close()
      expect(h.logs.join('\n')).toMatch(/DEVICE CAPABILITY terminal OFF for session s-/)
    })
  }, 30_000)

  test('revoking the session closes its terminal', async () => {
    await withDaemon({ mode: 'on', ...OPTS }, async h => {
      const owner = await signIn(h.http)
      const other = await signIn(h.http)
      const id = await mine(h, other)
      const t = await dial(TERM(h), { ...other, ...origin(h) })
      expect((await post(`${h.http}/api/devices/revoke`, { id }, owner)).status).toBe(200)
      expect([4401, 4403]).toContain(await t.closed)
      expect(await hasSession('alphabot')).toBe(true)
    })
  }, 30_000)

  test('sign-in off: available, as the line view always was', async () => {
    await withDaemon({ ...OPTS }, async h => {
      expect(await (await get(`${h.http}/api/terminal-access`)).json()).toEqual({ allowed: true })
      const t = await dial(TERM(h), origin(h))
      typing(t)
      send(t, 'echo of$((2+2))f\r')
      await t.until(/of4f/)
      t.ws.close()
    })
  }, 30_000)
})

// A clone's Terminal tab offers the same full terminal: /ws/terminal/<clone id>, the clone's own tmux session, asked the same terminal-access question.
const clone = (id: string, more: Partial<Instance> = {}) => ({ id, agent: 'alphabot', session: `alphabot--${id}`, state: 'running', ...more }) as Instance
const CLONES: Record<string, Instance> = {
  'i-0123abcd': clone('i-0123abcd'),
  'i-0000eeee': clone('i-0000eeee', { state: 'ended' }),
  'i-0000ffff': clone('i-0000ffff', { remote: { worker: 'demo-linux', job: 'j-1', after: 0 } }),
}
const fakeInstances = { get: async (id: string) => CLONES[id] ?? null, list: async () => [], tick: async () => {} } as unknown as InstanceService
const CLONE_OPTS = { ...OPTS, instances: fakeInstances, instanceTickMs: 0 }

describe.if(hasTmux)('a clone\'s full terminal', () => {
  test('a signed-in device opens it view only, types after "Start typing", and closing leaves the clone running', async () => {
    await withDaemon({ mode: 'on', ...CLONE_OPTS }, async h => {
      const c = await signIn(h.http)
      const t = await dial(TERM(h, 'i-0123abcd'), { ...c, ...origin(h) })
      send(t, 'echo cv$((2+2))ew\r')
      typing(t)
      send(t, 'echo cl$((40+2))one\r')
      const text = await t.until(/cl42one/)
      expect(text).not.toContain('cv4ew')
      t.ws.close()
      await t.closed
      expect(await hasSession('alphabot--i-0123abcd')).toBe(true)
      expect(h.logs.join('\n')).toMatch(/TERMINAL OPENED i-0123abcd for .*\[s-/)
    })
  }, 30_000)

  test('refused: not signed in (401), no Origin (403), an unknown or remote clone (404), an ended one (409)', async () => {
    await withDaemon({ mode: 'on', ...CLONE_OPTS }, async h => {
      const up = { upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-version': '13', 'sec-websocket-key': btoa('sixteen byte key') }
      const status = async (id: string, headers: Record<string, string>) => (await get(TERM(h, id).replace('ws:', 'http:'), { headers: { ...up, ...headers } })).status
      expect(await status('i-0123abcd', origin(h))).toBe(401)
      const c = await signIn(h.http)
      expect(await status('i-0123abcd', c)).toBe(403)
      expect(await status('i-9999aaaa', { ...c, ...origin(h) })).toBe(404)
      expect(await status('i-0000ffff', { ...c, ...origin(h) })).toBe(404)
      expect(await status('i-0000eeee', { ...c, ...origin(h) })).toBe(409)
    })
  }, 30_000)
})

describe('the switch itself', () => {
  test('only a signed-in session can change it: not this machine, not sign-in off', async () => {
    await withDaemon({ mode: 'on', ...OPTS }, async h => {
      const c = await signIn(h.http)
      const id = await mine(h, c)
      // Defaults: on, for a session nobody switched.
      const listed = ((await (await get(`${h.http}/api/devices`, { headers: c })).json()) as { sessions: Array<{ id: string; capabilities: Record<string, boolean> }> }).sessions
      expect(listed.find(s => s.id === id)?.capabilities).toEqual({ terminal: true })
      expect((await post(`${h.http}/api/devices/capability`, { id, name: 'shell', on: false }, c)).status).toBe(400)
      expect((await post(`${h.http}/api/devices/capability`, { id, name: 'terminal', on: 'no' }, c)).status).toBe(400)
      expect((await post(`${h.http}/api/devices/capability`, { id: 's-nosuch', name: 'terminal', on: false }, c)).status).toBe(404)
    })
    // This machine itself (what any local process, a bot included, is): full access, but not the owner's hand.
    await withDaemon({ mode: 'on', hasSession, peerAccess: { allowAny: true, trustLoopback: true } }, async h => {
      const c = await signIn(h.http)
      const id = await mine(h, c)
      const r = await post(`${h.http}/api/devices/capability`, { id, name: 'terminal', on: false })
      expect(r.status).toBe(403)
    })
  }, 30_000)
})

describe.if(hasTmux)('the line view and ad-hoc sessions follow the same switch', () => {
  test('send (a line or a key), the bot page\'s slash command, spawn and kill: allowed by default, refused with the switch off; reading the pane is not', async () => {
    await withDaemon({ mode: 'on', ...OPTS }, async h => {
      const owner = await signIn(h.http)
      const other = await signIn(h.http)
      const sendLine = (c: { cookie: string }) => post(`${h.http}/api/terminal/alphabot/send`, { text: 'echo default-on' }, { ...c, ...origin(h) })
      expect((await sendLine(other)).status).toBe(200)
      expect((await setTerminal(h, owner, await mine(h, other), false)).status).toBe(200)
      for (const r of [
        await sendLine(other),
        await post(`${h.http}/api/terminal/alphabot/send`, { key: 'Enter' }, { ...other, ...origin(h) }),
        await post(`${h.http}/api/bot/alphabot/send-command`, { command: '/clear' }, { ...other, ...origin(h) }),
        await post(`${h.http}/api/terminal/spawn`, { name: 'x', cwd: '/nonexistent', cmd: 'true' }, { ...other, ...origin(h) }),
        await post(`${h.http}/api/terminal/adhoc-x/kill`, {}, { ...other, ...origin(h) }),
      ]) {
        expect(r.status).toBe(403)
        expect(await r.json()).toMatchObject({ reason: 'device-off', error: 'Terminal is off for this device. Turn it on in Sign-in & devices.' })
      }
      expect((await get(`${h.http}/api/terminal/alphabot`, { headers: other })).status).toBe(200)
      expect((await sendLine(owner)).status).toBe(200)
    })
  }, 30_000)
})

describe('an instance-wide Terminal switch is the upper bound', () => {
  test('auth.json terminal: false refuses even a device with its own switch on', async () => {
    const { terminalPermission } = await import('../src/commands/terminal-access.ts')
    const { updateAuth, authDir } = await import('../src/lib/access/auth-store.ts')
    const home = mkdtempSync('/tmp/bht-term-inst-')
    const dir = authDir(home)
    await updateAuth(dir, s => ({ ...s, terminal: false } as typeof s))
    const v = await terminalPermission(new Request('http://localhost/'), { access: 'full', via: 'perimeter', signIn: false }, dir)
    expect(v).toMatchObject({ ok: false, reason: 'instance-off' })
    await updateAuth(dir, s => ({ ...s, terminal: true } as typeof s))
    expect(await terminalPermission(new Request('http://localhost/'), { access: 'full', via: 'perimeter', signIn: false }, dir)).toMatchObject({ ok: true })
  })
})
