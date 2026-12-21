// Interrupt: Esc into a working agent's pane (screen/interrupt.ts), the clone service, the owner-only
// route, and the CLI. Fake tmux throughout: no key reaches a real session.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { interruptAgent } from '../src/screen/interrupt.ts'
import { botAdminRoutes } from '../src/commands/bot-admin-routes.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { interruptBot } from '../src/session/interrupt.ts'
import { createInstanceService } from '../src/instances/instances.ts'
import { mkdtempSync } from './tmp'

// Claude Code's screen: what is above its input box, the box (two rules around the ❯ line), the footer.
const rule = '─'.repeat(60)
const screen = (above: string) => `${above}\n${rule}\n❯ \n${rule}\n  ⏵⏵ accept edits on\n`
const WORKING = screen('✻ Baking… (12s · esc to interrupt)')
const IDLE = screen('✻ Baked for 12s')
const QUOTING = screen('⏺ While it works it says "esc to interrupt" under the box.')
const PROMPT = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\n\nEsc to cancel · esc to interrupt'

function fake(pane: string | null, has = true) {
  const keys: string[] = []
  return {
    keys,
    d: { session: 'helperbot', claudeCode: true, has: async () => has, capture: async () => pane, escape: async (s: string) => { keys.push(s); return true } },
  }
}

describe('interruptAgent', () => {
  test('a working pane gets Escape', async () => {
    const f = fake(WORKING)
    expect(await interruptAgent(f.d)).toMatchObject({ ok: true, state: 'interrupted' })
    expect(f.keys).toEqual(['helperbot'])
  })
  test('an idle pane gets nothing: not working', async () => {
    const f = fake(IDLE)
    expect(await interruptAgent(f.d)).toMatchObject({ ok: false, state: 'not working' })
    expect(f.keys).toEqual([])
  })
  test('an answer that quotes the hint is not a turn; a prompt is not pressed (Esc would answer it)', async () => {
    const q = fake(QUOTING)
    expect(await interruptAgent(q.d)).toMatchObject({ ok: false, state: 'not working' })
    const p = fake(PROMPT)
    expect(await interruptAgent(p.d)).toMatchObject({ ok: false, state: 'on a prompt' })
    expect([...q.keys, ...p.keys]).toEqual([])
  })
  test('another tool is not supported; no session is not running; an unreadable pane is left alone', async () => {
    const a = fake(WORKING)
    expect((await interruptAgent({ ...a.d, claudeCode: false })).state).toBe('not supported')
    const b = fake(WORKING, false)
    expect((await interruptAgent(b.d)).state).toBe('not running')
    const c = fake(null)
    expect((await interruptAgent(c.d)).state).toBe('unreadable')
    expect([...a.keys, ...b.keys, ...c.keys]).toEqual([])
  })
})

describe('interruptAgent: read again, and hooks first', () => {
  test('busy at the first read, idle at the second: no Escape', async () => {
    const panes = [WORKING, IDLE]
    const keys: string[] = []
    const r = await interruptAgent({ session: 'helperbot', claudeCode: true, has: async () => true, capture: async () => panes.shift() ?? IDLE, escape: async s => { keys.push(s); return true } })
    expect(r.state).toBe('not working')
    expect(keys).toEqual([])
  })
  test('the hooks say a turn is open: Escape even if the screen words changed', async () => {
    const reworded = screen('✻ Pondering (12s · esc to stop)')
    const f = fake(reworded)
    expect(await interruptAgent({ ...f.d, turnOpen: () => true })).toMatchObject({ ok: true, state: 'interrupted' })
    expect(f.keys).toEqual(['helperbot'])
    const g = fake(reworded)
    expect((await interruptAgent(g.d)).state).toBe('not working')
  })
  test('a prompt is never pressed, whatever the hooks say', async () => {
    const f = fake(PROMPT)
    expect((await interruptAgent({ ...f.d, turnOpen: () => true })).state).toBe('on a prompt')
    expect(f.keys).toEqual([])
  })
  test('hooks say no turn but the screen says busy: the screen is the fallback only when hooks are unknown; here it is trusted off', async () => {
    const f = fake(WORKING)
    expect((await interruptAgent({ ...f.d, turnOpen: () => false })).state).toBe('interrupted')
  })
})

let root: string
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-interrupt-'))) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const declare = (name: string, extra = '') => {
  const dir = join(root, name)
  mkdirSync(join(root, 'bots'), { recursive: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(root, 'bots', `${name}.env`), `BOT_DIR=${dir}\n${extra}`)
  return dir
}

describe('interruptBot (the CLI and route core)', () => {
  test('working: Escape sent and logged for the Activity feed; idle: only the ask is logged', async () => {
    const dir = declare('helperbot')
    const keys: string[] = []
    let pane = WORKING
    const tmux = { has: async () => true, capture: async () => pane, escape: async (s: string) => { keys.push(s); return true } }
    expect((await interruptBot(root, 'helperbot', tmux)).state).toBe('interrupted')
    pane = IDLE
    expect((await interruptBot(root, 'helperbot', tmux)).state).toBe('not working')
    expect(keys.length).toBe(1)
    const log = readFileSync(join(dir, '.watchdog', 'harness.log'), 'utf8')
    expect(log).toMatch(/\] interrupt: the owner interrupted helperbot's turn/)
    expect(log).toMatch(/\] interrupt: the owner asked to interrupt helperbot: not working/)
  })
  test('an unknown agent is a 404', async () => {
    expect(await interruptBot(root, 'nobody')).toMatchObject({ ok: false, status: 404 })
  })
})

describe('POST /api/bot/<name>/interrupt', () => {
  const noTerm: RouteCtx = { access: 'full', via: 'session', scope: 'no-terminal', profile: 'home' }
  const owner: RouteCtx = { ...noTerm, scope: 'owner', signIn: true }
  const call = (ctx: RouteCtx, method = 'POST', pane = WORKING) => {
    const url = new URL('http://localhost/api/bot/helperbot/interrupt')
    const keys: string[] = []
    const res = botAdminRoutes(new Request(url.href, { method }), url, ctx, {
      seeyouraiHome: root, harnessDir: join(root, 'harness'), port: 0, hasSession: async () => true,
      interruptTmux: { capture: async () => pane, escape: async s => { keys.push(s); return true } },
    })
    return { res, keys }
  }
  test('the owner stops a working agent; an idle one says not working', async () => {
    declare('helperbot')
    const a = call(owner)
    const r = await a.res
    expect(r?.status).toBe(200)
    expect(await r!.json()).toMatchObject({ ok: true, state: 'interrupted' })
    expect(a.keys.length).toBe(1)
    const b = call(owner, 'POST', IDLE)
    expect(await (await b.res)!.json()).toMatchObject({ ok: false, state: 'not working' })
    expect(b.keys).toEqual([])
  })
  test('a device that is not the owner is refused and nothing is sent', async () => {
    declare('helperbot')
    for (const ctx of [noTerm, { ...noTerm, scope: 'full' as const }]) {
      const c = call(ctx)
      expect((await c.res)?.status).toBe(403)
      expect(c.keys).toEqual([])
    }
  })
  test('GET is refused', async () => {
    expect((await call(owner, 'GET').res)?.status).toBe(405)
  })
})

describe('a clone', () => {
  test('instances.interrupt: only a running local Claude clone, only while it works', async () => {
    mkdirSync(join(root, 'instances'), { recursive: true })
    const rec = (id: string, extra: object) => writeFileSync(join(root, 'instances', `${id}.json`), JSON.stringify({ id, agent: 'helperbot', task: 't', base: 'b', created: 1, state: 'running', lifetime: 'persistent', session: `helperbot-${id}`, address: `helperbot+${id}`, thread: id, questions: [], ...extra }))
    rec('i-00000001', {})
    rec('i-00000002', { tool: 'codex' })
    rec('i-00000003', { state: 'ended' })
    let pane = WORKING
    const keys: string[] = []
    const svc = createInstanceService({
      home: root,
      tmux: { has: async () => true, start: async () => true, kill: async () => true, type: async () => true, capture: async () => pane, escape: async s => { keys.push(s); return true } },
    })
    expect(await svc.interrupt('i-00000001')).toMatchObject({ ok: true, state: 'interrupted', agent: 'helperbot' })
    pane = IDLE
    expect(await svc.interrupt('i-00000001')).toMatchObject({ ok: false, state: 'not working' })
    expect(await svc.interrupt('i-00000002')).toMatchObject({ ok: false, state: 'not supported' })
    expect(await svc.interrupt('i-00000003')).toMatchObject({ ok: false, status: 409 })
    expect(await svc.interrupt('i-0000000f')).toMatchObject({ ok: false, status: 404 })
    expect(keys).toEqual(['helperbot-i-00000001'])
  })
})

describe('seeyourai agent interrupt', () => {
  const cli = async (args: string[]) => {
    const proc = Bun.spawn(['bun', join(import.meta.dir, '..', 'src', 'cli.ts'), ...args], {
      env: { ...process.env, SEEYOURAI_HOME: root, TMUX_TMPDIR: root }, stdout: 'pipe', stderr: 'pipe',
    })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { stdout, stderr, code }
  }
  test('a declared agent with no session: says not running', async () => {
    declare('helperbot')
    const r = await cli(['agent', 'interrupt', 'helperbot'])
    expect(r.stdout).toContain('helperbot: not running')
  })
  test('no name: usage and a failure; an unknown agent and an unknown clone fail', async () => {
    expect((await cli(['agent', 'interrupt'])).code).not.toBe(0)
    const a = await cli(['agent', 'interrupt', 'nobody'])
    expect(a.code).not.toBe(0)
    const c = await cli(['agent', 'interrupt', 'i-0000000f'])
    expect(c.code).not.toBe(0)
  })
})

describe('POST /api/instances/<id>/interrupt', () => {
  const noTerm: RouteCtx = { access: 'full', via: 'session', scope: 'no-terminal', profile: 'home' }
  const owner: RouteCtx = { ...noTerm, scope: 'owner', signIn: true }
  const send = async (ctx: RouteCtx) => {
    const { instanceRoutes } = await import('../src/instances/instance-routes.ts')
    declare('helperbot')
    const calls: string[] = []
    const instances = { interrupt: async (id: string) => { calls.push(id); return { ok: true, state: 'interrupted' as const, detail: 'sent', agent: 'helperbot' } } } as unknown as import('../src/instances/instance-types.ts').InstanceService
    const url = new URL('http://localhost/api/instances/i-00000001/interrupt')
    const res = await instanceRoutes(new Request(url.href, { method: 'POST' }), url, ctx, { instances, home: root })
    return { res, calls }
  }
  test('the owner may; anyone else is refused before the service is asked', async () => {
    const a = await send(owner)
    expect(a.res?.status).toBe(200)
    expect(await a.res!.json()).toMatchObject({ ok: true, state: 'interrupted' })
    expect(a.calls).toEqual(['i-00000001'])
    const b = await send(noTerm)
    expect(b.res?.status).toBe(403)
    expect(b.calls).toEqual([])
  })
})
