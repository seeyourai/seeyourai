import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { bringUp, stopAndRemove, stopAndRetire, type LifecycleDeps } from '../src/session/lifecycle.ts'
import { addService, removeOwnService, renderService } from '../src/agents/os-service.ts'
import { serviceSays } from '../src/service/service-file.ts'
import { mkdtempSync } from './tmp'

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
    expect(await renderService('one', deps({ platform: 'linux' }))).toContain('ExecStart=%h/.seeyourai/bin/seeyourai launch one')
  })
  test('gives the bot a PATH with Homebrew, as the dashboard\'s service has: launchd\'s own has no tmux', async () => {
    const at = (f: string, text: string) => (writeFileSync(join(root, f), text), join(root, f))
    const daemon = readFileSync(join(harness, 'src/templates/services/macos/ai.seeyour.daemon.plist.example'), 'utf8')
    const brew = serviceSays(at('d.plist', daemon), 'PATH', root)!
    expect(brew).toContain('/opt/homebrew/bin')
    expect(serviceSays(at('a.plist', await renderService('one', deps())), 'PATH', root)).toBe(brew)
    const other = at('b.plist', await renderService('one', deps({ seeyouraiHome: '/h/other' })))
    expect(serviceSays(other, 'PATH', root)).toBe(brew)
    expect(serviceSays(other, 'SEEYOURAI_HOME', root)).toBe('/h/other')
    expect(readFileSync(other, 'utf8').split('EnvironmentVariables').length).toBe(2)
    for (const unit of [await renderService('one', deps({ platform: 'linux' })), readFileSync(join(harness, 'src/templates/services/linux/seeyourai-daemon.service.example'), 'utf8')]) {
      expect(serviceSays(at('c.service', unit), 'PATH', root)).toContain('/home/linuxbrew/.linuxbrew/bin')
    }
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
  test('Linux: a unit from before OOMPolicy is still ours, and its drop-in goes with it', async () => {
    const f = await addService('one', deps({ platform: 'linux' }))
    const older = readFileSync(f, 'utf8').replace(/\n# [^\n]*\nOOMPolicy=continue/, '')
    expect(older).not.toContain('OOMPolicy')
    writeFileSync(f, older)
    mkdirSync(`${f}.d`)
    writeFileSync(join(`${f}.d`, 'seeyourai-oom.conf'), '[Service]\nOOMPolicy=continue\n')
    expect(await removeOwnService('one', deps({ platform: 'linux' }))).toBe(f)
    expect(existsSync(`${f}.d`)).toBe(false)
  })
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
  test('held back (not signed in): the service is written, nothing is started', async () => {
    const up = await bringUp('one', true, deps(), { notNow: 'Claude is not signed in on this machine, so it was not started.' })
    expect(up).toEqual({ did: [expect.stringContaining('starts at login')], notStarted: 'Claude is not signed in on this machine, so it was not started.' })
    expect(existsSync(join(services, 'ai.seeyour.bot.one.plist'))).toBe(true)
    expect(calls.filter(c => c.startsWith('launchctl bootstrap') || c.startsWith('launchctl kickstart') || c === 'new one')).toEqual([])
    expect(sessions.has('one')).toBe(false)
  })

  test('stopAndRetire (uninstall): stopped and its service gone, its declaration and folder kept', async () => {
    await bringUp('one', true, deps())
    const r = await stopAndRetire('one', deps())
    expect(r.ok).toBe(true)
    expect(sessions.has('one')).toBe(false)
    expect(existsSync(join(services, 'ai.seeyour.bot.one.plist'))).toBe(false)
    expect(existsSync(join(home, 'bots', 'one.env'))).toBe(true)
    expect(existsSync(join(root, 'one'))).toBe(true)
    expect(r.did.join(' ')).not.toContain('starts again')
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
  test('one written before services asked for ProcessType (with its PATH) is still ours to remove', async () => {
    const f = await addService('one', deps())
    const now = readFileSync(f, 'utf8')
    // As the release before wrote it: the PATH block is followed by RunAtLoad.
    const [head, tail] = [now.slice(0, now.indexOf('\n  <!-- Interactive:')), now.slice(now.indexOf('\n  <key>RunAtLoad</key>'))]
    const before = head + tail
    expect(before).not.toContain('ProcessType')
    expect(before).toContain('<key>PATH</key>')
    writeFileSync(f, before)
    expect(await removeOwnService('one', deps())).toBe(f)
    // Changed by hand: kept.
    writeFileSync(f, before.replace('<true/>', '<false/>'))
    expect(await removeOwnService('one', deps())).toBeNull()
  })
  test('one written before services had a PATH is still ours to remove', async () => {
    const before = (env = '') => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>ai.seeyour.bot.one</string>

  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>exec ${env ? "'/h/other/bin/seeyourai'" : '"$HOME/.seeyourai/bin/seeyourai"'} launch one</string>
  </array>
${env}
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>

  <key>StandardOutPath</key>
  <string>/tmp/seeyourai.one.out.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/seeyourai.one.err.log</string>
</dict>
</plist>
`
    mkdirSync(services)
    const f = join(services, 'ai.seeyour.bot.one.plist')
    writeFileSync(f, before())
    expect(await removeOwnService('one', deps())).toBe(f)
    writeFileSync(f, before('\n  <key>EnvironmentVariables</key>\n  <dict><key>SEEYOURAI_HOME</key><string>/h/other</string></dict>\n'))
    const other = { seeyouraiHome: '/h/other', launcher: '/h/other/bin/seeyourai' }
    expect(await removeOwnService('one', deps(other))).toBe(f)
    writeFileSync(f, before().replace('<true/>', '<false/>'))
    expect(await removeOwnService('one', deps())).toBeNull()
  })
  test('a service file someone changed is kept', async () => {
    const f = await addService('one', deps())
    writeFileSync(f, readFileSync(f, 'utf8') + '\n')
    expect(await removeOwnService('one', deps())).toBeNull()
    expect(existsSync(f)).toBe(true)
  })
})
