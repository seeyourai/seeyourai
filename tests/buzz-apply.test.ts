// Buzz's one setting for the computer (lib/buzz): what turning an agent on and off really does to
// its files and to the `buzz` app token, in temp folders. Nothing here touches a real home.
import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadAppTokens, verifyAppToken } from '../src/lib/access/app-tokens.ts'
import { authDir } from '../src/lib/access/auth-store.ts'
import { applyAgent, buzzForNewAgent, buzzRefusal, buzzStatus, reconcile, setBuzz, type BuzzDeps } from '../src/lib/buzz/apply.ts'
import { buzzConfigPath, buzzTokenPath, readBuzzConfig, sanitizeBuzzConfig, wantsBuzz, writeBuzzConfig } from '../src/lib/buzz/config.ts'
import { parseEnvFile } from '../src/lib/bot/env-file.ts'
import { buzzAgentDir } from '../channels/buzz/buzz.ts'
import { mkdtemp } from './tmp.ts'

const HARNESS = join(import.meta.dir, '..')
let d: BuzzDeps
let sessions: Set<string>

/** An agent declared in the temp home, with a folder and (optionally) an .mcp.json of its own. */
async function agent(name: string, env: Record<string, string> = {}, mcp?: object | string) {
  const dir = join(d.home, 'agents', name)
  await mkdir(dir, { recursive: true })
  if (mcp !== undefined) await writeFile(join(dir, '.mcp.json'), typeof mcp === 'string' ? mcp : JSON.stringify(mcp))
  const lines = { BOT_DIR: dir, BOT_CMD: 'claude --permission-mode auto --dangerously-load-development-channels server:mail server:web', ...env }
  await writeFile(join(d.botsDir, `${name}.env`), Object.entries(lines).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n')
  return dir
}
const envOf = async (name: string) => parseEnvFile(await readFile(join(d.botsDir, `${name}.env`), 'utf8'))
const mcpOf = async (dir: string) => JSON.parse(await readFile(join(dir, '.mcp.json'), 'utf8')).mcpServers as Record<string, { command: string; args: string[] }>
const appBots = async () => (await loadAppTokens(authDir(d.home))).apps.find(a => a.name === 'buzz')?.bots

beforeEach(async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-buzzapply-'))
  await mkdir(join(home, 'bots'), { recursive: true })
  sessions = new Set()
  d = { home, botsDir: join(home, 'bots'), harnessDir: HARNESS, hasSession: async s => sessions.has(s) }
})

describe('the setting', () => {
  test('is "all", a list, or nothing; anything malformed is nothing', async () => {
    expect(await readBuzzConfig(d.home)).toEqual({ agents: [] })
    await writeBuzzConfig(d.home, { agents: 'all' })
    expect(await readBuzzConfig(d.home)).toEqual({ agents: 'all' })
    await writeBuzzConfig(d.home, { agents: ['mybot', 'mybot', '../x'] })
    expect(await readBuzzConfig(d.home)).toEqual({ agents: ['mybot'] })
    await writeFile(buzzConfigPath(d.home), '{not json')
    expect(await readBuzzConfig(d.home)).toEqual({ agents: [] })
    expect(sanitizeBuzzConfig({ agents: 7 })).toEqual({ agents: [] })
    expect(wantsBuzz({ agents: 'all' }, 'any')).toBe(true)
    expect(wantsBuzz({ agents: ['a'] }, 'b')).toBe(false)
  })
})

describe('turning an agent on and off', () => {
  test('on: the token reaches it, .mcp.json has the server, BOT_CMD loads it; other servers and flags stay', async () => {
    const dir = await agent('mybot', {}, { mcpServers: { mail: { command: 'x', args: [] } } })
    const r = await applyAgent(d, 'mybot', true)
    expect(r).toMatchObject({ on: true, changed: true, restartNeeded: false })

    expect(await appBots()).toEqual(['mybot'])
    const token = (await readFile(buzzTokenPath(d.home), 'utf8')).trim()
    expect(token.startsWith('bhapp_')).toBe(true)
    expect((await stat(buzzTokenPath(d.home))).mode & 0o777).toBe(0o600)
    expect((await verifyAppToken(await loadAppTokens(authDir(d.home)), token))?.name).toBe('buzz') // the saved token is the real one

    const servers = await mcpOf(dir)
    expect(Object.keys(servers).sort()).toEqual(['buzz', 'mail'])
    expect(servers.buzz!.args.at(-1)).toBe(join(HARNESS, 'channels/buzz/server.ts'))
    expect((await envOf('mybot')).BOT_CMD).toBe('claude --permission-mode auto --dangerously-load-development-channels server:mail server:web server:buzz')
  })

  test('on is idempotent, and off reverses each step without touching the rest', async () => {
    const dir = await agent('mybot', {}, { mcpServers: { mail: { command: 'x', args: [] } } })
    await applyAgent(d, 'mybot', true)
    expect((await applyAgent(d, 'mybot', true)).changed).toBe(false)

    const off = await applyAgent(d, 'mybot', false)
    expect(off).toMatchObject({ on: false, changed: true })
    expect(await appBots()).toEqual([]) // the token stays, authorizing nothing
    expect(Object.keys(await mcpOf(dir))).toEqual(['mail'])
    expect((await envOf('mybot')).BOT_CMD).toBe('claude --permission-mode auto --dangerously-load-development-channels server:mail server:web')
    expect((await applyAgent(d, 'mybot', false)).changed).toBe(false)
  })

  test('a second agent is added to the same token; the token is made once', async () => {
    await agent('mybot')
    await agent('helperbot')
    await applyAgent(d, 'mybot', true)
    const first = await readFile(buzzTokenPath(d.home), 'utf8')
    await applyAgent(d, 'helperbot', true)
    expect(await readFile(buzzTokenPath(d.home), 'utf8')).toBe(first)
    expect(await appBots()).toEqual(['mybot', 'helperbot'])
  })

  test('a lost token file is replaced by a new token with the same agents', async () => {
    await agent('mybot')
    await agent('helperbot')
    await applyAgent(d, 'mybot', true)
    await Bun.write(buzzTokenPath(d.home), '')
    await applyAgent(d, 'helperbot', true)
    expect(await appBots()).toEqual(['mybot', 'helperbot'])
    const token = (await readFile(buzzTokenPath(d.home), 'utf8')).trim()
    expect((await verifyAppToken(await loadAppTokens(authDir(d.home)), token))?.bots).toEqual(['mybot', 'helperbot'])
  })

  test('an .mcp.json that is not JSON stops it before anything changes', async () => {
    await agent('mybot', {}, '{broken')
    await expect(applyAgent(d, 'mybot', true)).rejects.toThrow('not valid JSON')
    expect(await appBots()).toBeUndefined()
    expect((await envOf('mybot')).BOT_CMD).not.toContain('server:buzz')
  })

  test('a buzz server someone wrote by hand is left alone, in either direction', async () => {
    const own = { command: 'bun', args: ['/opt/other/channel.ts'] }
    const dir = await agent('mybot', {}, { mcpServers: { buzz: own } })
    await applyAgent(d, 'mybot', true)
    expect((await mcpOf(dir)).buzz).toEqual(own)
    expect((await envOf('mybot')).BOT_CMD).toContain('server:buzz')
    await applyAgent(d, 'mybot', false)
    expect((await mcpOf(dir)).buzz).toEqual(own)
  })

  test('an agent on another model provider, or locked down, cannot have it; an unknown one is a 404', async () => {
    await agent('local', { BOT_PROVIDER: 'ollama' })
    await agent('locked', { PROVISIONED: '1' })
    await expect(applyAgent(d, 'local', true)).rejects.toThrow('another model provider')
    await expect(applyAgent(d, 'locked', true)).rejects.toThrow('locked down')
    await expect(applyAgent(d, 'ghost', true)).rejects.toMatchObject({ status: 404 })
    expect(buzzRefusal({ BOT_HARNESS: 'codex' })).toContain('Claude Code')
    expect(buzzRefusal({})).toBeNull()
  })

  test('a running agent is told it needs a restart; one that is stopped is not', async () => {
    await agent('mybot')
    await agent('helperbot')
    sessions.add('mybot')
    expect((await applyAgent(d, 'mybot', true)).restartNeeded).toBe(true)
    expect((await applyAgent(d, 'helperbot', true)).restartNeeded).toBe(false)
    expect((await buzzStatus(d)).agents.map(a => [a.agent, a.restartNeeded])).toEqual([['helperbot', false], ['mybot', true]])
  })
})

describe('status', () => {
  test('says what is wanted, what is in place, and whether the channel is live', async () => {
    await agent('mybot')
    await agent('helperbot')
    await setBuzz(d, { agent: 'mybot', on: true })
    await mkdir(buzzAgentDir(d.home, 'mybot'), { recursive: true })
    await writeFile(join(buzzAgentDir(d.home, 'mybot'), 'presence'), String(Date.now()))
    const st = await buzzStatus(d)
    expect(st.token).toBe(true)
    expect(st.listener).toBe(false)
    const mine = st.agents.find(a => a.agent === 'mybot')!
    expect(mine).toMatchObject({ wanted: true, on: true, listening: true, restartNeeded: false, steps: { token: true, mcp: 'ours', flag: true } })
    expect(st.agents.find(a => a.agent === 'helperbot')).toMatchObject({ wanted: false, on: false, partly: false })
  })
})

describe('all agents / pick agents', () => {
  test('all: every agent that can has it, and an agent that cannot is skipped with the reason', async () => {
    await agent('mybot')
    await agent('helperbot')
    await agent('local', { BOT_PROVIDER: 'ollama' })
    const { results, status } = await setBuzz(d, { mode: 'all' })
    expect(results.filter(r => !r.skipped).map(r => r.agent).sort()).toEqual(['helperbot', 'mybot'])
    expect(results.find(r => r.agent === 'local')?.skipped).toContain('another model provider')
    expect(status.agents.filter(a => a.on).map(a => a.agent)).toEqual(['helperbot', 'mybot'])
    expect((await readBuzzConfig(d.home)).agents).toBe('all')
  })

  test('pick keeps who has it, and turning one off then leaves the others on', async () => {
    await agent('mybot')
    await agent('helperbot')
    await setBuzz(d, { mode: 'all' })
    await setBuzz(d, { mode: 'pick' })
    expect((await readBuzzConfig(d.home)).agents).toEqual(['helperbot', 'mybot'])
    const { status } = await setBuzz(d, { agent: 'helperbot', on: false })
    expect(status.agents.map(a => [a.agent, a.on])).toEqual([['helperbot', false], ['mybot', true]])
    expect(await appBots()).toEqual(['mybot'])
    expect((await readBuzzConfig(d.home)).agents).toEqual(['mybot'])
  })

  test('turning one off while "all" is set makes it a list of everyone else', async () => {
    await agent('mybot')
    await agent('helperbot')
    await setBuzz(d, { mode: 'all' })
    await setBuzz(d, { agent: 'mybot', on: false })
    expect((await readBuzzConfig(d.home)).agents).toEqual(['helperbot'])
  })

  test('a pick of an agent that does not exist, or cannot have it, is refused and changes nothing', async () => {
    await agent('local', { BOT_PROVIDER: 'ollama' })
    await expect(setBuzz(d, { mode: 'pick', agents: ['ghost'] })).rejects.toMatchObject({ status: 404 })
    await expect(setBuzz(d, { agent: 'local', on: true })).rejects.toThrow('another model provider')
    expect((await readBuzzConfig(d.home)).agents).toEqual([])
  })

  test('reconcile also undoes a half-done agent that is no longer wanted', async () => {
    await agent('mybot')
    await applyAgent(d, 'mybot', true)
    await writeBuzzConfig(d.home, { agents: [] })
    const r = await reconcile(d)
    expect(r.map(x => [x.agent, x.on])).toEqual([['mybot', false]])
    expect((await buzzStatus(d)).agents[0]).toMatchObject({ on: false, partly: false })
  })

  test('an agent made later gets it under "all", and not under a list', async () => {
    await agent('mybot')
    await setBuzz(d, { agent: 'mybot', on: true })
    await agent('newbot')
    expect(await buzzForNewAgent(d, 'newbot')).toBeNull()
    await setBuzz(d, { mode: 'all' })
    await agent('laterbot')
    expect(await buzzForNewAgent(d, 'laterbot')).toMatchObject({ on: true, changed: true })
    expect(await appBots()).toContain('laterbot')
    expect((await envOf('laterbot')).BOT_CMD).toContain('server:buzz')
  })
})

describe('restarting the agents it changes', () => {
  const upWith = async (name: string) => {
    await mkdir(buzzAgentDir(d.home, name), { recursive: true })
    await writeFile(join(buzzAgentDir(d.home, name), 'presence'), String(Date.now()))
  }
  const presence = (name: string) => Bun.file(join(buzzAgentDir(d.home, name), 'presence')).exists()

  test('wait: a running agent is restarted, and a stopped one is left alone', async () => {
    await agent('wait-run')
    await agent('wait-stopped')
    sessions.add('wait-run')
    const restarted: string[] = []
    d.restart = async a => { restarted.push(a); return { ok: true } }
    const r = await setBuzz(d, { mode: 'all' }, { restart: 'wait' })
    expect(restarted).toEqual(['wait-run'])
    expect(r.results.find(x => x.agent === 'wait-run')).toMatchObject({ restarted: true, restartNeeded: false })
    expect(r.results.find(x => x.agent === 'wait-stopped')!.restarted).toBeUndefined()
  })

  test('none, or no restart function: nothing is restarted and it says a restart is needed', async () => {
    await agent('none-run')
    sessions.add('none-run')
    const restarted: string[] = []
    d.restart = async a => { restarted.push(a); return { ok: true } }
    expect((await setBuzz(d, { agent: 'none-run', on: true }, { restart: 'none' })).results[0]).toMatchObject({ restartNeeded: true })
    expect(restarted).toEqual([])
    delete d.restart
    expect((await setBuzz(d, { agent: 'none-run', on: false }, { restart: 'wait' })).results[0]).toMatchObject({ restartNeeded: true })
  })

  test('an agent that was set up earlier but never restarted is restarted when it is switched on again', async () => {
    await agent('late-run')
    sessions.add('late-run')
    await setBuzz(d, { agent: 'late-run', on: true }) // no restart asked: it runs without the channel
    const restarted: string[] = []
    d.restart = async a => { restarted.push(a); return { ok: true } }
    await setBuzz(d, { agent: 'late-run', on: true }, { restart: 'wait' })
    expect(restarted).toEqual(['late-run'])
  })

  test('turning it off restarts a running agent to unload the channel', async () => {
    await agent('off-run')
    sessions.add('off-run')
    await setBuzz(d, { agent: 'off-run', on: true })
    await upWith('off-run')
    const restarted: string[] = []
    d.restart = async a => { restarted.push(a); return { ok: true } }
    const r = await setBuzz(d, { agent: 'off-run', on: false }, { restart: 'wait' })
    expect(restarted).toEqual(['off-run'])
    expect(r.results[0]).toMatchObject({ on: false, restarted: true })
  })

  test('a busy agent waits for its turn to end; the old "channel is live" mark is cleared first', async () => {
    await agent('busy-run')
    sessions.add('busy-run')
    await upWith('busy-run')
    let looks = 0
    const order: string[] = []
    d.paneOf = async () => (++looks < 3 ? 'Thinking… (esc to interrupt)' : '> ')
    d.pollMs = 1
    d.restart = async () => { order.push(`restart presence=${await presence('busy-run')}`); return { ok: true } }
    await setBuzz(d, { agent: 'busy-run', on: true }, { restart: 'wait' })
    expect(looks).toBeGreaterThanOrEqual(3)
    expect(order).toEqual(['restart presence=false'])
  })

  test('background: it answers at once with restarting, and the status says where it stands, then connected', async () => {
    await agent('bg-run')
    sessions.add('bg-run')
    let finish!: () => void
    d.restart = () => new Promise(r => { finish = () => r({ ok: true }) })
    const r = await setBuzz(d, { agent: 'bg-run', on: true }, { restart: 'background' })
    expect(r.results[0]).toMatchObject({ restarting: true, restartNeeded: false })
    await Bun.sleep(20)
    expect((await buzzStatus(d)).agents[0]!.restart).toMatchObject({ phase: 'restarting' })
    finish()
    await Bun.sleep(20)
    expect((await buzzStatus(d)).agents[0]!.restart).toMatchObject({ phase: 'connecting' })
    await upWith('bg-run') // the new session's channel reports in
    expect((await buzzStatus(d)).agents[0]).toMatchObject({ restart: null, listening: true, restartNeeded: false })
  })

  test('a restart that fails is reported, and is not shown once the agent is right', async () => {
    await agent('fail-run')
    sessions.add('fail-run')
    d.restart = async () => ({ ok: false, error: 'restart failed (code 1)' })
    const r = await setBuzz(d, { agent: 'fail-run', on: true }, { restart: 'wait' })
    expect(r.results[0]).toMatchObject({ restartError: 'restart failed (code 1)', restartNeeded: true })
    expect(r.status.agents[0]!.restart).toEqual({ phase: 'failed', error: 'restart failed (code 1)' })
    await upWith('fail-run') // someone restarted it by hand
    expect((await buzzStatus(d)).agents[0]!.restart).toBeNull()
  })

  test('an agent whose session went away meanwhile is not started by it', async () => {
    await agent('gone-run')
    sessions.add('gone-run')
    let restarted = false
    d.restart = async () => { restarted = true; return { ok: true } }
    d.running = async () => false
    await setBuzz(d, { agent: 'gone-run', on: true }, { restart: 'wait' })
    expect(restarted).toBe(false)
  })
})
