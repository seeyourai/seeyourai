// Unit tests for the daemon self-heal path (ensureDaemonRunning) — every
// collaborator is injected, so no port, launchctl, systemctl or process spawn is
// ever touched. Guards this case: during a launchd bootout →
// bootstrap gap, a cron tick must not spawn a DETACHED daemon with the tick's env (not
// the plist's auth config), which would hold the port against the supervised job.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { daemonServiceAction, describePortHolder, ensureDaemonRunning, type EnsureDaemonDeps } from '../src/commands/daemon-service.ts'
import { daemonUnit, daemonUnitPath, type DaemonUnit } from '../src/lib/system/daemon-unit.ts'
import { mkdtempSync } from './tmp'

function harness(over: Partial<EnsureDaemonDeps> & { unitOnDisk?: boolean; startOk?: boolean; up?: boolean }) {
  const calls = { start: 0, spawned: [] as string[], warned: [] as string[] }
  const deps: Partial<EnsureDaemonDeps> = {
    running: async () => over.up ?? false,
    serviceStart: async () => {
      calls.start++
      if (!(over.startOk ?? false)) throw new Error('launchctl kickstart failed: Could not find service')
    },
    unitPath: () => '/fake/LaunchAgents/ai.seeyour.daemon.plist',
    exists: () => over.unitOnDisk ?? false,
    unit: () => OURS,
    servicesUp: async () => true,
    spawnDetached: async () => { calls.spawned.push('background') },
    warn: line => { calls.warned.push(line) },
    ...over,
  }
  return { deps, calls }
}
const OURS: DaemonUnit = { whose: 'ours', file: '/u', port: 4300, why: '' }
const opts = { port: 4300, selfRun: ['/bin/seeyourai'] }

describe('ensureDaemonRunning', () => {
  test('daemon already running → no-op (no start, no spawn)', async () => {
    const { deps, calls } = harness({ up: true })
    expect(await ensureDaemonRunning(opts, deps)).toBe('running')
    expect(calls.start).toBe(0)
    expect(calls.spawned).toEqual([])
  })

  test('unit installed + kickstart ok → started, no spawn', async () => {
    const { deps, calls } = harness({ unitOnDisk: true, startOk: true })
    expect(await ensureDaemonRunning(opts, deps)).toBe('started')
    expect(calls.start).toBe(1)
    expect(calls.spawned).toEqual([])
  })

  test('unit installed + kickstart FAILS (bootout gap) → NO detached spawn, one warning', async () => {
    const { deps, calls } = harness({ unitOnDisk: true, startOk: false })
    expect(await ensureDaemonRunning(opts, deps)).toBe('left-to-supervisor')
    expect(calls.spawned).toEqual([])
    expect(calls.warned).toHaveLength(1)
    expect(calls.warned[0]).toContain('/fake/LaunchAgents/ai.seeyour.daemon.plist')
  })

  test('no unit installed + kickstart fails → detached fallback spawn', async () => {
    const { deps, calls } = harness({ unitOnDisk: false, startOk: false })
    expect(await ensureDaemonRunning(opts, deps)).toBe('spawned-detached')
    expect(calls.spawned).toEqual(['background'])
    expect(calls.warned).toEqual([])
  })

  test('unit installed but no service manager to run it (no systemd --user) → background, no warning', async () => {
    const { deps, calls } = harness({ unitOnDisk: true, startOk: false, servicesUp: async () => false })
    expect(await ensureDaemonRunning(opts, deps)).toBe('spawned-detached')
    expect(calls.spawned).toEqual(['background'])
    expect(calls.warned).toEqual([])
  })

  test('unsupported OS (no unit path) + start fails → fallback spawn', async () => {
    const { deps, calls } = harness({ unitPath: () => null, startOk: false })
    expect(await ensureDaemonRunning(opts, deps)).toBe('spawned-detached')
    expect(calls.spawned).toHaveLength(1)
  })

  test('never throws, even if spawn throws', async () => {
    const { deps } = harness({ spawnDetached: async () => { throw new Error('ENOENT') } })
    expect(await ensureDaemonRunning(opts, deps)).toBe('spawn-failed')
  })
})

describe('daemonUnitPath', () => {
  test('matches install.sh locations and honours its override env vars', () => {
    expect(daemonUnitPath('darwin', {}, '/h')).toBe('/h/Library/LaunchAgents/ai.seeyour.daemon.plist')
    expect(daemonUnitPath('darwin', { SEEYOURAI_LAUNCHAGENTS: '/x' }, '/h')).toBe('/x/ai.seeyour.daemon.plist')
    expect(daemonUnitPath('linux', {}, '/h')).toBe('/h/.config/systemd/user/seeyourai-daemon.service')
    expect(daemonUnitPath('linux', { SEEYOURAI_SYSTEMD_USER: '/y' }, '/h')).toBe('/y/seeyourai-daemon.service')
    expect(daemonUnitPath('win32', {}, '/h')).toBeNull()
  })
})

describe('daemonServiceAction on systemd', () => {
  const run = async (action: 'start' | 'stop' | 'restart', show: string, code = 0) => {
    const calls: string[] = []
    const exec = async (c: string[]) => (calls.push(c[2]!), c[2] === 'show' ? { code, stdout: show, stderr: '' } : { code: 0, stdout: '', stderr: '' })
    const said = await daemonServiceAction(action, { exec, platform: 'linux', unit: OURS }).catch(e => String(e.message))
    return { calls, said }
  }
  const state = (mode: string, active = 'active') => `ActiveState=${active}\nKillMode=${mode}\n`

  test('not stopped or restarted when that could end every bot', async () => {
    for (const action of ['stop', 'restart'] as const) {
      for (const show of [state('control-group'), state('mixed'), state('control-group', 'activating'), '', 'KillMode=']) {
        const r = await run(action, show)
        expect(r.calls).toEqual(['show'])
        expect(r.said).toContain('Add KillMode=process under [Service] in ~/.config/systemd/user/seeyourai-daemon.service')
      }
      expect((await run(action, state('process'), 1)).calls).toEqual(['show'])
      for (const show of [state('process'), state('none'), state('control-group', 'inactive'), state('control-group', 'failed')]) {
        expect((await run(action, show)).calls).toEqual(['show', action])
      }
    }
    expect((await run('start', state('control-group'))).calls).toEqual(['start'])
  })
})

describe.if(process.platform === 'darwin')('daemonServiceAction start (darwin, injected exec)', () => {
  const fail = { code: 113, stdout: '', stderr: 'Could not find service' }
  const ok = { code: 0, stdout: '', stderr: '' }

  test('implicit start never bootstraps an unloaded job', async () => {
    const cmds: string[][] = []
    const exec = async (c: string[]) => { cmds.push(c); return fail }
    await expect(daemonServiceAction('start', { exec, unit: OURS, unitPath: '/u.plist', unitExists: () => true })).rejects.toThrow(/not loaded/)
    expect(cmds.map(c => c[1])).toEqual(['kickstart'])
  })

  test('explicit start re-loads an installed-but-unloaded plist', async () => {
    const cmds: string[][] = []
    const exec = async (c: string[]) => { cmds.push(c); return c[1] === 'bootstrap' ? ok : fail }
    const msg = await daemonServiceAction('start', { bootstrapIfUnloaded: true, exec, unit: OURS, unitPath: '/u.plist', unitExists: () => true })
    expect(msg).toContain('re-loaded /u.plist')
    expect(cmds.map(c => c[1])).toEqual(['kickstart', 'bootstrap'])
    expect(cmds[1]).toEqual(['launchctl', 'bootstrap', `gui/${process.getuid!()}`, '/u.plist'])
  })

  test('explicit start with NO unit installed does not bootstrap', async () => {
    const cmds: string[][] = []
    const exec = async (c: string[]) => { cmds.push(c); return fail }
    await expect(daemonServiceAction('start', { bootstrapIfUnloaded: true, exec, unit: OURS, unitPath: '/u.plist', unitExists: () => false })).rejects.toThrow(/install\.sh/)
    expect(cmds).toHaveLength(1)
  })
})

describe('describePortHolder', () => {
  test('names pid/ppid/command of each listener', async () => {
    const exec = async (c: string[]) =>
      c[0] === 'lsof' ? { code: 0, stdout: '777\n', stderr: '' }
      : { code: 0, stdout: '  777     1 Thu Jan 15 09:56:01 2026   bun cli.ts internal daemon', stderr: '' }
    expect(await describePortHolder(4300, exec)).toBe('777 1 Thu Jan 15 09:56:01 2026 bun cli.ts internal daemon')
  })
  test('null when nothing is listening', async () => {
    expect(await describePortHolder(4300, async () => ({ code: 1, stdout: '', stderr: '' }))).toBeNull()
  })
})

describe('a second harness home on the same account', () => {
  const plist = (env = '', args = '<string>/x/bin/seeyourai</string><string>internal</string><string>daemon</string>') =>
    `<plist><dict><key>Label</key><string>ai.seeyour.daemon</string><key>ProgramArguments</key><array>${args}</array><key>EnvironmentVariables</key><dict>${env}</dict></dict></plist>`
  const says = (name: string, v: string) => `<key>${name}</key><string>${v}</string>`
  const H = 'SEEYOURAI_HOME'
  const setup = (content?: string) => {
    const home = mkdtempSync(join(tmpdir(), 'syai-unit-'))
    const dir = join(home, 'Library', 'LaunchAgents')
    mkdirSync(dir, { recursive: true })
    if (content !== undefined) writeFileSync(join(dir, 'ai.seeyour.daemon.plist'), content)
    return { home, unit: (env: Record<string, string> = {}) => daemonUnit({ platform: 'darwin', env, home }) }
  }
  const OTHER = { [H]: '/tmp/other' }

  test('the usual home owns a service that names no home, or names it', () => {
    const a = setup(plist())
    expect(a.unit()).toMatchObject({ whose: 'ours', port: 4300, why: '' })
    expect(a.unit({ [H]: join(a.home, '.seeyourai') }).whose).toBe('ours')
    expect(a.unit({ [H]: '~/.seeyourai' }).whose).toBe('ours')
    expect(setup(plist(says(H, '~/.seeyourai'))).unit().whose).toBe('ours')
  })

  test('another home does not, and is told whose it is', () => {
    const a = setup(plist())
    expect(a.unit(OTHER).whose).toBe('other')
    expect(a.unit(OTHER).why).toContain(`of ${join(a.home, '.seeyourai')}, not of /tmp/other`)
    const b = setup(plist(says(H, '/tmp/other') + says('SEEYOURAI_PORT', '4999')))
    expect(b.unit().whose).toBe('other')
    expect(b.unit(OTHER)).toMatchObject({ whose: 'ours', port: 4999, why: '' })
  })

  test('a service that does not say: the usual home may, another may not', () => {
    for (const content of [plist('', '<string>/x/seeyourai/start.sh</string>'), plist('', '<string>/bin/bash</string><string>-c</string><string>source /no/such; exec seeyourai internal daemon</string>')]) {
      const a = setup(content)
      expect(a.unit()).toMatchObject({ whose: 'ours', port: null })
      expect(a.unit(OTHER)).toMatchObject({ whose: 'unsure', port: null, why: expect.stringContaining('cannot be told') })
    }
  })

  test('only a line that plainly sets it counts', () => {
    const args = '<string>/bin/bash</string><string>-lc</string><string>exec /x/bin/seeyourai internal daemon</string>'
    const at = (profile: string, env = '') => {
      const a = setup(plist(env, args))
      writeFileSync(join(a.home, '.bash_profile'), profile + '\n')
      return a
    }
    // A shortcut for a second home is not this service's home.
    const alias = at("alias bh2='SEEYOURAI_HOME=/tmp/other seeyourai'")
    expect(alias.unit().whose).toBe('ours')
    expect(alias.unit(OTHER).whose).toBe('other')
    for (const l of ['bh2() { SEEYOURAI_HOME=/tmp/other seeyourai "$@"; }', '[ -n "$SEEYOURAI_HOME" ] || export SEEYOURAI_HOME=/tmp/other', 'if x; then\n  export SEEYOURAI_HOME=/tmp/other\nfi', ': "${SEEYOURAI_HOME:=/tmp/other}"']) {
      expect(at(l).unit().whose).toBe('ours')
      expect(at(l).unit(OTHER).whose).toBe('unsure')
    }
    const c = at('. ~/.profile')
    writeFileSync(join(c.home, '.profile'), 'export SEEYOURAI_HOME=/tmp/other # mine\n')
    expect(c.unit(OTHER).whose).toBe('ours')
    expect(c.unit().whose).toBe('other')
  })

  test('no file: only the usual home, looking in the usual place', () => {
    const a = setup()
    expect(a.unit().whose).toBe('ours')
    expect(a.unit(OTHER).whose).toBe('other')
    expect(a.unit({ SEEYOURAI_LAUNCHAGENTS: '/tmp/agents' }).whose).toBe('other')
  })

  test('a profile that only uses the home, or keeps what is set, decides nothing', () => {
    const args = '<string>/bin/bash</string><string>-lc</string><string>exec /x/bin/seeyourai internal daemon</string>'
    for (const line of ['export PATH="$SEEYOURAI_HOME/bin:$PATH"', 'export SEEYOURAI_HOME="${SEEYOURAI_HOME:-/elsewhere}"']) {
      const a = setup(plist(says(H, '/tmp/other'), args))
      writeFileSync(join(a.home, '.bash_profile'), `${line}\n`)
      expect(a.unit(OTHER).whose).toBe('ours')
      expect(a.unit().whose).toBe('other')
    }
    const b = setup(plist('', args))
    writeFileSync(join(b.home, '.bash_profile'), 'export SEEYOURAI_HOME="${SEEYOURAI_HOME:-/tmp/other}"\n')
    expect(b.unit(OTHER).whose).toBe('ours')
    const c = setup(plist('', args.replace('-lc', '--login</string><string>-c')))
    writeFileSync(join(c.home, '.bash_profile'), 'export SEEYOURAI_HOME=/tmp/other\n')
    expect(c.unit(OTHER).whose).toBe('ours')
    expect(c.unit().whose).toBe('other')
  })

  test('looking for services elsewhere does not make the installed one nobody\'s', async () => {
    const a = setup(plist())
    const dir = mkdtempSync(join(tmpdir(), 'syai-agents-'))
    const env = { ...OTHER, SEEYOURAI_LAUNCHAGENTS: dir }
    expect(a.unit(env)).toMatchObject({ whose: 'other', port: 4300 })
    writeFileSync(join(dir, 'ai.seeyour.daemon.plist'), plist(says(H, '/tmp/other') + says('SEEYOURAI_PORT', '4999')))
    expect(a.unit(env)).toMatchObject({ whose: 'other', port: 4300, file: join(a.home, 'Library/LaunchAgents/ai.seeyour.daemon.plist') })
    expect(a.unit({ SEEYOURAI_LAUNCHAGENTS: mkdtempSync(join(tmpdir(), 'syai-agents-')) })).toMatchObject({ whose: 'other', port: 4300 })
    const { deps, calls } = harness({ unitOnDisk: false, startOk: false, unit: () => a.unit(env) })
    expect(await ensureDaemonRunning(opts, deps)).toBe('left-to-supervisor')
    expect(calls.spawned).toEqual([])
  })

  test('a port on the command line', () => {
    expect(setup(plist('', '<string>/x/bin/seeyourai</string><string>dashboard</string><string>--port</string><string>4999</string>')).unit().port).toBe(4999)
  })

  test('a systemd drop-in counts', () => {
    const home = mkdtempSync(join(tmpdir(), 'syai-unit-'))
    const dir = join(home, '.config', 'systemd', 'user')
    const name = daemonUnitPath('linux', {}, home)!
    mkdirSync(`${name}.d`, { recursive: true })
    writeFileSync(name, '[Service]\nExecStart=/x/bin/seeyourai internal daemon\n')
    writeFileSync(join(`${name}.d`, 'home.conf'), '[Service]\nEnvironment=SEEYOURAI_HOME=/tmp/other\n')
    expect(name.startsWith(dir)).toBe(true)
    expect(daemonUnit({ platform: 'linux', env: OTHER, home }).whose).toBe('ours')
    expect(daemonUnit({ platform: 'linux', env: {}, home }).whose).toBe('other')
  })

  test('start, stop and restart ask launchd nothing unless it is ours', async () => {
    for (const whose of ['other', 'unsure'] as const) {
      for (const action of ['start', 'stop', 'restart'] as const) {
        const asked: string[][] = []
        const exec = async (cmd: string[]) => { asked.push(cmd); return { code: 0, stdout: '', stderr: '' } }
        await expect(daemonServiceAction(action, { exec, platform: 'darwin', unit: { whose, file: '/u', port: 4300, why: 'left alone' }, bootstrapIfUnloaded: true })).rejects.toThrow('left alone')
        expect(asked).toEqual([])
      }
    }
  })

  test('a dashboard is started beside another home\'s only on another port', async () => {
    for (const whose of ['other', 'unsure'] as const) {
      for (const [port, outcome, spawned] of [[4300, 'left-to-supervisor', 0], [null, 'left-to-supervisor', 0], [4999, 'spawned-detached', 1]] as const) {
        const { deps, calls } = harness({ unitOnDisk: true, startOk: false, unit: () => ({ whose, file: '/u', port, why: 'theirs' }) })
        expect(await ensureDaemonRunning(opts, deps)).toBe(outcome)
        expect(calls.spawned).toHaveLength(spawned)
        expect(calls.warned).toHaveLength(1 - spawned)
        if (!spawned) expect(calls.warned[0]).toContain('SEEYOURAI_PORT')
      }
    }
  })
})
