// An agent's data folder (lib/bot/data-dir.ts): made on create and on launch, handed to the
// session as SEEYOURAI_DATA_DIR, measured for Settings, and named in the built-in skill.
// Temp homes only; the clock is injected.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBotContext, watchdogEnv } from '../src/lib/bot/config.ts'
import { agentDataDir, cachedDataSize, clearDataSizeCache, ensureAgentDataDir, measureDataDir, SIZE_TTL_MS } from '../src/lib/bot/data-dir.ts'
import { dataFolderRoutes } from '../src/commands/data-folder-routes.ts'
import { provisionAdd, type ProvisionDeps } from '../src/commands/provision.ts'
import { createAppToken } from '../src/lib/access/app-tokens.ts'
import { mkdtemp } from './tmp'

let root = ''
let home = ''
beforeEach(async () => {
  root = realpathSync(await mkdtemp(join(tmpdir(), 'data-folder-')))
  home = join(root, 'sya')
  mkdirSync(join(home, 'bots'), { recursive: true })
  clearDataSizeCache()
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const mode = (p: string) => statSync(p).mode & 0o777

describe('the folder', () => {
  test('ensureAgentDataDir makes data/<agent> with mode 700, and again harmlessly', () => {
    const dir = ensureAgentDataDir(home, 'helperbot')
    expect(dir).toBe(join(home, 'data', 'helperbot'))
    expect(dir).toBe(agentDataDir(home, 'helperbot'))
    expect(mode(dir)).toBe(0o700)
    writeFileSync(join(dir, 'shot.png'), 'x')
    expect(ensureAgentDataDir(home, 'helperbot')).toBe(dir)
    expect(readFileSync(join(dir, 'shot.png'), 'utf8')).toBe('x')
  })

  test('a launch makes it for an agent that already exists, and puts it in the session env', async () => {
    const env = { PATH: '/usr/bin:/bin', SEEYOURAI_HOME: home }
    const ctx = await resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: '/nonexistent/none.env', botNameOverride: 'helperbot', env })
    const dir = join(home, 'data', 'helperbot')
    expect(ctx.childEnv.SEEYOURAI_DATA_DIR).toBe(dir)
    expect(mode(dir)).toBe(0o700)
    expect(watchdogEnv(ctx).SEEYOURAI_DATA_DIR).toBe(dir)
  })

  test('an inherited SEEYOURAI_DATA_DIR of another agent is replaced', async () => {
    const env = { PATH: '/usr/bin:/bin', SEEYOURAI_HOME: home, SEEYOURAI_DATA_DIR: '/elsewhere' }
    const ctx = await resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: '/nonexistent/none.env', botNameOverride: 'researchbot', env })
    expect(ctx.childEnv.SEEYOURAI_DATA_DIR).toBe(join(home, 'data', 'researchbot'))
  })
})

describe('made with the agent', () => {
  test('provision add creates it', async () => {
    const hh = home
    const approverDir = join(root, 'brains', 'approverbot')
    await mkdir(approverDir, { recursive: true })
    await writeFile(join(hh, 'bots', 'approverbot.env'), `BOT_DIR=${approverDir}\nTMUX_SESSION=approverbot\n`)
    const template = join(root, 't.md')
    await writeFile(template, '# {{DISPLAY_NAME}}\n{{BOT}} {{APP}} {{APPROVER_BOT}}\n@memory/MEMORY.md\n')
    const c = await createAppToken(join(hh, 'auth'), 'acme', ['approverbot'])
    if (!c.ok) throw new Error(c.error)
    const deps: ProvisionDeps = {
      seeyouraiHome: hh, botsDir: join(hh, 'bots'), harnessDir: '/opt/harness', home: root,
      launchAgentsDir: join(root, 'LaunchAgents'), platform: 'linux', uid: 501,
      exec: async () => ({ code: 0, stdout: '', stderr: '' }),
      hasSession: async () => false, killSession: async () => true, now: () => new Date('2026-01-15T16:40:05Z'),
    }
    const r = await provisionAdd({ app: 'acme', externalId: 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d', template, name: 'Mia', approverBot: 'approverbot' }, deps)
    expect(mode(join(hh, 'data', r.bot))).toBe(0o700)
  })
})

describe('size', () => {
  test('measureDataDir adds up nested files', () => {
    const dir = ensureAgentDataDir(home, 'helperbot')
    mkdirSync(join(dir, 'a', 'b'), { recursive: true })
    writeFileSync(join(dir, 'one'), 'x'.repeat(100))
    writeFileSync(join(dir, 'a', 'b', 'two'), 'y'.repeat(50))
    expect(measureDataDir(dir)).toEqual({ bytes: 150, partial: false })
  })

  test('a huge tree stops at the entry cap and says so', () => {
    const dir = ensureAgentDataDir(home, 'helperbot')
    for (let i = 0; i < 10; i++) writeFileSync(join(dir, `f${i}`), 'z')
    const r = measureDataDir(dir, () => 0, { entries: 4, ms: 1000 })
    expect(r.partial).toBe(true)
    expect(r.bytes).toBeLessThan(10)
  })

  test('a slow walk stops at the time cap', () => {
    const dir = ensureAgentDataDir(home, 'helperbot')
    for (let i = 0; i < 5; i++) writeFileSync(join(dir, `f${i}`), 'z')
    let t = 0
    expect(measureDataDir(dir, () => (t += 400), { entries: 1000, ms: 1000 }).partial).toBe(true)
  })

  test('the answer is remembered for a short while, by the injected clock', () => {
    const dir = ensureAgentDataDir(home, 'helperbot')
    writeFileSync(join(dir, 'a'), 'x'.repeat(10))
    let now = 1000
    expect(cachedDataSize(dir, () => now).bytes).toBe(10)
    writeFileSync(join(dir, 'b'), 'x'.repeat(10))
    now += SIZE_TTL_MS - 1
    expect(cachedDataSize(dir, () => now).bytes).toBe(10)
    now += 2
    expect(cachedDataSize(dir, () => now).bytes).toBe(20)
  })

  test('GET /api/bot/<name>/data-folder reports it; unknown agents are 404; POST is refused', async () => {
    const botDir = join(root, 'brains', 'helperbot')
    mkdirSync(botDir, { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nTMUX_SESSION=helperbot\n`)
    const dir = ensureAgentDataDir(home, 'helperbot')
    writeFileSync(join(dir, 'clip.mp4'), 'v'.repeat(2048))
    const call = (path: string, method = 'GET') =>
      dataFolderRoutes(new Request(`http://x${path}`, { method }), new URL(`http://x${path}`), { access: { level: 'full' } } as never, { seeyouraiHome: home })
    const ok = await call('/api/bot/helperbot/data-folder')
    expect(await ok!.json()).toEqual({ bot: 'helperbot', path: 'data/helperbot', exists: true, bytes: 2048, partial: false })
    expect((await call('/api/bot/ghostbot/data-folder'))!.status).toBe(404)
    expect((await call('/api/bot/helperbot/data-folder', 'POST'))!.status).toBe(405)
    expect(await call('/api/bot/helperbot/other')).toBeNull()
  })
})

describe('what the agent is told', () => {
  test('the built-in skill names the folder and keeps the brain lean', () => {
    const skill = readFileSync(join(import.meta.dir, '..', '.agents', 'skills', 'seeyourai', 'SKILL.md'), 'utf8')
    expect(skill).toContain('## Working files')
    expect(skill).toContain('$SEEYOURAI_DATA_DIR')
    expect(skill).toMatch(/never in your brain/)
  })
})

describe('picking up where you left off', () => {
  test('the skill, the new-agent instructions and the start hook all say to read recent messages first', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { renderAgentsMd } = await import('../src/commands/bot-new.ts')
    const skill = readFileSync(join(import.meta.dir, '..', '.agents', 'skills', 'seeyourai', 'SKILL.md'), 'utf8')
    expect(skill).toContain('## When you start fresh')
    expect(skill).toContain('history/telegram')
    expect(renderAgentsMd('helperbot', 'Helps.')).toContain('## When a session starts fresh')
  })
})
