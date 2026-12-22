// THE HOST NEVER ANSWERS ANOTHER COMPUTER, in all three sign-in modes (docs/HOST.md, "Only you talk to it"). With sign-in
// off or watched the gate lets everyone the network trusts in as `perimeter`, another computer included, so asking for
// `via: 'host'` alone missed them. Real gate, real routes, a made-up home; nothing listens.

import { describe, expect, spyOn, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { authDir, createSession, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { hostClosedTo, hostDoor } from '../src/host/index.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { withDaemon } from './fixtures/live-daemon.ts'
import { MODES, SECRET, setup, TAILNET } from './fixtures/steward-home.ts'

/** Every kind of way to name the Steward: chat, its page, its terminal, a query, a body, its own routes. */
const REACHES: [string, string, unknown?][] = [
  ['GET', '/api/chat/caretaker/threads/main'],
  ['GET', '/api/chat/%63aretaker'],
  ['POST', '/api/chat/caretaker/threads/main/send', { text: 'restart' }],
  ['POST', '/api/chat/caretaker/send', { text: 'restart' }],
  ['POST', '/api/chat/caretaker/threads/main/answer', { card: 'x', choice: 0 }],
  ['GET', '/api/bot/caretaker/canvas'],
  ['GET', '/api/bot/caretaker/config'],
  ['GET', '/api/bot/caretaker/board'],
  ['GET', '/api/bot/caretaker/activity'],
  ['POST', '/api/bot/caretaker/send-command', { command: '/clear' }],
  ['GET', '/api/terminal/caretaker'],
  ['POST', '/api/terminal/caretaker/send', { text: 'hi' }],
  ['GET', '/api/terminal/caretaker--i-0123abcd'],
  ['GET', '/api/bot-file?bot=caretaker&path=CLAUDE.md'],
  ['GET', '/api/activity?bot=caretaker'],
  ['POST', '/api/schedules/change', { bot: 'caretaker', action: 'create', title: 'x', cron: '0 9 * * *', prompt: 'do it' }],
  ['GET', '/api/setup/screen/caretaker'],
  ['POST', '/api/setup/screen/caretaker', { id: 'x', choice: 0 }],
  ['POST', '/api/exposure/review', {}],
  ['POST', '/api/schedules/change', { bot: ['caretaker'], action: 'create', title: 'x', cron: '0 9 * * *', prompt: 'do it' }],
  ['POST', '/api/instances', { agent: [['keeper']], task: 'do it' }],
  ['POST', '/api/boards', { action: 'agents', space: 'default', agents: ['helperbot', 'caretaker'] }],
  ['GET', '/api/maintainer'],
  ['POST', '/api/maintainer/do', { thread: 'main', set: { effort: 'low' }, why: 'x' }],
]
const refused = (s: number) => s === 401 || s === 403

for (const mode of MODES) describe(`sign-in ${mode}`, () => {
  for (const who of ['computer', 'plain', 'proxied'] as const) test(`refused on every route: ${who === 'computer' ? 'another seeyourai computer' : who === 'plain' ? 'any other caller on the network, not signed in' : 'a caller through a proxy here'}`, async () => {
    const t = await setup(mode)
    const let_in: string[] = []
    for (const [m, p, b] of REACHES) {
      const r = await t.ask(who, m, p, b)
      if (!refused(r.status) || r.text.includes(SECRET)) let_in.push(`${m} ${p} -> ${r.status}`)
    }
    expect(let_in).toEqual([])
  })

  test('nor do the lists of every agent carry it to another computer', async () => {
    const t = await setup(mode)
    for (const who of ['computer', 'plain', 'proxied'] as const) for (const p of ['/api/notify/feed?since=2020-01-01T00:00:00Z', '/api/activity', '/api/bots?local=1', '/api/fleet?local=1', '/api/board/feed', '/api/board/work?local=1', '/api/links?local=1', '/api/schedules']) {
      const r = await t.ask(who, 'GET', p)
      expect(`${who} ${p} ${r.text.includes(SECRET) || r.text.includes('caretaker')}`).toBe(`${who} ${p} false`)
    }
  })

  test('this computer and the signed-in owner on their own device reach it', async () => {
    const t = await setup(mode)
    for (const who of ['here', 'owner-phone'] as const) {
      const read = await t.ask(who, 'GET', '/api/chat/caretaker/threads/main')
      expect([who, read.status, read.text.includes(SECRET)]).toEqual([who, 200, true])
      expect((await t.ask(who, 'POST', '/api/chat/caretaker/threads/main/send', { text: 'hi' })).status).toBe(200)
      expect((await t.ask(who, 'GET', '/api/maintainer')).status).toBe(200)
      expect((await t.ask(who, 'GET', '/api/bots?local=1')).text).toContain('caretaker')
      expect((await t.ask(who, 'GET', '/api/activity')).text).toContain(SECRET)
    }
  })

  test('an ordinary agent answers as before', async () => {
    const t = await setup(mode)
    for (const who of ['here', 'owner-phone', 'computer'] as const) expect((await t.ask(who, 'GET', '/api/chat/helperbot/threads/main')).status).toBe(200)
    expect((await t.ask('plain', 'GET', '/api/chat/helperbot/threads/main')).status).toBe(mode === 'on' ? 401 : 200)
  })
})

describe('the door', () => {
  const far = { access: 'full', via: 'perimeter', signIn: false } satisfies RouteCtx

  test('who it is closed to', () => {
    const closed = (c: RouteCtx) => hostClosedTo(c)
    expect(closed(far)).toBe(true)
    expect(closed({ access: 'host', via: 'host', signIn: true })).toBe(true)
    expect(closed({ access: 'full', via: 'session', scope: 'member', signIn: true })).toBe(true)
    expect(closed({ ...far, atComputer: true })).toBe(false)
    expect(closed({ access: 'full', via: 'loopback', signIn: true })).toBe(false)
    for (const signIn of [true, false]) expect(closed({ access: 'full', via: 'session', scope: 'owner', signIn })).toBe(false)
    expect(closed({})).toBe(false)
  })

  test('every name of the Steward is the Steward: ID, username, folder, letter case, a copy; another agent is not', async () => {
    const { home } = await setup('off')
    writeFileSync(join(home, 'past-usernames.json'), JSON.stringify({ past: { host: { id: `bot_${'caretaker'.padEnd(32, '0')}`, name: 'caretaker', until: '2026-01-01T00:00:00.000Z' } } }))
    const at = async (path: string) => {
      const url = new URL(`http://100.64.0.1:4300${path}`)
      return (await hostDoor(new Request(url.href), url, far, home, async id => (id === 'i-0123abcd' ? 'caretaker' : 'helperbot')))?.status ?? 'open'
    }
    for (const n of ['caretaker', 'CARETAKER', 'keeper', `bot_${'caretaker'.padEnd(32, '0')}`, 'caretaker-folder', 'caretaker--i-0123abcd', 'host']) expect([n, await at(`/api/bot/${n}/config`)]).toEqual([n, 403])
    for (const p of ['/ws/chat/caretaker/main', '/ws/terminal/caretaker', '/ws/browser/caretaker', '/ws/terminal/i-0123abcd']) expect([p, await at(p)]).toEqual([p, 403])
    for (const p of ['/api/bot/helperbot/config', '/ws/chat/helperbot/main', '/ws/terminal/i-89abcdef', '/api/chat/caretaker%40demo-linux/threads/main', '/api/bots']) expect([p, await at(p)]).toEqual([p, 'open'])
  })

  test('the refusal lets the page offer to sign in where sign-in is off', async () => {
    const t = await setup('off')
    expect(JSON.parse((await t.ask('plain', 'GET', '/api/chat/caretaker/threads/main')).text)).toMatchObject({ reason: 'owner-only', signIn: { setUp: { pin: true } } })
  })

  test('sign-in off, and something here can make another computer look like this one: nobody counts as this computer, the signed-in owner still gets in', async () => {
    const t = await setup('off', { risks: ['a raw TCP forward'] })
    expect((await t.ask('here', 'GET', '/api/chat/caretaker/threads/main')).status).toBe(403)
    expect((await t.ask('owner-phone', 'GET', '/api/chat/caretaker/threads/main')).status).toBe(200)
  })
})

describe('the live chat socket: the daemon\'s own request handler, with nothing listening', () => {
  for (const mode of ['off', 'watch'] as const) test(`sign-in ${mode}: this computer and a signed-in device open it, another computer does not, and signing out ends it`, async () => {
    type Handler = (req: Request, server: unknown) => Promise<Response | undefined>
    const handlers: Handler[] = []
    const serve = spyOn(Bun, 'serve').mockImplementation(((o: { fetch: Handler; websocket?: unknown }) => {
      if (o.websocket) handlers.push(o.fetch)
      return { port: 4300, stop: () => {}, reload: () => {}, requestIP: () => null }
    }) as never)
    try {
      await withDaemon({ ...(mode === 'watch' ? { mode } : {}), peerAccess: { trustLoopback: true }, loopbackRisks: async () => [] }, async h => {
        writeFileSync(join(h.home, 'bots', 'caretaker.env'), 'BOT_ROLE=maintainer\nBOT_DIR=/tmp/demo-caretaker\nBOT_CMD=claude\n')
        /** Ask to open a socket: what the daemon would keep for it, or the refusal's status. */
        const dial = async (path: string, peer: string, cookie?: string): Promise<{ admitted: () => Promise<boolean> } | number> => {
          let data: { admitted: () => Promise<boolean> } | undefined
          const host = peer === '127.0.0.1' ? 'localhost:4300' : '100.64.0.1:4300'
          const res = await handlers[0]!(new Request(`http://${host}${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } }), {
            port: 4300, requestIP: () => ({ address: peer, port: 5000 }), timeout: () => {}, upgrade: (_: Request, o: { data: typeof data }) => { data = o.data; return true },
          })
          return data ?? res!.status
        }
        expect(await dial('/ws/chat/caretaker/main', '127.0.0.1')).toBeObject()
        expect(await dial('/ws/chat/caretaker/main', TAILNET)).toBe(403)
        expect(await dial('/ws/chat/alphabot/main', TAILNET)).toBeObject()
        // The MCP tools list every agent, for this computer only with the Steward in it.
        const mcp = async (tool: string, peer: string): Promise<string> => {
          const host = peer === '127.0.0.1' ? 'localhost:4300' : '100.64.0.1:4300'
          const req = new Request(`http://${host}/mcp`, {
            method: 'POST', headers: { host, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: {} } }),
          })
          const res = (await handlers[0]!(req, { port: 4300, requestIP: () => ({ address: peer, port: 5000 }), timeout: () => {} }))!
          return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text
        }
        for (const tool of ['list_bots', 'list_schedules']) {
          expect([tool, (await mcp(tool, '127.0.0.1')).includes('caretaker')]).toEqual([tool, true])
          const far = await mcp(tool, TAILNET)
          expect([tool, far.includes('caretaker'), far.includes('alphabot') || far.includes('betabot')]).toEqual([tool, false, true])
        }
        const aDir = authDir(h.home)
        const token = (await createSession(aDir, 'test phone', {}))!
        const phone = await dial('/ws/chat/caretaker/main', TAILNET, `${SESSION_COOKIE}=${token}`)
        if (typeof phone === 'number') throw new Error(`the signed-in phone was refused: ${phone}`)
        expect(await phone.admitted()).toBe(true)
        // Signed out: with sign-in off the network alone would still let the phone in, but not to the Steward.
        await saveAuth(aDir, { ...(await loadAuth(aDir)), sessions: {} })
        expect(await phone.admitted()).toBe(false)
      })
    } finally {
      serve.mockRestore()
    }
  }, 30_000)
})
