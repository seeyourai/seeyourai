// GET/POST /api/buzz (commands/bot-admin-routes.ts) on the route itself, with no daemon: what it
// reads and writes is a temp home.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botAdminRoutes, type BotAdminDeps } from '../src/commands/bot-admin-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { mkdtempSync } from './tmp.ts'

let root = ''
let bh = ''
let sessions: Set<string>

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-buzzroute-')))
  bh = join(root, 'home', '.seeyourai')
  mkdirSync(join(bh, 'bots'), { recursive: true })
  mkdirSync(join(root, 'harness', 'channels', 'buzz'), { recursive: true })
  writeFileSync(join(root, 'harness', 'channels', 'buzz', 'server.ts'), '')
  sessions = new Set()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** An agent declared in the temp home, with a folder of its own. */
function addAgent(name: string, extra = ''): string {
  const dir = join(root, 'agents', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(bh, 'bots', `${name}.env`), `BOT_DIR=${dir}\n${extra}`)
  return dir
}
const envText = (name: string) => readFileSync(join(bh, 'bots', `${name}.env`), 'utf8')
const tree = () => [...new Bun.Glob('**/*').scanSync({ cwd: root, dot: true, onlyFiles: false })].sort()

async function buzz(body?: unknown, ctx: RouteCtx = { access: 'full', via: 'session', scope: 'owner', signIn: true }, deps?: BotAdminDeps): Promise<{ status: number; body: any }> {
  const url = new URL('http://localhost/api/buzz')
  const o = { seeyouraiHome: bh, harnessDir: join(root, 'harness'), port: 0, hasSession: async (s: string) => sessions.has(s), ...(deps ? { deps } : {}) }
  const res = await botAdminRoutes(new Request(url.href, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }), url, ctx, o)
  return { status: res!.status, body: await res!.json() }
}

describe('/api/buzz', () => {
  test('a running agent is restarted in the background once its turn is over, and its state is read from GET', async () => {
    addAgent('one', 'BOT_CMD=claude\n')
    sessions.add('one')
    let screen = 'Thinking… (esc to interrupt)'
    let finish!: () => void
    const restarted: string[] = []
    const deps: BotAdminDeps = {
      capturePane: async () => screen,
      restartAgent: a => { restarted.push(a); return new Promise(r => { finish = () => r({ ok: true }) }) },
    }
    const on = await buzz({ agent: 'one', on: true }, undefined, deps)
    expect(on.body.results).toMatchObject([{ agent: 'one', restarting: true, restartNeeded: false }])
    expect((await buzz(undefined, undefined, deps)).body.agents[0].restart).toEqual({ phase: 'waiting' })
    expect(restarted).toEqual([])
    screen = '> '
    for (let i = 0; i < 60 && !restarted.length; i++) await Bun.sleep(100)
    expect(restarted).toEqual(['one'])
    expect((await buzz(undefined, undefined, deps)).body.agents[0].restart).toEqual({ phase: 'restarting' })
    finish()
    for (let i = 0; i < 40 && (await buzz(undefined, undefined, deps)).body.agents[0].restart?.phase !== 'connecting'; i++) await Bun.sleep(50)
    expect((await buzz(undefined, undefined, deps)).body.agents[0].restart).toMatchObject({ phase: 'connecting' })
  })

  test('anyone with full access reads it, but only the owner changes it', async () => {
    addAgent('one', 'BOT_CMD=claude\n')
    const member = { access: 'full', via: 'session', scope: 'full', signIn: true } as RouteCtx
    expect((await buzz(undefined, member)).status).toBe(200)
    const refused = await buzz({ agent: 'one', on: true }, member)
    expect(refused.status).toBe(403)
    expect(envText('one')).not.toContain('server:buzz')
    expect((await buzz({ agent: 'one', on: true }, { access: 'full', via: 'loopback' })).status).toBe(403)
  })

  test('reading what others wrote: the owner switches it per agent, a member cannot, and it is in the state', async () => {
    addAgent('one', 'BOT_CMD=claude\n')
    expect((await buzz()).body.agents[0].readOthers).toBe(false)
    const member = { access: 'full', via: 'session', scope: 'full', signIn: true } as RouteCtx
    expect((await buzz({ agent: 'one', readOthers: true }, member)).status).toBe(403)
    const on = await buzz({ agent: 'one', readOthers: true })
    expect(on.status).toBe(200)
    expect(on.body.agents[0].readOthers).toBe(true)
    expect(on.body.config.readOthers).toEqual(['one'])
    expect((await buzz({ agent: 'ghost', readOthers: true })).status).toBe(404)
    expect((await buzz({ agent: 'one', readOthers: false })).body.agents[0].readOthers).toBe(false)
  })

  test('the setting starts empty, and lists each agent with why it cannot have Buzz', async () => {
    addAgent('one', 'BOT_CMD=claude\n')
    addAgent('local', 'BOT_PROVIDER=ollama\n')
    const r = await buzz()
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ config: { agents: [] }, listener: false, token: false })
    expect(r.body.agents.map((a: { agent: string; wanted: boolean; on: boolean }) => [a.agent, a.wanted, a.on])).toEqual([['local', false, false], ['one', false, false]])
    expect(r.body.agents[0].refusal).toContain('another model provider')
  })

  test('one agent on and off: its launch command, its .mcp.json and the token follow, and a running one needs a restart', async () => {
    const dir = addAgent('one', 'BOT_CMD=claude\n')
    sessions.add('one')
    const on = await buzz({ agent: 'one', on: true })
    expect(on.status).toBe(200)
    expect(on.body.results).toMatchObject([{ agent: 'one', on: true, changed: true, restartNeeded: true }])
    expect(on.body.agents[0]).toMatchObject({ wanted: true, on: true, restartNeeded: true })
    expect(envText('one')).toContain('server:buzz')
    expect(JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8')).mcpServers.buzz).toBeDefined()
    expect(JSON.parse(readFileSync(join(bh, 'auth', 'apps.json'), 'utf8')).apps[0]).toMatchObject({ name: 'buzz', bots: ['one'] })

    const off = await buzz({ agent: 'one', on: false })
    expect(off.body.agents[0]).toMatchObject({ wanted: false, on: false })
    expect(envText('one')).not.toContain('server:buzz')
  })

  test('all agents, then pick agents', async () => {
    addAgent('one', 'BOT_CMD=claude\n')
    addAgent('two', 'BOT_CMD=claude\n')
    expect((await buzz({ mode: 'all' })).body.config).toEqual({ agents: 'all' })
    expect(envText('two')).toContain('server:buzz')
    expect((await buzz({ mode: 'pick' })).body.config).toEqual({ agents: ['one', 'two'] })
  })

  test('a bad body is 400, an unknown agent 404, an agent that cannot have it 400; nothing is written', async () => {
    addAgent('local', 'BOT_PROVIDER=ollama\n')
    const before = tree()
    expect((await buzz({ agent: 'one' })).status).toBe(400)
    expect((await buzz({ mode: 'pick', agents: 'one' })).status).toBe(400)
    expect((await buzz({ agent: 'ghost', on: true })).status).toBe(404)
    const refused = await buzz({ agent: 'local', on: true })
    expect([refused.status, refused.body.error]).toEqual([400, expect.stringContaining('another model provider')])
    expect(tree()).toEqual(before)
  })

  test('a device that may only sign in cannot read or change it', async () => {
    addAgent('one', 'BOT_CMD=claude\n')
    const before = tree()
    expect((await buzz(undefined, { access: 'login' })).status).toBe(403)
    expect((await buzz({ mode: 'all' }, { access: 'login' })).status).toBe(403)
    expect(tree()).toEqual(before)
  })
})
