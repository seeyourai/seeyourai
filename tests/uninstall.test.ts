// `seeyourai uninstall`, against a throwaway home: launchctl, systemctl and crontab are a fake
// that keeps their state in memory, files are real but all in a temp dir. Nothing on this
// machine is touched, and nothing waits.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { BackgroundDeps } from '../src/service/daemon-background.ts'
import { registerTick } from '../src/service/register-cron.ts'
import { declaredBotsHere, INSTALLED, PATH_MARKER, pathLines, realFs, uninstall, type BotHere, type Exec, type UninstallDeps, type UninstallFs } from '../src/service/uninstall.ts'
import { daemonUnit } from '../src/service/daemon-unit.ts'
import { mkdtempSync } from './tmp'

const REPO = join(import.meta.dir, '..')
const BEGIN = '# >>> SEEYOURAI TICK (managed by seeyourai; do not edit) >>>'
const END = '# <<< SEEYOURAI TICK <<<'
const ok = { code: 0, stdout: '', stderr: '' }

let dir: string, user: string, sya: string
let tab: string | null, tabErr: string | null
let loaded: Set<string>, active: Set<string>, alive: Set<number>
let calls: string[], stopped: string[], failing: string | null, servicesUp: boolean

const exec: Exec = async (cmd, o) => {
  const line = cmd.join(' ')
  calls.push(line)
  if (failing && line.includes(failing)) return { code: 1, stdout: '', stderr: 'it said no' }
  if (cmd[0] === 'crontab') {
    if (cmd[1] === '-l') return tabErr ? { code: 1, stdout: '', stderr: tabErr } : tab === null ? { code: 1, stdout: '', stderr: 'no crontab for demo' } : { code: 0, stdout: tab, stderr: '' }
    if (cmd[1] === '-') tab = o!.stdin!
    if (cmd[1] === '-r') tab = null
    return ok
  }
  if (cmd[0] === 'launchctl') {
    const id = cmd.at(-1)!.split('/').at(-1)!.replace(/\.plist$/, '')
    if (cmd[1] === 'print') return { code: loaded.has(id) ? 0 : 113, stdout: '', stderr: '' }
    if (cmd[1] === 'bootout') loaded.delete(id)
    return ok
  }
  if (cmd[0] === 'systemctl') {
    const unit = cmd.at(-1)!
    if (cmd[2] === 'show') return { code: 0, stdout: `ActiveState=${active.has(unit) ? 'active' : 'inactive'}\nKillMode=process\n`, stderr: '' }
    if (cmd[2] === 'is-active') return { code: active.has(unit) ? 0 : 3, stdout: active.has(unit) ? 'active' : 'inactive', stderr: '' }
    if (cmd[2] === 'disable') active.delete(unit)
    return ok
  }
  return ok
}
/** As execCapture reads it for install-cron: trimmed. */
const trimmed: Exec = async (cmd, o) => {
  const r = await exec(cmd, o)
  return { ...r, stdout: r.stdout.trim(), stderr: r.stderr.trim() }
}

const background: BackgroundDeps = {
  spawn: () => 0,
  alive: pid => alive.has(pid),
  command: async pid => (alive.has(pid) ? 'seeyourai internal daemon --port 4300 --background' : ''),
  kill: pid => void alive.delete(pid),
  running: async () => false,
  portPid: async () => null,
  pause: async () => {},
}

const env = () => ({ SEEYOURAI_LAUNCHAGENTS: join(dir, 'agents'), SEEYOURAI_SYSTEMD_USER: join(dir, 'units') })
let bots: BotHere[]

function deps(over: Partial<UninstallDeps> = {}): UninstallDeps {
  const platform = over.platform ?? 'linux'
  const e = over.env ?? env()
  return {
    platform, home: user, seeyouraiHome: sya, env: e, uid: 501, exec, fs: realFs,
    bots: { declared: async () => bots, stop: async name => (stopped.push(name), [`stopped ${name}`]) },
    unit: () => daemonUnit({ platform, env: e, home: user }),
    servicesUp: async () => servicesUp,
    background, binary: null, pause: async () => {},
    ...over,
  }
}

async function run(o: { purge?: boolean; dryRun?: boolean; yes?: boolean; answer?: boolean | null } = {}, over: Partial<UninstallDeps> = {}) {
  let out = ''
  const asked: string[] = []
  const answer = o.answer === undefined ? true : o.answer
  const code = await uninstall({ purge: !!o.purge, dryRun: !!o.dryRun, yes: o.yes ?? true }, deps(over), {
    out: t => void (out += t),
    confirm: answer === null ? null : async q => (asked.push(q), answer),
  })
  return { code, out, asked }
}

const put = (p: string, text: string, mode = 0o644) => {
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, text, { mode })
  return p
}
const template = (f: string) => readFileSync(join(REPO, 'src', 'templates', 'services', f), 'utf8')
const cronBlock = (bin: string) => [BEGIN, 'PATH=/usr/bin:/bin', `* * * * * ${bin} tick`, END].join('\n')

/** Every file and link under `root`, with what it holds: what a person would see is left. */
function tree(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e)
      const st = lstatSync(p)
      if (st.isDirectory()) walk(p)
      else out[relative(root, p)] = st.isSymbolicLink() ? `-> ${readlinkSync(p)}` : readFileSync(p, 'utf8')
    }
  }
  if (existsSync(root)) walk(root)
  return out
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-uninstall-')))
  user = join(dir, 'user')
  sya = join(user, '.seeyourai')
  mkdirSync(user)
  tab = null
  tabErr = null
  loaded = new Set()
  active = new Set()
  alive = new Set()
  calls = []
  stopped = []
  failing = null
  servicesUp = true
  bots = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** What a release install leaves: the binary, the runtime it wrote out, the PATH line, settings. */
function released() {
  put(join(sya, 'bin', 'seeyourai'), 'ELF', 0o755)
  put(join(sya, 'runtime', '2026.12.7', 'skills', 'a.md'), 'skill')
  put(join(sya, 'config'), 'SEEYOURAI_PORT=4300\n')
  put(join(user, '.bashrc'), `alias ll='ls -l'\n${pathLines(join(sya, 'bin'))}export EDITOR=vi\n`)
}

describe('macOS: launchd', () => {
  test('the tick and the dashboard are booted out, then their files go; a bot is stopped first', async () => {
    released()
    const agent = put(join(dir, 'agents', 'ai.seeyour.daemon.plist'), template('macos/ai.seeyour.daemon.plist.example'))
    const tick = put(join(dir, 'agents', 'ai.seeyour.tick.plist'), `<plist><dict><key>ProgramArguments</key>\n<array>\n<string>${sya}/bin/seeyourai</string>\n<string>tick</string></array></dict></plist>`)
    loaded = new Set(['ai.seeyour.daemon', 'ai.seeyour.tick'])
    bots = [{ name: 'helperbot', dir: join(user, 'bots', 'helperbot'), session: 'helperbot', running: true, services: [] }]
    mkdirSync(bots[0]!.dir, { recursive: true })
    const r = await run({}, { platform: 'darwin' })
    expect(r.code).toBe(0)
    expect(loaded.size).toBe(0)
    expect(calls).toContain('launchctl bootout gui/501/ai.seeyour.tick')
    expect(calls).toContain('launchctl bootout gui/501/ai.seeyour.daemon')
    // The tick goes before the bots, the bots before the dashboard.
    expect(r.out.indexOf('the tick:')).toBeLessThan(r.out.indexOf('agent helperbot'))
    expect(r.out.indexOf('agent helperbot')).toBeLessThan(r.out.indexOf('the dashboard service'))
    expect(stopped).toEqual(['helperbot'])
    for (const f of [agent, tick, join(sya, 'bin', 'seeyourai'), join(sya, 'runtime')]) expect(existsSync(f)).toBe(false)
    expect(readFileSync(join(user, '.bashrc'), 'utf8')).toBe(`alias ll='ls -l'\nexport EDITOR=vi\n`)
    expect(existsSync(join(sya, 'config'))).toBe(true)
    expect(existsSync(bots[0]!.dir)).toBe(true)
    expect(r.out).toContain('seeyourai is uninstalled.')
    expect(r.out).toContain('run seeyourai uninstall --purge instead')
  })

  test('a bootout that does not take is a failure, and the file stays', async () => {
    const agent = put(join(dir, 'agents', 'ai.seeyour.daemon.plist'), template('macos/ai.seeyour.daemon.plist.example'))
    loaded = new Set(['ai.seeyour.daemon'])
    failing = 'bootout'
    const r = await run({}, { platform: 'darwin' })
    expect(r.code).toBe(1)
    expect(r.out).toContain('FAILED:')
    expect(r.out).toContain('did not unload it')
    expect(existsSync(agent)).toBe(true)
  })

  test("another home's tick and dashboard are left alone", async () => {
    const other = template('macos/ai.seeyour.daemon.plist.example').replace(/<key>EnvironmentVariables<\/key>\s*<dict>/, m => `${m}\n    <key>SEEYOURAI_HOME</key>\n    <string>${dir}/other</string>`)
    expect(other).toContain(`${dir}/other`)
    const agent = put(join(dir, 'agents', 'ai.seeyour.daemon.plist'), other)
    const r = await run({}, { platform: 'darwin' })
    expect(existsSync(agent)).toBe(true)
    expect(r.out).toContain('Left alone:')
    expect(r.out).toContain(`dashboard of ${dir}/other`)
  })
})

describe('Linux: systemd --user', () => {
  test('disabled and stopped, its file removed, systemd reloaded; the command it ran goes too', async () => {
    const bindir = join(dir, 'local bin')
    put(join(bindir, 'seeyourai'), 'ELF', 0o755)
    const unit = put(join(dir, 'units', 'seeyourai-daemon.service'), template('linux/seeyourai-daemon.service.example').replace('%h/.seeyourai/bin/seeyourai', `"${bindir}/seeyourai"`))
    active.add('seeyourai-daemon')
    const r = await run()
    expect(r.code).toBe(0)
    expect(calls).toContain('systemctl --user disable --now seeyourai-daemon')
    expect(calls.indexOf('systemctl --user daemon-reload')).toBeGreaterThan(calls.indexOf('systemctl --user disable --now seeyourai-daemon'))
    expect(existsSync(unit)).toBe(false)
    expect(existsSync(join(bindir, 'seeyourai'))).toBe(false)
    expect(existsSync(bindir)).toBe(true) // a folder install did not make stays
  })

  test("its seeyourai-oom.conf goes with it, and an owner's drop-in stays", async () => {
    const unit = put(join(dir, 'units', 'seeyourai-daemon.service'), template('linux/seeyourai-daemon.service.example'))
    const ours = put(join(`${unit}.d`, 'seeyourai-oom.conf'), '[Service]\nOOMPolicy=continue\n')
    const theirs = put(join(`${unit}.d`, 'override.conf'), '[Service]\nNice=5\n')
    const r = await run()
    expect(r.code).toBe(0)
    expect(r.out).toContain(ours)
    expect(existsSync(ours)).toBe(false)
    expect(existsSync(theirs)).toBe(true)
  })

  test('a unit that could end every bot is not stopped', async () => {
    const unit = put(join(dir, 'units', 'seeyourai-daemon.service'), template('linux/seeyourai-daemon.service.example'))
    active.add('seeyourai-daemon')
    const r = await run({}, {
      exec: async (cmd, o) => (cmd[2] === 'show' ? { code: 0, stdout: 'ActiveState=active\nKillMode=control-group\n', stderr: '' } : exec(cmd, o)),
    })
    expect(r.code).toBe(1)
    expect(r.out).toContain('KillMode=control-group')
    expect(calls).not.toContain('systemctl --user disable --now seeyourai-daemon')
    expect(existsSync(unit)).toBe(true)
  })

  test('no systemd --user to ask: the file just goes', async () => {
    servicesUp = false
    const unit = put(join(dir, 'units', 'seeyourai-daemon.service'), template('linux/seeyourai-daemon.service.example'))
    expect((await run()).code).toBe(0)
    expect(existsSync(unit)).toBe(false)
    expect(calls.filter(c => c.startsWith('systemctl'))).toEqual([])
  })
})

describe('Linux: in the background', () => {
  test('the background dashboard is stopped and its pid file goes', async () => {
    released()
    put(join(sya, '.watchdog', 'daemon.pid'), '4242\n')
    alive.add(4242)
    const r = await run()
    expect(r.code).toBe(0)
    expect(r.out).toContain('the dashboard running in the background (pid 4242)')
    expect(alive.has(4242)).toBe(false)
    expect(existsSync(join(sya, '.watchdog', 'daemon.pid'))).toBe(false)
  })
  test('one that will not stop is a failure', async () => {
    put(join(sya, '.watchdog', 'daemon.pid'), '4242\n')
    alive.add(4242)
    const r = await run({}, { background: { ...background, kill: () => {} } })
    expect(r.code).toBe(1)
    expect(r.out).toContain('kill -9 4242')
  })
})

describe('the crontab', () => {
  test('only the tick block goes, every other byte stays, through a real install-cron', async () => {
    const before = 'MAILTO=""\n# my own\n0 3 * * * /usr/bin/backup --quiet\n\n15 * * * *  /opt/x   # two spaces\n'
    tab = before
    // install-cron reads the crontab trimmed (execCapture); uninstall reads it as it is.
    await registerTick(join(sya, 'bin', 'seeyourai'), { platform: 'linux', env: {}, home: user, path: '/usr/bin:/bin', exec: trimmed })
    expect(tab).toContain(BEGIN)
    const r = await run()
    expect(r.code).toBe(0)
    expect(tab!).toBe(before)
  })
  test('with SEEYOURAI_HOME set, the line is still found to be ours', async () => {
    tab = '0 3 * * * /usr/bin/true\n'
    const elsewhere = join(dir, 'h')
    await registerTick(join(elsewhere, 'bin', 'seeyourai'), { platform: 'linux', env: { SEEYOURAI_HOME: elsewhere }, home: user, path: '/usr/bin:/bin', exec: trimmed })
    expect(tab).toContain(`SEEYOURAI_HOME=${elsewhere}`)
    // Not this home's: it stays.
    expect((await run()).out).toContain('stays')
    expect(tab).toContain(BEGIN)
    expect((await run({}, { seeyouraiHome: elsewhere })).code).toBe(0)
    expect(tab!).toBe('0 3 * * * /usr/bin/true\n')
  })
  test('the tick was all of it: the crontab is removed, not left empty', async () => {
    tab = `${cronBlock(join(sya, 'bin', 'seeyourai'))}\n`
    expect((await run()).code).toBe(0)
    expect(tab).toBeNull()
    expect(calls).toContain('crontab -r')
  })
  test('one that cannot be read, or a block with no end, is never rewritten', async () => {
    tabErr = 'crontab: permission denied'
    let r = await run()
    expect(r.code).toBe(1)
    expect(r.out).toContain('Your crontab could not be read')
    tabErr = null
    tab = `0 3 * * * /usr/bin/true\n${BEGIN}\n* * * * * x tick\n`
    r = await run()
    expect(r.code).toBe(1)
    expect(r.out).toContain('without its end marker')
    expect(calls.filter(c => c === 'crontab -' || c === 'crontab -r')).toEqual([])
  })
})

describe('what stays', () => {
  async function declared() {
    put(join(sya, 'bots', 'helperbot.env'), `BOT_DIR=${join(user, 'bots', 'helperbot')}\nBOT_CMD='claude'\n`)
    put(join(sya, 'bots', 'demo.env'), `BOT_CMD='claude'\n`) // lives in <home>/checkouts/demo
    put(join(user, 'bots', 'helperbot', 'memory', 'a.md'), 'a fact')
    put(join(sya, 'checkouts', 'demo', 'memory', 'b.md'), 'another')
    put(join(sya, 'channels', 'helperbot', 'telegram', '.env'), 'TELEGRAM_BOT_TOKEN=x\n')
    bots = await declaredBotsHere(sya, { hasSession: async s => s === 'helperbot', services: async () => [] })
  }

  test('by default: settings, secrets and every bot folder, each said with how to delete it', async () => {
    released()
    await declared()
    expect(bots.map(b => [b.name, b.dir, b.running])).toEqual([['demo', join(sya, 'checkouts', 'demo'), false], ['helperbot', join(user, 'bots', 'helperbot'), true]])
    const r = await run()
    expect(r.code).toBe(0)
    expect(stopped).toEqual(['helperbot']) // one that is not running is not "stopped"
    expect(existsSync(join(sya, 'channels', 'helperbot', 'telegram', '.env'))).toBe(true)
    expect(existsSync(join(sya, 'bin'))).toBe(false)
    expect(r.out).toContain(`${join(user, 'bots', 'helperbot')}  (helperbot)`)
    expect(r.out).toContain(`${join(sya, 'checkouts', 'demo')}  (demo)`)
    expect(r.out).toContain('not with --purge either')
  })

  test('--purge: the home goes, but never a bot folder, not even one inside it', async () => {
    released()
    await declared()
    put(join(sya, 'elsewhere', 'inside', 'memory', 'c.md'), 'a third')
    put(join(sya, 'bots', 'inside.env'), `BOT_DIR=${join(sya, 'elsewhere', 'inside')}\n`)
    bots = await declaredBotsHere(sya, { hasSession: async () => false, services: async () => [] })
    const r = await run({ purge: true })
    expect(r.code).toBe(0)
    expect(tree(sya)).toEqual({ 'checkouts/demo/memory/b.md': 'another', 'elsewhere/inside/memory/c.md': 'a third' })
    expect(existsSync(join(user, 'bots', 'helperbot', 'memory', 'a.md'))).toBe(true)
    expect(r.out).toContain(`only for the agent folders in it: ${join(sya, 'elsewhere', 'inside')}`)
  })

  test('--purge never enters checkouts/, provisioned/ or providers/: agents no longer declared keep their folders', async () => {
    released()
    await declared()
    // `bot remove` keeps checkouts/<bot>; `provision remove` moves a bot to provisioned/.removed.
    put(join(sya, 'checkouts', 'removed-bot', 'memory', 'm.md'), 'a removed bot remembers')
    put(join(sya, 'provisioned', '.removed', 'appuser-1-20261201T000000Z', 'memory', 'm.md'), 'set aside')
    put(join(sya, 'provisioned', 'appuser-2', 'memory', 'm.md'), 'provisioned')
    put(join(sya, 'providers', 'localbot', 'claude', 'projects', 'p', 's.jsonl'), '{}')
    const r = await run({ purge: true })
    expect(r.code).toBe(0)
    expect(tree(sya)).toEqual({
      'checkouts/demo/memory/b.md': 'another',
      'checkouts/removed-bot/memory/m.md': 'a removed bot remembers',
      'provisioned/.removed/appuser-1-20261201T000000Z/memory/m.md': 'set aside',
      'provisioned/appuser-2/memory/m.md': 'provisioned',
      'providers/localbot/claude/projects/p/s.jsonl': '{}',
    })
    for (const k of ['checkouts', 'provisioned', 'providers']) {
      expect(r.out).toContain(`${join(sya, k)}: `)
      expect(r.out).toContain(`rm -rf "${join(sya, k)}"`)
    }
    // Listed under what it keeps, not under what it removes.
    const removes = r.out.slice(0, r.out.indexOf('It keeps:'))
    for (const k of ['checkouts', 'provisioned', 'providers']) expect(removes).not.toContain(join(sya, k))
    expect(r.out).not.toContain(`${sya} itself`)
  })

  test('--purge with no bot inside: nothing of the home is left, written meanwhile or not', async () => {
    released()
    put(join(sya, 'bots', 'x.env'), `BOT_DIR=${join(user, 'x')}\n`)
    mkdirSync(join(user, 'x'))
    bots = [{ name: 'x', dir: join(user, 'x'), session: 'x', running: true, services: [] }]
    const r = await run({ purge: true }, {
      // Stopping a bot takes a lock under the home, after the plan was made.
      bots: { declared: async () => bots, stop: async () => (put(join(sya, 'locks', 'x.lock'), ''), []) },
    })
    expect(r.code).toBe(0)
    expect(existsSync(sya)).toBe(false)
    expect(existsSync(join(user, 'x'))).toBe(true)
  })
})

describe('--dry-run, and asking', () => {
  test('--dry-run lists all of it and changes nothing', async () => {
    released()
    const unit = put(join(dir, 'units', 'seeyourai-daemon.service'), template('linux/seeyourai-daemon.service.example'))
    tab = `0 3 * * * /usr/bin/true\n${cronBlock(join(sya, 'bin', 'seeyourai'))}\n`
    const before = { home: tree(user), units: tree(join(dir, 'units')), tab }
    const r = await run({ dryRun: true, purge: true })
    expect(r.code).toBe(0)
    expect(r.out).toContain('Dry run: nothing was changed.')
    for (const s of [unit, join(sya, 'bin', 'seeyourai'), join(sya, 'runtime'), join(sya, 'config'), join(user, '.bashrc'), 'the tick: its 4 lines in your crontab']) expect(r.out).toContain(s)
    expect(r.asked).toEqual([])
    expect({ home: tree(user), units: tree(join(dir, 'units')), tab }).toEqual(before)
    expect(calls.every(c => ['crontab -l', 'systemctl --user show'].some(read => c.startsWith(read)))).toBe(true)
  })
  test('asks first; no is no, and with nobody to ask it takes --yes', async () => {
    released()
    const before = tree(user)
    let r = await run({ yes: false, answer: false })
    expect(r.asked).toEqual(['Remove all of this? [y/N] '])
    expect(r.code).toBe(1)
    r = await run({ yes: false, answer: null })
    expect(r.code).toBe(1)
    expect(r.out).toContain('run it again with --yes')
    expect(tree(user)).toEqual(before)
    r = await run({ yes: false, answer: true })
    expect(r.code).toBe(0)
    expect(existsSync(join(sya, 'bin', 'seeyourai'))).toBe(false)
  })
  test('nothing installed: says so, exit 0', async () => {
    const r = await run()
    expect(r.code).toBe(0)
    expect(r.out).toContain('Nothing of seeyourai is installed here to remove.')
  })
})

describe("a brand pack's command alias", () => {
  test('uninstall removes the link to seeyourai next to it, and leaves other files and links alone', async () => {
    released()
    symlinkSync('seeyourai', join(sya, 'bin', 'examplebrand'))
    symlinkSync('/usr/bin/true', join(sya, 'bin', 'other-link'))
    put(join(sya, 'bin', 'real-file'), '#!/bin/sh\n', 0o755)
    const r = await run({})
    expect(r.out).toContain("the 'examplebrand' command: a link to seeyourai")
    expect(r.code).toBe(0)
    expect(existsSync(join(sya, 'bin', 'seeyourai'))).toBe(false)
    expect(lstatSync(join(sya, 'bin', 'examplebrand'), { throwIfNoEntry: false })).toBeUndefined()
    expect(lstatSync(join(sya, 'bin', 'other-link'), { throwIfNoEntry: false })).toBeDefined()
    expect(existsSync(join(sya, 'bin', 'real-file'))).toBe(true)
  })

  test('install.sh never replaces a real file of that name, and adds nothing for the default pack', () => {
    const root = join(dir, 'checkout')
    const stubs = join(dir, 'stubs')
    for (const d of [stubs, join(root, 'bin'), join(root, 'src')]) mkdirSync(d, { recursive: true })
    cpSync(join(REPO, 'install.sh'), join(root, 'install.sh'))
    cpSync(join(REPO, 'src', 'templates'), join(root, 'src', 'templates'), { recursive: true })
    writeFileSync(join(root, 'src', 'cli.ts'), '')
    writeFileSync(join(root, 'VERSION'), '0.0.0\n')
    writeFileSync(join(root, 'bin', 'seeyourai'), '#!/bin/bash\n', { mode: 0o755 })
    for (const t of ['bun', 'tmux', 'claude', 'git']) (writeFileSync(join(stubs, t), '#!/bin/bash\n:\n'), chmodSync(join(stubs, t), 0o755))
    const install = (brand: string) =>
      Bun.spawnSync(['/bin/bash', join(root, 'install.sh')], {
        cwd: root,
        env: { HOME: user, SHELL: '/bin/zsh', PATH: `${stubs}:/usr/bin:/bin:/usr/sbin:/sbin`, SEEYOURAI_TOOL_DIRS: '', SEEYOURAI_NO_LOAD: '1', SEEYOURAI_BRAND: brand, ...env() },
      })
    const bin = join(sya, 'bin')
    mkdirSync(bin, { recursive: true })
    put(join(bin, 'examplebrand'), 'mine\n')
    expect(install(join(REPO, 'tests', 'fixtures', 'brand', 'examplebrand')).exitCode).toBe(0)
    expect(readFileSync(join(bin, 'examplebrand'), 'utf8')).toBe('mine\n')
    expect(readdirSync(bin).sort()).toEqual(['examplebrand', 'seeyourai'])
    rmSync(join(bin, 'examplebrand'))
    expect(install(join(REPO, 'brand', 'seeyourai')).exitCode).toBe(0)
    expect(readdirSync(bin)).toEqual(['seeyourai'])
  })
})

describe('when a step fails', () => {
  test('it is named, the steps after it that take away seeyourai are skipped, and the exit is 1', async () => {
    released()
    const bin = join(sya, 'bin', 'seeyourai')
    const fs: UninstallFs = { ...realFs, unlink: async p => (p === bin ? Promise.reject(new Error('EACCES: permission denied')) : realFs.unlink(p)) }
    const r = await run({}, { fs })
    expect(r.code).toBe(1)
    expect(r.out).toMatch(new RegExp(`FAILED:\\n  - ${bin.replace(/[/.]/g, '\\$&')} .*\\n      EACCES`))
    expect(r.out).toContain('1 of ')
    expect(existsSync(bin)).toBe(true)
    expect(existsSync(join(sya, 'runtime'))).toBe(true)
    expect(readFileSync(join(user, '.bashrc'), 'utf8')).toContain(PATH_MARKER)
    expect(r.out).toContain('Skipped, so seeyourai is still here to run uninstall again:')
  })

  for (const what of ['tick', 'bot'] as const) {
    test(`a ${what} step that fails: the command, PATH line, runtime and (--purge) declarations stay, to run it again`, async () => {
      released()
      put(join(sya, 'bots', 'helperbot.env'), `BOT_DIR=${join(user, 'bots', 'helperbot')}\n`)
      bots = [{ name: 'helperbot', dir: join(user, 'bots', 'helperbot'), session: 'helperbot', running: true, services: [] }]
      tab = `${cronBlock(join(sya, 'bin', 'seeyourai'))}\n`
      if (what === 'tick') failing = 'crontab -r'
      const r = await run({ purge: true }, what === 'bot' ? { bots: { declared: async () => bots, stop: async () => Promise.reject(new Error('its session would not end')) } } : {})
      expect(r.code).toBe(1)
      expect(r.out).toContain('FAILED:')
      for (const p of [join(sya, 'bin', 'seeyourai'), join(sya, 'runtime'), join(sya, 'config'), join(sya, 'bots', 'helperbot.env')]) expect([p, existsSync(p)]).toEqual([p, true])
      expect(readFileSync(join(user, '.bashrc'), 'utf8')).toContain(PATH_MARKER)
      expect(r.out).toMatch(/Skipped, so seeyourai is still here to run uninstall again:\n  - /)
      expect(r.out).toMatch(/1 of \d+ steps failed \(above\), and \d+ after them were skipped; run seeyourai uninstall again/)
      if (what === 'bot') expect(stopped).toEqual([])
      else expect(tab).toContain(BEGIN)
    })
  }

  const cannotTell = () => declaredBotsHere(sya, { hasSession: async () => Promise.reject(new Error('tmux: no server')), services: async () => Promise.reject(new Error('launchctl hung')) })

  test('a bot whose session or services cannot be looked at is stopped anyway, to be safe, and the plan says why', async () => {
    released()
    put(join(sya, 'bots', 'helperbot.env'), `BOT_DIR=${join(user, 'bots', 'helperbot')}\n`)
    bots = await cannotTell()
    expect(bots[0]!.unsure).toEqual(['whether it runs could not be told (tmux: no server)', 'its services could not be listed (launchctl hung)'])
    const step = "  - agent helperbot: stop it (its session 'helperbot', if it runs), and put away any service it has, to be safe: whether it runs could not be told (tmux: no server); its services could not be listed (launchctl hung)"
    const dry = await run({ dryRun: true })
    expect(dry.out).toContain(step)
    expect(stopped).toEqual([])
    const r = await run()
    expect(stopped).toEqual(['helperbot'])
    expect(r.out).toContain(`Removed:\n${step}`)
    // The stop answered what could not be told: nothing is left unchecked.
    expect(r.out).not.toContain('Not checked:')
    expect(r.out).toContain('seeyourai is uninstalled.')
    expect(r.code).toBe(0)
  })

  test('when that stop fails, the steps that take away seeyourai are skipped: the bot may still be running', async () => {
    released()
    put(join(sya, 'bots', 'helperbot.env'), `BOT_DIR=${join(user, 'bots', 'helperbot')}\n`)
    bots = await cannotTell()
    const r = await run({ purge: true }, { bots: { declared: async () => bots, stop: async () => Promise.reject(new Error('its session would not end')) } })
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/FAILED:\n  - agent helperbot: .*to be safe.*\n      its session would not end/)
    for (const p of [join(sya, 'bin', 'seeyourai'), join(sya, 'runtime'), join(sya, 'config'), join(sya, 'bots', 'helperbot.env')]) expect([p, existsSync(p)]).toEqual([p, true])
    expect(readFileSync(join(user, '.bashrc'), 'utf8')).toContain(PATH_MARKER)
    expect(r.out).toMatch(/1 of \d+ steps failed \(above\), and \d+ after them were skipped; run seeyourai uninstall again/)
  })
})

describe('nothing outside what install made', () => {
  test('a link is removed as a link: what it points to stays', async () => {
    const outside = join(dir, 'outside')
    put(join(outside, 'keep.txt'), 'mine')
    mkdirSync(sya, { recursive: true })
    symlinkSync(outside, join(sya, 'runtime'))
    symlinkSync(outside, join(sya, 'notes'))
    put(join(dir, 'real', 'seeyourai'), 'ELF', 0o755)
    mkdirSync(join(sya, 'bin'))
    symlinkSync(join(dir, 'real', 'seeyourai'), join(sya, 'bin', 'seeyourai'))
    const r = await run({ purge: true })
    expect(r.code).toBe(0)
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('mine')
    expect(existsSync(join(dir, 'real', 'seeyourai'))).toBe(true)
    expect(existsSync(sya)).toBe(false)
  })
  test('a home that is a link, or that holds ~, is not purged', async () => {
    const target = join(dir, 'target')
    put(join(target, 'config'), 'x')
    symlinkSync(target, sya)
    let r = await run({ purge: true })
    expect(r.code).toBe(1)
    expect(r.out).toContain('is a link, so --purge removed nothing')
    expect(existsSync(join(target, 'config'))).toBe(true)
    r = await run({ purge: true }, { seeyouraiHome: user })
    expect(r.code).toBe(1)
    expect(r.out).toContain('your home folder or holds it')
    r = await run({ purge: true }, { seeyouraiHome: dir })
    expect(r.code).toBe(1)
    expect(existsSync(join(user))).toBe(true)
  })
  test("a command in a seeyourai checkout stays, and so does one that runs from somewhere install did not put it", async () => {
    const checkout = join(dir, 'checkout')
    put(join(checkout, 'src', 'cli.ts'), '')
    put(join(checkout, 'bin', 'seeyourai'), '#!/bin/sh\n', 0o755)
    put(join(dir, 'Downloads', 'seeyourai'), 'ELF', 0o755)
    const r = await run({}, { env: { ...env(), SEEYOURAI_BINDIR: join(checkout, 'bin') }, binary: join(dir, 'Downloads', 'seeyourai') })
    expect(existsSync(join(checkout, 'bin', 'seeyourai'))).toBe(true)
    expect(existsSync(join(dir, 'Downloads', 'seeyourai'))).toBe(true)
    expect(r.out).toContain('is in a seeyourai checkout, so it stays')
    expect(r.out).toContain('not where install put it')
  })
  test("a bot's shortcut goes; a file of the same name that is not one stays; a PATH line not as install wrote it stays", async () => {
    released()
    put(join(sya, 'bin', 'helperbot'), "#!/bin/sh\n# seeyourai alias for 'helperbot'\nexec seeyourai bot join helperbot\n", 0o755)
    put(join(sya, 'shortcuts', 'helperbot'), `${join(sya, 'bin', 'helperbot')}\n`)
    put(join(sya, 'bin', 'demo'), '#!/bin/sh\necho mine\n', 0o755)
    put(join(user, '.zshrc'), `${PATH_MARKER}\nexport PATH="/somewhere/else:$PATH"\n`)
    bots = [
      { name: 'helperbot', dir: join(user, 'bots', 'helperbot'), session: 'helperbot', running: false, services: [] },
      { name: 'demo', dir: join(user, 'bots', 'demo'), session: 'demo', running: false, services: [] },
    ]
    const r = await run()
    expect(existsSync(join(sya, 'bin', 'helperbot'))).toBe(false)
    expect(existsSync(join(sya, 'shortcuts', 'helperbot'))).toBe(false) // and the note of it
    expect(readFileSync(join(sya, 'bin', 'demo'), 'utf8')).toBe('#!/bin/sh\necho mine\n')
    expect(readFileSync(join(user, '.zshrc'), 'utf8')).toContain('/somewhere/else')
    expect(r.out).toContain('not as install wrote it')
    expect(r.out).not.toContain('(empty by then)')
    expect(existsSync(join(sya, 'bin'))).toBe(true) // demo is still in it
  })
})

describe('the PATH line an older install wrote', () => {
  test('the marker is the exact text every existing install wrote, and an rc file seeded with it is cleaned', async () => {
    expect(PATH_MARKER).toBe('# added by seeyourai install — CLI + per-bot join aliases')
    released()
    put(join(user, '.zshrc'), `# mine\n${pathLines(join(sya, 'bin'))}`)
    expect(readFileSync(join(user, '.zshrc'), 'utf8')).toContain('per-bot join aliases')
    await run()
    expect(readFileSync(join(user, '.zshrc'), 'utf8')).not.toContain('seeyourai install')
    expect(readFileSync(join(user, '.zshrc'), 'utf8')).toContain('# mine')
  })
})

describe('the exact inverse of install.sh', () => {
  const sh = readFileSync(join(REPO, 'install.sh'), 'utf8')

  test('everything install.sh writes is listed in INSTALLED, and so has its step here', () => {
    for (const i of INSTALLED) expect(sh).toContain(i.installSh)
    const writes = sh.split('\n').filter(l => /(mv -f|ln -sf) .*"\$BINDIR\/seeyourai"|^\s*write_service |seeyourai" (daemon start|install-cron)|>> "\$rc"|ln -sfn .*"\$BINDIR\/\$ALIAS"/.test(l))
    expect(writes.length).toBeGreaterThanOrEqual(8)
    for (const l of writes) expect(INSTALLED.some(i => l.includes(i.installSh))).toBe(true)
    expect(sh).toContain(`printf '\\n${PATH_MARKER}\\nexport PATH="%s:$PATH"\\n'`)
  })

  for (const os of ['Linux', 'Darwin'] as const) {
    test(`${os}: install.sh --with-daemon, the tick, then uninstall --purge leaves the account as it was`, async () => {
      const root = join(dir, 'checkout')
      const stubs = join(dir, 'stubs')
      for (const d of [stubs, join(root, 'bin'), join(root, 'src')]) mkdirSync(d, { recursive: true })
      cpSync(join(REPO, 'install.sh'), join(root, 'install.sh'))
      cpSync(join(REPO, 'src', 'templates'), join(root, 'src', 'templates'), { recursive: true })
      writeFileSync(join(root, 'src', 'cli.ts'), '')
      writeFileSync(join(root, 'VERSION'), '0.0.0\n')
      writeFileSync(join(root, 'bin', 'seeyourai'), '#!/bin/bash\necho "seeyourai 0.0.0"\n', { mode: 0o755 })
      const stub = (name: string, body: string) => (writeFileSync(join(stubs, name), `#!/bin/bash\n${body}\n`), chmodSync(join(stubs, name), 0o755))
      for (const t of ['bun', 'tmux', 'claude', 'git', 'launchctl', 'systemctl', 'crontab']) stub(t, ':')
      stub('curl', 'exit 7')
      stub('uname', `echo ${os}`)
      put(join(user, '.zshrc'), 'export EDITOR=vi\n')
      tab = 'MAILTO=""\n0 3 * * * /usr/bin/true\n'
      for (const d of ['agents', 'units']) mkdirSync(join(dir, d))
      const account = () => ({ user: tree(user), agents: tree(join(dir, 'agents')), units: tree(join(dir, 'units')), tab })
      const before = account()

      const r = Bun.spawnSync(['/bin/bash', join(root, 'install.sh'), '--with-daemon'], {
        cwd: root,
        env: { HOME: user, SHELL: '/bin/zsh', PATH: `${stubs}:/usr/bin:/bin:/usr/sbin:/sbin`, SEEYOURAI_TOOL_DIRS: '', SEEYOURAI_NO_LOAD: '1', SEEYOURAI_BRAND: join(REPO, 'tests', 'fixtures', 'brand', 'examplebrand'), ...env() },
      })
      expect(r.exitCode).toBe(0)
      // The pack's `command` is linked next to seeyourai, to it.
      expect(readlinkSync(join(sya, 'bin', 'examplebrand'))).toBe('seeyourai')
      // install.sh runs `seeyourai install-cron` for the tick; here it is run as that does.
      const platform = os === 'Darwin' ? 'darwin' : 'linux'
      await registerTick(join(sya, 'bin', 'seeyourai'), { platform, env: { ...env(), SEEYOURAI_NO_LOAD: '1' }, home: user, path: '/usr/bin:/bin', exec: trimmed, uid: 501 })
      expect(os === 'Darwin' ? Object.keys(tree(join(dir, 'agents'))).sort() : [tab!.includes(BEGIN), ...Object.keys(tree(join(dir, 'units')))]).toEqual(
        os === 'Darwin' ? ['ai.seeyour.daemon.plist', 'ai.seeyour.tick.plist'] : [true, 'seeyourai-daemon.service'],
      )
      expect(readFileSync(join(user, '.zshrc'), 'utf8')).toContain(PATH_MARKER)
      expect(readlinkSync(join(sya, 'bin', 'seeyourai'))).toBe(join(root, 'bin', 'seeyourai'))

      const u = await run({ purge: true }, { platform })
      expect(u.code).toBe(0)
      expect(account()).toEqual(before)
      expect(existsSync(sya)).toBe(false)
      expect(existsSync(join(root, 'bin', 'seeyourai'))).toBe(true) // the checkout is not ours to remove
    })
  }
})
