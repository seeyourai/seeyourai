import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { daemonStatus, formatChecks, loginCheck, machineChecks, machineOk, type MachineCheck, type MachineDeps } from '../src/commands/machine-check.ts'
import { daemonOwner, daemonProof, ensureDaemonKey, NONCE_RE } from '../src/access/daemon-proof.ts'
import { olderThan } from '../src/lib/claude/claude-version.ts'
import { runSpeechSetup } from '../src/voice/speech-setup.ts'
import { mkdtempSync } from './tmp'

let root: string
const ok = { code: 0, stdout: '', stderr: '' }
let claudeVersion: string
let auth: string
let asked: string[]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'syai-machine-'))
  mkdirSync(join(root, 'bh', 'bots'), { recursive: true })
  mkdirSync(join(root, 'bh', '.watchdog'))
  writeFileSync(join(root, 'bh', '.watchdog', 'last_tick'), 'x')
  writeFileSync(join(root, 'unit.plist'), '')
  claudeVersion = '2.1.333'
  auth = '{"loggedIn":true,"email":"someone@example.com"}'
  asked = []
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const deps = (over: Partial<MachineDeps> = {}): MachineDeps => ({
  seeyouraiHome: join(root, 'bh'), port: 1, platform: 'darwin', home: root, uid: 501,
  env: { PATH: '/usual' },
  which: (bin, path) => (path.includes('/usual') ? `/usual/${bin}` : null),
  exec: async cmd => {
    asked.push(cmd.join(' '))
    if (cmd[1] === 'auth') return { ...ok, stdout: auth }
    if (cmd[0]!.endsWith('/claude')) return { ...ok, stdout: `${claudeVersion} (Claude Code)` }
    return { ...ok, stdout: 'x 3.6a' }
  },
  newestTurn: () => null,
  ollama: async () => ({ ok: true, models: 2 }),
  owner: async () => 'ours',
  tmuxPath: async () => null,
  unitPath: () => join(root, 'unit.plist'),
  unitDir: join(root, 'no-units'),
  exists: () => true,
  ...over,
})
const get = async (id: MachineCheck['id'], d: MachineDeps = deps()) => (await machineChecks(d)).find(c => c.id === id)!
const addBot = (extra = '') => writeFileSync(join(root, 'bh', 'bots', 'one.env'), `BOT_DIR=/srv/one\n${extra}`)

test('all good', async () => {
  const c = await machineChecks(deps())
  expect(c.filter(x => x.state !== 'ok')).toEqual([])
  expect(machineOk(c)).toBe(true)
  expect(formatChecks(c)).toContain('ready for agents')
})

test('an optional thing missing is not a failure; a required one is', async () => {
  expect(machineOk(await machineChecks(deps({ ollama: async () => ({ ok: false }) })))).toBe(true)
  expect(machineOk(await machineChecks(deps({ owner: async () => 'none' })))).toBe(false)
})

describe('programs', () => {
  test('not installed', async () => {
    expect(await get('claude', deps({ which: () => null }))).toMatchObject({ state: 'fail', fix: { command: 'curl -fsSL https://claude.ai/install.sh | bash' } })
  })
  test('installed where bots do not look', async () => {
    // Bots look in the usual folders (toolDirs), so: a folder only this shell has.
    const c = await get('bun', deps({ shell: true, env: { PATH: '/usual', SEEYOURAI_SHELL_PATH: '/odd' }, which: (b, p) => (p.includes('/odd') && b === 'bun' ? '/odd/bun' : null) }))
    expect(c.state).toBe('fail')
    expect(c.detail).toContain('not where agents look')
  })
  test("agents find it, this shell doesn't: the line to add", async () => {
    const d = { shell: true, env: { PATH: '/usual', SEEYOURAI_SHELL_PATH: '/bin' } }
    const c = await get('claude', deps(d))
    expect(c).toMatchObject({ state: 'warn', fix: { command: 'export PATH="/usual:$PATH"' } })
    expect(c.fix!.text).toContain('~/.zshrc')
    expect((await get('claude', deps({ ...d, env: { ...d.env, SSH_CONNECTION: 'x' } }))).fix!.text).toContain('~/.zshenv')
    expect((await get('cli', deps(d))).state).toBe('fail')
  })
  test('the command on PATH: seeyourai, or not', async () => {
    const d = { shell: true, env: { PATH: '/usual', SEEYOURAI_SHELL_PATH: '/shell' } }
    const on = (names: string[]) => (bin: string, path: string) => (path.includes('/shell') && names.includes(bin) ? `/shell/${bin}` : null)
    expect(await get('cli', deps({ ...d, which: on(['seeyourai']) }))).toMatchObject({ state: 'ok', detail: '/shell/seeyourai' })
    expect((await get('cli', deps({ ...d, which: on([]) }))).state).toBe('fail')
  })
  test('the PATH a running tmux server gives bots is the one that counts', async () => {
    expect((await get('claude', deps({ tmuxPath: async () => '/bare' }))).state).toBe('fail')
  })
  test('old versions', async () => {
    claudeVersion = '2.1.79'
    expect((await get('claude')).state).toBe('fail')
    claudeVersion = '2.1.80'
    expect((await get('claude')).state).toBe('warn')
    claudeVersion = '2.1.333'
    expect((await get('claude')).state).toBe('ok')
    claudeVersion = '2.1.400'
    const newer = await get('claude')
    expect(newer.state).toBe('warn')
    expect(newer.detail).toContain('not yet tested with this version')
    expect(newer.detail).toContain('tell the Steward')
    expect([olderThan('2.1.9', '2.1.80'), olderThan('2.10.0', '2.9.9'), olderThan('3.0', '2.9.9')]).toEqual([true, false, false])
  })
})

test("the service's memory has a row only while it is over: its own, or what the dashboard said when another program asks", async () => {
  const MB = 1024 ** 2
  expect(await get('dashboard-memory')).toBeUndefined()
  const row = await get('dashboard-memory', deps({ memoryOver: () => ({ bytes: 676 * MB, since: 0 }) }))
  expect(row).toMatchObject({ state: 'warn', required: false, detail: expect.stringContaining('now 676 MB'), fix: { command: 'seeyourai daemon restart' } })
  expect(await get('dashboard-memory', deps({ askDaemon: async () => [row] }))).toEqual(row)
})

describe('login', () => {
  const turn = (error: string | null, minAgo: number) => () => ({ ts: new Date(Date.now() - minAgo * 60_000).toISOString(), error, text: '' })
  test('what Claude last told a bot counts first', async () => {
    addBot()
    auth = '{"loggedIn":false}'
    expect((await get('login', deps({ newestTurn: turn(null, 5) }))).state).toBe('ok')
    auth = '{"loggedIn":true}'
    expect((await get('login', deps({ newestTurn: turn('authentication_failed', 60) }))).state).toBe('warn')
    auth = '{"loggedIn":false}'
    expect((await get('login', deps({ newestTurn: turn('authentication_failed', 60) }))).state).toBe('fail')
  })
  test('signed in a minute after a bot was told it is not: Claude Code is asked, not a 15-minute wait', async () => {
    addBot()
    auth = '{"loggedIn":true}'
    asked = []
    expect(await get('login', deps({ newestTurn: turn('authentication_failed', 1) }))).toMatchObject({ state: 'warn', detail: expect.stringContaining('says it is logged in') })
    expect(asked).toContain('/usual/claude auth status')
    auth = '{"loggedIn":false}'
    expect((await get('login', deps({ newestTurn: turn('authentication_failed', 1) }))).state).toBe('fail')
  })
  test("an Ollama bot's answer says nothing about Claude", async () => {
    addBot('BOT_PROVIDER=ollama\n')
    auth = '{"loggedIn":false}'
    expect((await get('login', deps({ newestTurn: turn(null, 5) }))).state).toBe('fail')
  })
  test('what Claude Code says; nothing of it is repeated', async () => {
    const c = await get('login')
    expect(c.state).toBe('ok')
    expect(JSON.stringify(await machineChecks(deps()))).not.toContain('someone@example.com')
    auth = '{"loggedIn":false}'
    expect((await get('login')).state).toBe('fail')
  })
  test('no answer, or an old claude without the command: unknown', async () => {
    for (const a of ['', 'error: unknown command auth', '{}', 'null']) {
      auth = a
      expect((await get('login')).state, a).toBe('unknown')
    }
  })
  const ssh = { PATH: '/usual', SSH_CONNECTION: 'x' }
  const theirs = (state: MachineCheck['state']) => async (): Promise<MachineCheck[]> => [{ id: 'login', label: '', required: true, state, detail: 'Theirs.' }]
  test('over SSH on macOS, logged out is unknown, not a fact', async () => {
    auth = '{"loggedIn":false}'
    const c = await machineChecks(deps({ env: ssh }))
    expect(c.find(x => x.id === 'login')).toMatchObject({ state: 'unknown' })
    expect(machineOk(c)).toBe(true)
    expect((await get('login')).state).toBe('fail') // at the machine it is a fact
    expect((await get('login', deps({ env: ssh, platform: 'linux' }))).state).toBe('fail')
    auth = '{"loggedIn":true}'
    expect((await get('login', deps({ env: ssh }))).state).toBe('ok')
  })
  test('over SSH the dashboard is asked, and only then', async () => {
    auth = '{"loggedIn":false}'
    expect(await get('login', deps({ env: ssh, askDaemon: theirs('ok') }))).toMatchObject({ state: 'ok', detail: expect.stringContaining('Asked the dashboard') })
    expect((await get('login', deps({ env: ssh, askDaemon: theirs('fail') }))).state).toBe('fail')
    expect((await get('login', deps({ env: ssh, askDaemon: theirs('unknown') }))).detail).toContain('Over SSH')
    for (const askDaemon of [async () => null, async () => { throw new Error('x') }]) expect((await get('login', deps({ env: ssh, askDaemon }))).state).toBe('unknown')
    expect((await get('login', deps({ askDaemon: theirs('ok') }))).state).toBe('fail')
  })
  test('logged out: the one sign-in instruction', async () => {
    auth = '{"loggedIn":false}'
    const c = await get('login')
    expect(c.fix?.command).toBe('claude auth login')
    expect(c.fix?.text).toContain('setup page')
  })
  test('no Claude Code: not checked yet, rather than a guess', async () => {
    expect(await get('login', deps({ which: () => null }))).toMatchObject({ state: 'unknown', detail: expect.stringContaining('installed') })
  })
  test('loginCheck: that row alone, and nothing else is looked at', async () => {
    auth = '{"loggedIn":false}'
    asked = []
    const { seeyouraiHome, ...rest } = deps()
    const c = await loginCheck({ seeyouraiHome, ...rest, owner: async () => { throw new Error('the dashboard is not asked') } })
    expect(c).toMatchObject({ id: 'login', label: 'Logged in to Claude', state: 'fail' })
    expect(asked).toEqual(['/usual/claude auth status'])
    auth = '{"loggedIn":true}'
    expect((await loginCheck(deps())).state).toBe('ok')
  })
  test('a password is never asked for', async () => {
    await machineChecks(deps({ env: { PATH: '/usual', SSH_CONNECTION: 'x' } }))
    auth = '{"loggedIn":false}'
    await machineChecks(deps({ env: { PATH: '/usual', SSH_CONNECTION: 'x' } }))
    expect(asked.filter(c => c.startsWith('security'))).toEqual([])
  })
})

describe('speech to text', () => {
  const none = { exists: (p: string) => p.endsWith('/brew'), env: { PATH: '/usual' } }
  test('missing: says what, is not a failure, and has the command that sets it up', async () => {
    const c = await machineChecks(deps(none))
    expect(machineOk(c)).toBe(true)
    const s = c.find(x => x.id === 'speech')!
    expect(s).toMatchObject({ state: 'warn', required: false, fix: { command: 'seeyourai speech setup' } })
    expect(s.detail).toContain('ffmpeg: not installed')
    expect(s.fix!.text).toContain('488 MB')
  })
  test('what it cannot install itself: the one thing to do, or where to read them all', async () => {
    const linux = { platform: 'linux' as const, env: {}, exists: () => false }
    expect((await get('speech', deps({ ...linux, osRelease: () => 'ID=arch' }))).fix!.command).toBe('sudo pacman -S ffmpeg whisper-cpp')
    expect((await get('speech', deps({ ...linux, osRelease: () => 'ID=fedora' }))).fix!.command).toBe('seeyourai speech')
    expect((await get('speech', deps({ platform: 'darwin', env: {}, exists: () => false }))).fix!.command).toContain('Homebrew/install')
  })
  test('a setting that points at nothing is named', async () => {
    const s = await get('speech', deps({ env: { PATH: '/usual', SEEYOURAI_FFMPEG: '/x/ffmpeg' }, exists: p => !p.startsWith('/x') }))
    expect(s.fix!.text).toContain('SEEYOURAI_FFMPEG points at /x/ffmpeg')
    expect(s.fix!.text).toContain('There is one at')
  })
  test("the dashboard's own answer wins: it has the settings, and its own PATH", async () => {
    const theirs = (state: 'ok' | 'warn'): MachineCheck => ({ id: 'speech', label: 'Speech to text', required: false, state, detail: 'theirs' })
    expect((await get('speech', deps({ ...none, askDaemon: async () => [theirs('ok')] }))).state).toBe('ok')
    // Found, but only on this shell's PATH.
    const onPath = { env: { PATH: '/odd' }, exists: (p: string) => p.startsWith('/odd') || p.endsWith('.bin') }
    expect((await get('speech', deps({ ...onPath, askDaemon: async () => [theirs('warn')] }))).detail).toBe('theirs')
    expect((await get('speech', deps(onPath))).state).toBe('ok')
    expect((await get('speech', deps({ askDaemon: async () => [theirs('warn')] }))).detail).toBe('What Talk needs to hear you is here.')
  })
  test('how the last try ended: worked, did not, none, or of something that is not there any more', async () => {
    const home = join(root, 'speech')
    const dirs = [join(home, 'bin')]
    const model = join(home, '.local/share/whisper')
    mkdirSync(dirs[0]!, { recursive: true })
    mkdirSync(model, { recursive: true })
    for (const t of ['ffmpeg', 'whisper-cli']) writeFileSync(join(dirs[0]!, t), '', { mode: 0o755 })
    writeFileSync(join(model, 'ggml-small.en.bin'), 'lmgg')
    const row = () => get('speech', deps({ home, toolDirs: dirs, env: {}, exists: undefined }))
    const run = (check: () => Promise<{ text: string; empty: boolean; ms: number }>) =>
      runSpeechSetup({ platform: 'darwin', arch: 'arm64', home, dirs, env: {}, check }, () => {}, new AbortController().signal).catch(() => {})
    expect(await row()).toMatchObject({ state: 'ok', detail: 'What Talk needs to hear you is here.' })
    await run(async () => ({ text: '', empty: true, ms: 1 }))
    expect(await row()).toMatchObject({ state: 'ok', detail: 'Talk can hear you.' })
    await run(async () => { throw new Error('whisper exited 3') })
    expect(await row()).toMatchObject({ state: 'warn', detail: expect.stringContaining('whisper exited 3'), fix: { command: expect.any(String) } })
    writeFileSync(join(dirs[0]!, 'whisper-cli'), 'another')
    expect(await row()).toMatchObject({ state: 'ok', detail: 'What Talk needs to hear you is here.' })
  })
})

describe('tick', () => {
  test('recent, stale, never', async () => {
    expect((await get('cron')).state).toBe('ok')
    const f = join(root, 'bh', '.watchdog', 'last_tick')
    const old = Date.now() / 1000 - 3600
    utimesSync(f, old, old)
    expect(await get('cron')).toMatchObject({ state: 'fail', fix: { command: 'seeyourai background on' } })
    rmSync(f)
    expect((await get('cron')).detail).toContain('never')
  })
})

describe('dashboard service', () => {
  test('not installed, not answering, not loaded', async () => {
    expect(await get('daemon', deps({ unitPath: () => join(root, 'none') }))).toMatchObject({ state: 'fail', fix: { command: './install.sh --with-daemon' } })
    expect((await get('daemon', deps({ owner: async () => 'none' }))).fix!.command).toBe('seeyourai daemon start')
    expect((await get('daemon', deps({ exec: async () => ({ ...ok, code: 113 }) }))).state).toBe('fail')
  })
  test("another home's service is not the answer, nor reinstalling it", async () => {
    const unit = () => ({ whose: 'other' as const, file: '/f', port: 4300, why: '/f is the dashboard of /x, not of /y, and was left alone.' })
    const up = await get('daemon', deps({ unit }))
    expect(up).toMatchObject({ state: 'unknown' })
    expect(up.detail).toContain('dashboard of /x')
    const down = await get('daemon', deps({ unit, owner: async () => 'none' }))
    expect(down.state).toBe('fail')
    expect(down.fix!.command).toBe('seeyourai dashboard --port 1')
    // Its port is not this one's to take.
    expect((await get('daemon', deps({ unit, port: 4300, owner: async () => 'none' }))).fix!.command).toBe('seeyourai dashboard --port 4400')
    expect((await get('daemon', deps({ unit, owner: async () => 'other' }))).fix!.command).toBe('seeyourai dashboard --port 101')
  })
  test("somebody else's is said", async () => {
    expect((await get('daemon', deps({ owner: async () => 'other' }))).detail).toContain('another account')
  })
  test('no systemd --user (a container, WSL, a minimal VM): a background process, and one way to start it', async () => {
    const linux = { platform: 'linux' as const, servicesUp: async () => false }
    for (const unitPath of [() => join(root, 'unit.plist'), () => join(root, 'none')]) {
      const up = await get('daemon', deps({ ...linux, unitPath }))
      expect(up).toMatchObject({ state: 'warn', detail: expect.stringContaining('Running as a background process. This machine has no working systemd --user') })
      const down = await get('daemon', deps({ ...linux, unitPath, owner: async () => 'none' }))
      expect(down).toMatchObject({ state: 'fail', fix: { command: 'seeyourai daemon start' } })
      expect(down.detail).toContain('no working systemd --user')
    }
    // Not installed as a service where there is a manager: install it, as fits this install.
    expect((await get('daemon', deps({ unitPath: () => join(root, 'none'), binary: '/b/seeyourai', owner: async () => 'none' }))).fix!.command).toContain('install.sh | bash')
    expect((await get('daemon', deps({ unitPath: () => join(root, 'none'), binary: null, owner: async () => 'none' }))).fix!.command).toBe('./install.sh --with-daemon')
  })
  test('background process: the tick is only named as the restarter when it is running', async () => {
    const linux = { platform: 'linux' as const, servicesUp: async () => false }
    expect((await get('daemon', deps(linux))).detail).toContain('Background running starts it again')
    rmSync(join(root, 'bh', '.watchdog', 'last_tick'))
    const said = (await get('daemon', deps(linux))).detail
    expect(said).toContain('Background running is not on')
    expect(said).not.toContain('tick starts it again')
  })
  test('no service manager known at all: running is fine; down says how to start it', async () => {
    expect(await get('daemon', deps({ unitPath: () => null }))).toMatchObject({ state: 'ok' })
    expect(await get('daemon', deps({ unitPath: () => null, owner: async () => 'none' }))).toMatchObject({ state: 'fail', fix: { command: 'seeyourai daemon start' } })
  })
})

describe('daemon status', () => {
  test('agrees with doctor, and exits 3 when it is not running', async () => {
    const check = await get('daemon', deps({ platform: 'linux', servicesUp: async () => false, owner: async () => 'none' }))
    const down = daemonStatus('none', check, 4300)
    expect(down.code).toBe(3)
    expect(down.text).toContain('daemon: not running on port 4300')
    expect(down.text).toContain('seeyourai daemon start')
    expect(down.text).not.toContain('install.sh')
    const up = daemonStatus('ours', await get('daemon'), 4300)
    expect(up).toEqual({ code: 0, text: 'daemon: running at http://localhost:4300  (dashboard + /api + /mcp)\n' })
    expect(daemonStatus('other', check, 4300).code).toBe(3)
  })
  test('a binary install is never told to run ./install.sh', async () => {
    const check = await get('daemon', deps({ unitPath: () => join(root, 'none'), binary: '/b/seeyourai', owner: async () => 'none' }))
    expect(daemonStatus('none', check, 4300).text).not.toContain('./install.sh')
  })
  test('only the asked check is made', async () => {
    const c = await machineChecks(deps({ only: ['daemon'] }))
    expect(c.map(x => x.id)).toEqual(['daemon'])
  })
})

describe('services after logout (Linux)', () => {
  const linger = (stdout: string, code = 0) => deps({
    platform: 'linux', servicesUp: async () => true, env: { PATH: '/usual', USER: 'demo' },
    exec: async cmd => { asked.push(cmd.join(' ')); return cmd[0] === 'loginctl' ? { code, stdout, stderr: code ? 'Failed to connect to bus' : '' } : { ...ok, stdout: 'x 3.6a' } },
  })
  test('Linger=no warns, with the line that fixes it; nothing is changed', async () => {
    const c = await get('linger', linger('Linger=no'))
    expect(c).toMatchObject({ state: 'warn', required: false, fix: { command: 'sudo loginctl enable-linger $USER' } })
    expect(c.detail).toContain('stop when you log out')
    expect(asked).toContain('loginctl show-user demo -p Linger')
    expect(asked.some(a => a.includes('enable-linger'))).toBe(false)
  })
  test('Linger=yes is fine; no answer is unknown', async () => {
    expect((await get('linger', linger('Linger=yes'))).state).toBe('ok')
    expect((await get('linger', linger('', 1))).state).toBe('unknown')
  })
  test('not asked on macOS, nor where there is no systemd --user', async () => {
    expect((await machineChecks(deps())).some(c => c.id === 'linger')).toBe(false)
    expect((await machineChecks(deps({ platform: 'linux', servicesUp: async () => false }))).some(c => c.id === 'linger')).toBe(false)
  })
})

describe('tmux, where it is not', () => {
  test('Linux: the install command for the package manager there; Homebrew first', async () => {
    const none = (has: string[]) => deps({ platform: 'linux', servicesUp: async () => true, which: (bin, p) => (has.includes(bin) && p.includes('/usual') ? `/usual/${bin}` : null) })
    expect((await get('tmux', none(['apt-get']))).fix!.command).toBe('sudo apt-get install -y tmux')
    expect((await get('tmux', none(['brew', 'apt-get']))).fix!.command).toBe('brew install tmux')
  })
  test('Linuxbrew counts as a usual place', async () => {
    const at = '/home/linuxbrew/.linuxbrew/bin'
    const c = await get('tmux', deps({ platform: 'linux', servicesUp: async () => true, env: { PATH: '/usr/bin' }, which: (bin, p) => (bin === 'tmux' && p.split(':').includes(at) ? `${at}/tmux` : null) }))
    expect(c.detail).not.toContain('Not installed')
    expect(c.detail).toContain(at)
  })
})

test('a check that blows up is unknown, and the others still answer', async () => {
  const c = await machineChecks(deps({ ollama: async () => { throw new Error('boom') } }))
  expect(c.find(x => x.id === 'ollama')).toMatchObject({ state: 'unknown' })
  expect(c).toHaveLength(12)
})

test('units whose stop would end every bot', async () => {
  const unitDir = join(root, 'units')
  mkdirSync(unitDir)
  const unit = (name: string, run: string, more = '') => writeFileSync(join(unitDir, `${name}.service`), `# KillMode=process\n[Service]\nExecStart=${run}\n${more}`)
  unit('good', '/x/seeyourai launch one', 'KillMode=process\n')
  unit('else', '/usr/bin/thing launch one')
  expect(await get('units', deps({ platform: 'linux', unitDir }))).toBeUndefined()
  unit('old', '/x/seeyourai launch two')
  unit('daemon', '/x/bun /x/seeyourai/src/cli.ts internal daemon', 'KillMode=control-group\n')
  const c = await get('units', deps({ platform: 'linux', unitDir }))
  expect(c).toMatchObject({ state: 'warn', required: false, fix: { command: 'systemctl --user daemon-reload' } })
  expect(c.detail).toMatch(/daemon\.service.*old\.service/)
  expect(c.detail).not.toMatch(/good|else/)
  expect(await get('units', deps({ unitDir }))).toBeUndefined() // not macOS
})

test('a bot service that cannot find tmux: its bot never starts at login', async () => {
  const unitDir = join(root, 'LaunchAgents')
  mkdirSync(unitDir)
  addBot()
  const plist = (env = '') => writeFileSync(join(unitDir, 'ai.seeyour.bot.one.plist'), `<plist version="1.0"><dict>
  <key>Label</key><string>ai.seeyour.bot.one</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>-lc</string><string>exec "$HOME/.seeyourai/bin/seeyourai" launch one</string></array>
  ${env}</dict></plist>`)
  const tmuxIn = (dir: string) => deps({ unitDir, env: { PATH: `/usual:${dir}` }, which: (bin, p) => (bin === 'tmux' ? (p.split(':').includes(dir) ? `${dir}/tmux` : null) : p.includes('/usual') ? `/usual/${bin}` : null) })
  plist()
  // Homebrew's is found without a PATH in the plist: seeyourai looks there itself.
  expect(await get('services', tmuxIn('/opt/homebrew/bin'))).toBeUndefined()
  const c = await get('services', tmuxIn('/opt/local/bin'))
  expect(c).toMatchObject({ state: 'warn', required: false })
  expect(c.detail).toContain(join(unitDir, 'ai.seeyour.bot.one.plist'))
  expect(c.fix!.text).toContain('Add /opt/local/bin to the PATH')
  plist('<key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/local/bin:/usr/bin:/bin</string></dict>')
  expect(await get('services', tmuxIn('/opt/local/bin'))).toBeUndefined()
  // A unit with a PATH that has no tmux.
  writeFileSync(join(unitDir, 'seeyourai-one.service'), '[Service]\nEnvironment=PATH=/usr/bin:/bin\nExecStart=%h/.seeyourai/bin/seeyourai launch one\n')
  expect((await get('services', { ...tmuxIn('/opt/local/bin'), platform: 'linux' })).detail).toContain('seeyourai-one.service')
})

needs('listen').describe('whose daemon', () => {
  const serve = (key: string | null) => Bun.serve({ port: 0, hostname: 'localhost', fetch: r => {
    const n = new URL(r.url).searchParams.get('nonce') ?? ''
    return Response.json({ ok: true, service: 'seeyourai', ...(key && NONCE_RE.test(n) ? { proof: daemonProof(key, n) } : {}) })
  } })
  test('ours, another home, an older daemon, none', async () => {
    const key = ensureDaemonKey(join(root, 'bh'))!
    expect(statSync(join(root, 'bh', '.watchdog', 'daemon-key')).mode & 0o777).toBe(0o600)
    expect(ensureDaemonKey(join(root, 'bh'))).toBe(key)
    const s = [serve(key), serve(ensureDaemonKey(join(root, 'other'))!), serve(null)]
    try {
      expect(await Promise.all(s.map(x => daemonOwner(x.port!, join(root, 'bh'))))).toEqual(['ours', 'other', 'unknown'])
      expect(await daemonOwner(s[0]!.port!, join(root, 'keyless'))).toBe('other')
    } finally {
      s.forEach(x => x.stop(true))
    }
    expect(await daemonOwner(1, join(root, 'bh'))).toBe('none')
  })
})

test('channel messages: typed instead is a warning, lost or a launch command error is a failure', async () => {
  const bot = (name: string, extra = '') => {
    const dir = join(root, name)
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    writeFileSync(join(root, 'bh', 'bots', `${name}.env`), `BOT_DIR=${dir}\n${extra}`)
    return (rec: object) => writeFileSync(join(dir, '.watchdog', 'channel-delivery.json'), JSON.stringify({ server: 'web', at: new Date().toISOString(), ...rec }))
  }
  const off = { outcome: 'unavailable', kind: 'policy', reason: 'channels not enabled by org policy (set channelsEnabled: true in managed settings)' }
  expect(await get('channels')).toMatchObject({ state: 'ok', required: false })
  bot('one')(off)
  bot('two', 'BOT_DELIVERY=typed') // by choice: nothing to say
  bot('pip', 'BOT_PROVIDER=ollama')(off) // its own way
  expect(await get('channels')).toMatchObject({ state: 'warn', detail: 'one: delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)' })
  bot('three', 'BOT_DELIVERY=channels')(off)
  const lost = await get('channels')
  expect(lost.state).toBe('fail')
  expect(lost.detail).toContain('three: delivery: channels — but channels off for your organization (set channelsEnabled: true in managed settings), so messages are lost (set BOT_DELIVERY=auto)')
  bot('three')({ outcome: 'config-error', kind: 'session', reason: 'server web not in --channels list for this session' })
  expect((await get('channels')).detail).toContain('three: delivery: channels — error: web: server web not in --channels list for this session')
  // Optional: the machine is still ready for bots.
  expect(machineOk(await machineChecks(deps()))).toBe(true)
})
