// The Buzz plugin seeyourai writes for Buzz to add (buzz/plugin.ts), and what Buzz starts as its
// bridge: `seeyourai internal buzz-bridge` through the real dispatcher, in a temp home.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { realpathSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buzzAgentDir } from '../channels/buzz/buzz.ts'
import { buzzStatus } from '../src/buzz/apply.ts'
import { BUZZ_PLUGIN_ID, buzzPluginDir, installBuzzPlugin } from '../src/buzz/plugin.ts'
import { pluginManifest } from '../src/buzz/plugin-manifest.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdtemp } from './tmp.ts'

const HARNESS = join(import.meta.dir, '..')
const CLI = join(HARNESS, 'src', 'cli.ts')
const HEX = 'abcdef0123456789abcdef0123456789'
let root = ''
const home = () => join(root, '.seeyourai')

// The app API and the dashboard point at a closed port: a test never reaches a real install's.
const env = () => ({ ...process.env, HOME: root, SEEYOURAI_HOME: home(), SEEYOURAI_APP_BASE: 'http://127.0.0.1:9/api/app/v1', SEEYOURAI_DASHBOARD: 'http://127.0.0.1:9' })
async function cli(args: string[], stdin?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(['bun', CLI, ...args], { env: env(), stdin: stdin === undefined ? 'ignore' : new Blob([stdin]), stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { code, stdout, stderr }
}
const bridge = (args: string[], stdin?: string) => cli(['internal', 'buzz-bridge', ...args], stdin)

beforeEach(async () => {
  root = realpathSync(await mkdtemp(join(tmpdir(), 'buzz-plugin-')))
  await mkdir(join(home(), 'bots'), { recursive: true })
  for (const name of ['helperbot', 'otherbot']) {
    const dir = join(root, 'agents', name)
    await mkdir(dir, { recursive: true })
    const id = name === 'helperbot' ? `BOT_ID=agent_${HEX}\nBOT_DISPLAY_NAME='Helper Bot'\n` : ''
    await writeFile(join(home(), 'bots', `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD='claude --dangerously-load-development-channels server:mail'\n${id}`)
  }
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('the plugin folder', () => {
  test('the manifest is generic: no home or command of this install is written into it', () => {
    const m = pluginManifest() as { id: string; host: { processes: { id: string; program: string; args: string[] }[] } }
    expect(m.id).toBe(BUZZ_PLUGIN_ID)
    expect(BUZZ_PLUGIN_ID).toBe('seeyourai.buzz')
    expect(m.host.processes[0]).toMatchObject({ id: 'bridge', program: 'sh' })
    expect(JSON.stringify(m)).not.toMatch(/voice|huddle|\/Users\/|\/home\//i)
  })

  test('it is written once, whole, and again only when something changed', async () => {
    const first = await installBuzzPlugin(home())
    expect(first).toEqual({ dir: buzzPluginDir(home()), changed: true })
    const js = await readFile(join(first.dir, 'plugin.js'), 'utf8')
    expect(js).toContain('seeyourai.buzz/seeyourai')
    expect(js).not.toMatch(/voice|huddle|voiceReady/)
    expect(JSON.parse(await readFile(join(first.dir, 'manifest.json'), 'utf8')).id).toBe('seeyourai.buzz')
    expect((await installBuzzPlugin(home())).changed).toBe(false)
    await writeFile(join(first.dir, 'plugin.js'), '// old')
    expect((await installBuzzPlugin(home())).changed).toBe(true)
    expect(await readFile(join(first.dir, 'plugin.js'), 'utf8')).toBe(js)
  })

  test('turning an agent on writes it, and the status names the folder', async () => {
    expect((await buzzStatus({ home: home(), botsDir: join(home(), 'bots'), harnessDir: HARNESS })).plugin).toBeNull()
    expect((await cli(['buzz', 'on', 'helperbot'])).code).toBe(0)
    const st = await buzzStatus({ home: home(), botsDir: join(home(), 'bots'), harnessDir: HARNESS })
    expect(st.plugin).toMatchObject({ dir: buzzPluginDir(home()) })
    expect((await stat(join(st.plugin!.dir, 'manifest.json'))).isFile()).toBe(true)
  })
})

describe('the bridge Buzz starts', () => {
  beforeEach(async () => {
    expect((await cli(['buzz', 'on', 'helperbot'])).code).toBe(0)
  })

  test('agents: only the agents Buzz may reach, with their permanent IDs and names', async () => {
    const r = await bridge(['agents'])
    expect(r.code).toBe(0)
    expect(JSON.parse(r.stdout)).toMatchObject([{ id: `agent_${HEX}`, username: 'helperbot', name: 'Helper Bot' }])
  })

  test('say: with the agent\'s Buzz channel live, the message goes to its inbox and nothing is printed', async () => {
    const dir = buzzAgentDir(home(), 'helperbot')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'presence'), String(Date.now()))
    const r = await bridge(['say', `agent_${HEX}`, 'the owner', 'chan-1', 'evt_root', 'evt_2', 'owner'], 'hello there\n')
    expect(r).toMatchObject({ code: 0, stdout: '' })
    const files = (await Array.fromAsync(new Bun.Glob('*.json').scan({ cwd: join(dir, 'inbox') })))
    expect(files).toHaveLength(1)
    expect(JSON.parse(await readFile(join(dir, 'inbox', files[0]!), 'utf8'))).toMatchObject({ channel: 'chan-1', thread: 'evt_root', message_id: 'evt_2', from: 'the owner', owner: true, text: 'hello there' })
  })

  test('say --json: the context the plugin read reaches the inbox, cleaned', async () => {
    const dir = buzzAgentDir(home(), 'helperbot')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'presence'), String(Date.now()))
    const key = 'a'.repeat(64)
    const msg = { text: 'hello', channel: 'chan-1', thread: '', message_id: 'evt_3', from: 'the owner', owner: true, ts: 'x', community: 'wss://demo-host.example.com', place: 'channel', visibility: 'unknown', members: 'unknown', pubkey: key, bogus: 'dropped', member_list: [{ pubkey: 'not a key' }] }
    const r = await bridge(['say', `agent_${HEX}`, '--json'], JSON.stringify(msg))
    expect(r).toMatchObject({ code: 0, stdout: '' })
    const files = await Array.fromAsync(new Bun.Glob('*.json').scan({ cwd: join(dir, 'inbox') }))
    const got = JSON.parse(await readFile(join(dir, 'inbox', files[0]!), 'utf8'))
    expect(got).toMatchObject({ community: 'wss://demo-host.example.com', place: 'channel', visibility: 'unknown', members: 'unknown', pubkey: key, owner: true, text: 'hello' })
    expect(got.bogus).toBeUndefined()
    expect(got.member_list).toEqual([])
    const bad = await bridge(['say', `agent_${HEX}`, '--json'], 'not json')
    expect(bad.code).toBe(1)
  })

  test('say drops anyone but the owner: nothing written, nothing sent back, exit 0, and the text is not logged', async () => {
    const dir = buzzAgentDir(home(), 'helperbot')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'presence'), String(Date.now()))
    const base = { text: 'PRIVATE-TEXT', channel: 'chan-1', thread: '', message_id: 'evt_5', ts: 'x', pubkey: 'a'.repeat(64) }
    for (const m of [{ ...base, from: 'a member', owner: false }, { ...base, from: 'x', owner: false, relayed_from: 'b'.repeat(64) }, { ...base, from: 'old' }]) {
      const r = await bridge(['say', `agent_${HEX}`, '--json'], JSON.stringify(m))
      expect(r).toMatchObject({ code: 0, stdout: '' })
    }
    const p = await bridge(['say', `agent_${HEX}`, 'a member', 'chan-1', '', 'evt_6', 'member'], 'PRIVATE-TEXT')
    expect(p).toMatchObject({ code: 0, stdout: '' })
    expect(await Array.fromAsync(new Bun.Glob('*.json').scan({ cwd: join(dir, 'inbox') })).catch(() => [])).toEqual([])
    const log = await readFile(join(home(), 'buzz', 'bridge.log'), 'utf8')
    expect(log).toContain('dropped a message to')
    expect(log).not.toContain('PRIVATE-TEXT')
  })

  test('say for a Buzz agent that no seeyourai agent matches is refused, with the way to turn one on', async () => {
    expect((await cli(['buzz', 'on', 'otherbot'])).code).toBe(0)
    const r = await bridge(['say', 'Nobody Here', 'the owner', 'c', '', 'e', 'owner'], 'hi')
    expect(r.code).toBe(1)
    expect(r.stdout).toContain('no seeyourai agent for the Buzz agent "Nobody Here"')
    expect(r.stdout).toContain('seeyourai buzz on nobody-here')
  })

  test('say by ID for an agent Buzz may no longer reach is refused', async () => {
    expect((await cli(['buzz', 'off', 'helperbot'])).code).toBe(0)
    const r = await bridge(['say', `agent_${HEX}`, 'the owner', 'c', '', 'e', 'owner'], 'hi')
    expect(r.code).toBe(1)
    expect(r.stdout).toContain('Buzz may not reach helperbot')
  })

  test('listen: beats for the dashboard, and passes on what an agent posts, once', async () => {
    const proc = Bun.spawn(['bun', CLI, 'internal', 'buzz-bridge', 'listen'], { env: env(), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    try {
      const out = join(buzzAgentDir(home(), 'helperbot'), 'outbox')
      await mkdir(out, { recursive: true })
      await writeFile(join(out, '1-a.json'), JSON.stringify({ community: 'wss://demo-host.example.com', channel: 'chan-1', thread: 'evt_root', reply_to: 'evt_2', text: 'on it' }))
      const reader = proc.stdout.getReader()
      const got = await Promise.race([reader.read().then(r => new TextDecoder().decode(r.value)), Bun.sleep(15_000).then(() => 'timed out')])
      expect(JSON.parse(got.trim())).toEqual({ t: 'post', id: `agent_${HEX}`, community: 'wss://demo-host.example.com', channel: 'chan-1', thread: 'evt_root', reply_to: 'evt_2', text: 'on it' })
      expect(Date.now() - Number(await readFile(join(home(), 'buzz', 'listener'), 'utf8'))).toBeLessThan(10_000)
      for (let i = 0; i < 20 && (await Bun.file(join(out, '1-a.json')).exists()); i++) await Bun.sleep(100)
      expect(await Bun.file(join(out, '1-a.json')).exists()).toBe(false)
    } finally {
      proc.kill()
      await proc.exited
    }
  })

  // The renderer is Swift, built once on a Mac; elsewhere Buzz agents keep the picture they have.
  const needsSwift = needs('swift-build')
  needsSwift.test('picture: an agent with no picture of its own gets its letters on a colour, as a bare PNG', async () => {
    const r = await bridge(['picture', `agent_${HEX}`])
    expect(r.code).toBe(0)
    const pic = JSON.parse(r.stdout) as { mime: string; data: string; key: string }
    expect(pic.mime).toBe('image/png')
    expect(pic.key).toMatch(/^v1\|badge:HB:#/)
    const png = Buffer.from(pic.data, 'base64')
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(png.includes(Buffer.from('eXIf'))).toBe(false)
  }, 120_000)

  test('log keeps what the plugin says, never message text', async () => {
    expect((await bridge(['log'], 'started (syncs names)')).code).toBe(0)
    expect(await readFile(join(home(), 'buzz', 'bridge.log'), 'utf8')).toContain('plugin: started (syncs names)')
  })

  test('an unknown mode says how it is used', async () => {
    const r = await bridge(['nope'])
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('usage: seeyourai internal buzz-bridge')
  })
})

describe('an upgrade from a hand-made plugin and no setting', () => {
  test('a token that lists every agent but no setting file reaches nobody; only the owner\'s choice opens one', async () => {
    const { createAppToken } = await import('../src/access/app-tokens.ts')
    const { authDir } = await import('../src/access/auth-store.ts').catch(() => import('../src/access/app-tokens.ts') as any)
    const made = await createAppToken(authDir(home()), 'buzz', ['helperbot', 'otherbot'])
    expect(made.ok).toBe(true)
    await mkdir(join(home(), 'buzz'), { recursive: true })
    await writeFile(join(home(), 'buzz', 'token'), `${(made as any).token}\n`)
    expect(JSON.parse((await bridge(['agents'])).stdout)).toEqual([])
    expect((await cli(['buzz', 'status'])).stdout.split('\n')[0]).toContain('no agents')
    // only an explicit choice opens it
    await writeFile(join(home(), 'buzz', 'config.json'), JSON.stringify({ agents: ['helperbot'] }))
    expect(JSON.parse((await bridge(['agents'])).stdout).map((a: { username: string }) => a.username)).toEqual(['helperbot'])
    await writeFile(join(home(), 'buzz', 'config.json'), '{ not json')
    expect(JSON.parse((await bridge(['agents'])).stdout)).toEqual([])
  })
})
