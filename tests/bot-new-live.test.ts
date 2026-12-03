// Create, start, wait, stop, remove: the real watchdog, the real channel servers, a
// private tmux server, a HOME of its own, and a stand-in for Claude Code.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { declaredBot, startBot, stayedStopped, stopAndRemove, stopBot, type LifecycleDeps } from '../src/commands/bot-lifecycle.ts'
import { createBot, type NewBotDeps } from '../src/commands/bot-new.ts'
import { waitUntilReady } from '../src/commands/bot-ready.ts'
import { hasSession, killSession, newSession } from '../src/lib/system/tmux.ts'
import { killTestServer } from './tmux-sandbox.ts'

const harnessDir = join(import.meta.dir, '..')
let root: string
let sock: string
const was = { HOME: process.env.HOME, PATH: process.env.PATH, TMUX_TMPDIR: process.env.TMUX_TMPDIR }

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-newlive-')))
  sock = realpathSync(mkdtempSync('/tmp/syai-nl-')) // a socket path is short
  mkdirSync(join(root, '.local', 'bin'), { recursive: true })
  const fake = join(root, '.local', 'bin', 'claude') // where a bot looks first
  writeFileSync(fake, `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, 'fixtures', 'fake-claude-bot.ts')}' "$@"\n`)
  chmodSync(fake, 0o755)
  process.env.HOME = root
  // This process found its home when it started, so setting HOME does not move ~/.local/bin
  // for the check before a start. The bot's own session does see the new HOME.
  process.env.PATH = `${join(root, '.local', 'bin')}:${process.env.PATH}`
  process.env.TMUX_TMPDIR = sock
})
afterAll(async () => {
  await killTestServer(sock)
  process.env.HOME = was.HOME
  process.env.PATH = was.PATH
  if (was.TMUX_TMPDIR === undefined) delete process.env.TMUX_TMPDIR
  else process.env.TMUX_TMPDIR = was.TMUX_TMPDIR
  for (const d of [root, sock]) rmSync(d, { recursive: true, force: true })
})

const bh = () => join(root, '.seeyourai')
const life = (): LifecycleDeps => ({
  seeyouraiHome: bh(), harnessDir, serviceDir: join(root, 'services'),
  exec: async () => { throw new Error('no service manager in a test') },
  env: { HOME: root, PATH: process.env.PATH },
})
const make = (name: string): NewBotDeps & { r: Parameters<typeof createBot>[0] } => ({
  seeyouraiHome: bh(), harnessDir, home: root, shortcut: null,
  r: { name, purpose: 'A test.', where: 'new', consent: true },
})

test('made, started, reachable; stopped for good; removed, folder kept', async () => {
  const d = make('scout')
  const made = await createBot(d.r, d)
  await startBot('scout', life())
  const bot = (await declaredBot(bh(), 'scout'))!
  const now = await waitUntilReady(bot, { timeoutMs: 60_000, pollMs: 500 })
  expect(now).toMatchObject({ state: 'ready', channels: [{ name: 'mail', health: 'connected' }, { name: 'web', health: 'connected' }] })

  // A service that brings it back whenever it ends, as KeepAlive does, until unloaded.
  const services = join(root, 'services')
  mkdirSync(services, { recursive: true })
  writeFileSync(join(services, 'x.plist'), '<plist><dict><key>Label</key><string>com.example.scout</string><key>ProgramArguments</key><array><string>seeyourai</string><string>launch</string><string>scout</string></array></dict></plist>')
  let loaded = true
  let revived = 0
  const watch = setInterval(async () => {
    if (!loaded || (await hasSession('scout')) || !loaded) return
    revived++
    await newSession('scout', { cwd: root, command: ['sleep', '60'] })
  }, 100)
  const supervised = (): LifecycleDeps => ({ ...life(), platform: 'darwin', uid: 501, exec: async cmd => {
    if (cmd[1] === 'bootout') loaded = false
    if (cmd[1] === 'bootstrap') loaded = true
    return { code: cmd[1] === 'print' && !loaded ? 113 : 0, stdout: '', stderr: '' }
  } })
  try {
    // It does bring it back when only the session is ended.
    await killSession('scout')
    // Counted when the service starts it, so wait for the session itself too: a stop that came
    // first would find nothing to stop, and the session that came next would look revived.
    for (let i = 0; i < 50 && !(revived && (await hasSession('scout'))); i++) await Bun.sleep(100)
    expect(revived).toBe(1)
    expect(await hasSession('scout')).toBe(true)
    await stopBot('scout', supervised())
    expect(await stayedStopped('scout', supervised(), 3000)).toBe(true)
    expect(revived).toBe(1)
    await startBot('scout', supervised())
    expect(loaded).toBe(true)
    await stopAndRemove('scout', { ...supervised(), bindir: null })
    await Bun.sleep(1500)
    expect(await hasSession('scout')).toBe(false)
  } finally {
    clearInterval(watch)
  }
  expect(existsSync(join(services, 'x.plist'))).toBe(false)
  expect(existsSync(made.envPath)).toBe(false)
  expect(existsSync(join(made.dir, 'AGENTS.md'))).toBe(true)
}, 120_000)

test('one that waits on a question says which, and stays', async () => {
  rmSync(join(bh(), '.launch-gate.stamp'), { force: true }) // the last test's launch: no stagger to wait out
  const d = make('asker')
  const made = await createBot(d.r, d)
  writeFileSync(join(made.dir, 'fake-mode'), 'bypass')
  await startBot('asker', life())
  const now = await waitUntilReady((await declaredBot(bh(), 'asker'))!, { timeoutMs: 60_000, pollMs: 500 })
  expect(now).toMatchObject({ state: 'stuck', stuck: 'bypass' })
  expect(existsSync(made.envPath)).toBe(true)
  await stopBot('asker', life())
}, 120_000)
