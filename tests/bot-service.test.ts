import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { bringUp, stopAndRemove, type LifecycleDeps } from '../src/commands/bot-lifecycle.ts'
import { addService, removeOwnService, renderService } from '../src/commands/bot-service.ts'

let root: string
let home: string
let services: string
let calls: string[]
let sessions: Set<string>
let loaded: Set<string>
let failing: string | null

const harness = dirname(import.meta.dir)
const deps = (over: Partial<LifecycleDeps> = {}) => ({
  seeyouraiHome: home, harnessDir: harness, platform: 'darwin' as NodeJS.Platform, uid: 501, serviceDir: services, home: root,
  launcher: join(home, 'bin', 'seeyourai'),
  exec: async (cmd: string[]) => {
    calls.push(cmd.join(' '))
    if (failing && cmd.includes(failing)) return { code: 1, stdout: '', stderr: 'no' }
    const id = cmd.at(-1)!.split('/').at(-1)!.replace(/\.plist$/, '')
    if (cmd[1] === 'print') return { code: loaded.has(id) ? 0 : 113, stdout: '', stderr: '' }
    if (cmd[1] === 'bootstrap') { loaded.add(id); sessions.add('one') }
    if (cmd[1] === 'bootout') loaded.delete(id)
    return { code: cmd[2] === 'is-active' ? 3 : 0, stdout: '', stderr: '' }
  },
  hasSession: async (s: string) => sessions.has(s),
  killSession: async (s: string) => sessions.delete(s),
  newSession: async (s: string) => { calls.push(`new ${s}`); sessions.add(s); return true },
  currentSession: async () => null, sessionHome: async () => null, tmuxAvailable: () => true, sleep: async () => {}, env: {},
  ready: { which: () => '/usr/bin/claude', path: async () => null },
  bindir: null,
  ...over,
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'syai-svc-'))
  home = join(root, '.seeyourai')
  services = join(root, 'services')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(root, 'one'))
  writeFileSync(join(home, 'bots', 'one.env'), `BOT_DIR=${join(root, 'one')}\nBOT_CMD='claude'\n`)
  calls = []
  sessions = new Set()
  loaded = new Set()
  failing = null
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('its text', () => {
  test('the template, for this bot', async () => {
    const t = await renderService('one', deps())
    expect(t).toContain('<string>ai.seeyour.bot.one</string>')
    expect(t).toContain('exec "$HOME/.seeyourai/bin/seeyourai" launch one')
    expect(t).not.toContain('BOTNAME')
    expect(t).not.toContain('EnvironmentVariables')
    expect(await renderService('one', deps({ platform: 'linux' }))).toContain('ExecStart=%h/.seeyourai/bin/seeyourai launch one')
  })
  test('paths cannot break out of it', async () => {
    const odd = { seeyouraiHome: '/h/<a>&b', launcher: "/o p/it's $X %h/b" }
    const mac = await renderService('one', deps(odd))
    expect(mac).toContain("exec '/o p/it'\\''s $X %h/b' launch one")
    expect(mac).toContain('<string>/h/&lt;a&gt;&amp;b</string>')
    const linux = await renderService('one', deps({ ...odd, platform: 'linux', seeyouraiHome: '/h/"q"%n' }))
    expect(linux).toContain('ExecStart="/o p/it\'s $$X %%h/b" launch one')
    expect(linux).toContain('Environment="SEEYOURAI_HOME=/h/\\"q\\"%%n"')
    await expect(renderService('one', deps({ launcher: '/x\nExecStart=evil' }))).rejects.toThrow('control')
    for (const n of ['a b', '../x', 'a\nb', '<a>']) await expect(renderService(n, deps())).rejects.toThrow()
  })
  test.skipIf(process.platform !== 'darwin')('is a plist macOS reads', async () => {
    const f = join(root, 'x.plist')
    writeFileSync(f, await renderService('one', deps({ seeyouraiHome: '/h/<a>&b', launcher: "/o p/it's" })))
    expect(Bun.spawnSync(['plutil', '-lint', f]).exitCode).toBe(0)
  })
})

describe('writing it', () => {
  test('never over a file, never twice, never the dashboard', async () => {
    const f = await addService('one', deps())
    expect(statSync(f).mode & 0o777).toBe(0o644)
    await expect(addService('one', deps())).rejects.toThrow('already starts it')
    writeFileSync(join(services, 'ai.seeyour.bot.two.plist'), 'mine')
    await expect(addService('two', deps())).rejects.toThrow('already exists')
    expect(readFileSync(join(services, 'ai.seeyour.bot.two.plist'), 'utf8')).toBe('mine')
    await expect(addService('daemon', deps({ platform: 'linux' }))).rejects.toThrow('dashboard') // seeyourai-daemon
    await expect(addService('one', deps({ platform: 'win32' }))).rejects.toThrow('service manager')
  })
  test('Linux: enabled; a failure leaves nothing', async () => {
    failing = 'enable'
    await expect(addService('one', deps({ platform: 'linux' }))).rejects.toThrow('enable')
    expect(existsSync(join(services, 'seeyourai-one.service'))).toBe(false)
    failing = null
    await addService('one', deps({ platform: 'linux' }))
    expect(calls.slice(-2)).toEqual(['systemctl --user daemon-reload', 'systemctl --user enable seeyourai-one'])
  })
})

describe('with a new bot', () => {
  test('written, then started through it; gone again when it is removed', async () => {
    const up = await bringUp('one', true, deps())
    expect(up.notStarted).toBeUndefined()
    expect(up.did.join(' ')).toContain('starts at login')
    expect(calls.some(c => c.startsWith('launchctl bootstrap'))).toBe(true)
    expect(calls).not.toContain('new one')
    const r = await stopAndRemove('one', deps())
    expect(existsSync(join(services, 'ai.seeyour.bot.one.plist'))).toBe(false)
    expect(r.did.join(' ')).not.toContain('starts again')
    expect(existsSync(join(root, 'one'))).toBe(true)
  })
  test('not asked for: none', async () => {
    await bringUp('one', false, deps())
    expect(existsSync(services)).toBe(false)
    expect(calls).toContain('new one')
  })
  test('it cannot be written: said, and the bot is started', async () => {
    mkdirSync(services)
    writeFileSync(join(services, 'ai.seeyour.bot.one.plist'), 'other')
    const up = await bringUp('one', true, deps())
    expect(up.did.join(' ')).toContain('does not start at login')
    expect(sessions.has('one')).toBe(true)
  })
  test('a service file someone changed is kept', async () => {
    const f = await addService('one', deps())
    writeFileSync(f, readFileSync(f, 'utf8') + '\n')
    expect(await removeOwnService('one', deps())).toBeNull()
    expect(existsSync(f)).toBe(true)
  })
})
