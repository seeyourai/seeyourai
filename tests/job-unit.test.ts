// A job's own systemd unit (workers/job-unit.ts). The first half runs anywhere, with a made-up systemd; the last uses the real one, where
// a user manager is there. Invented names, temp folders.

import { afterAll, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { needs } from './helpers/capabilities.ts'
import { mkdtemp } from './tmp.ts'
import { AGAIN_MS, cgroupPath, createJobUnits, jobUnit, NO_UNIT, ranOutWords, unitArgv, type JobUnit, type UnitParts } from '../src/workers/job-unit.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, RunDeps } from '../src/workers/worker-types.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const APP = '/user.slice/user-1000.slice/user@1000.service/app.slice'
const SERVICE = `${APP}/seeyourai-daemon.service`

/** A systemd that does what it is asked. `at`: which cgroup each process is in. */
function systemd(over: Partial<UnitParts> = {}) {
  const at = new Map<number, string>()
  const opened: { argv: string[]; env: Record<string, string>; ended: number }[] = []
  let pid = 100
  const d: Partial<UnitParts> = {
    platform: 'linux', uid: 1000, env: { PATH: '/usr/bin:/bin', XDG_RUNTIME_DIR: '/run/user/1000', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus', ANTHROPIC_API_KEY: 'fake' },
    cgroupOf: p => `0::${p === 'self' ? SERVICE : at.get(p) ?? SERVICE}\n`,
    killMode: async () => 'process',
    hold: async (argv, env) => {
      const o = { argv, env, ended: 0 }
      opened.push(o)
      return { cgroup: `0::${APP}/${argv.find(a => a.startsWith('--unit='))!.slice(7)}\n`, end: () => { o.ended++ } }
    },
    move: (cgroup, p) => { at.set(p, cgroup) },
    children: () => [],
    sample: () => ({ pid: ++pid, end: () => {} }),
    ...over,
  }
  const said: string[] = []
  const units = createJobUnits(d)
  return { open: (name: string) => units(name, l => { said.push(l) }), at, opened, said }
}
const unitOf = (argv: string[]) => argv.find(a => a.startsWith('--unit='))!.slice(7)

describe('the command that opens a unit', () => {
  test('a scope in the service\'s slice, at the weight of nice 10, where one killed process does not end the rest', () => {
    expect(unitArgv({ name: 'seeyourai-j-1.scope', slice: 'app.slice', oomPolicy: true })).toEqual([
      'systemd-run', '--user', '--scope', '--quiet', '--collect', '--unit=seeyourai-j-1.scope', '--slice=app.slice',
      '-p', 'CPUWeight=11', '-p', 'OOMPolicy=continue', '--', '/bin/sh', '-c', 'cat /proc/self/cgroup; exec sleep 30',
    ])
  })
  test('what an older systemd does not know is left out; the service it is stopped with is named', () => {
    const a = unitArgv({ name: 'x.scope', bindTo: 'demo.service', oomPolicy: false })
    expect(a.join(' ')).not.toContain('OOMPolicy')
    expect(a).toContain('BindsTo=demo.service')
  })
  test('the path on the one cgroup tree; none on the old ones', () => {
    expect(cgroupPath(`12:memory:/old\n0::${SERVICE}\n`)).toBe(SERVICE)
    expect(cgroupPath('12:memory:/old\n')).toBeNull()
  })
})

describe('with a made-up systemd', () => {
  test('each job gets a unit of its own, and the job is only moved: its command and environment are not touched', async () => {
    const s = systemd()
    const [a, b] = [await s.open('j-demo0001'), await s.open('j-demo0002')]
    a.start(() => ({ pid: 11 }))
    b.start(() => ({ pid: 12 }))
    expect(s.at.get(11)).toMatch(/app\.slice\/seeyourai-j-demo0001-[0-9a-f]{8}\.scope$/)
    expect(s.at.get(12)).toMatch(/app\.slice\/seeyourai-j-demo0002-[0-9a-f]{8}\.scope$/)
    // One try for both, and no process that held a unit is left.
    expect(s.opened.map(o => unitOf(o.argv).replace(/-[0-9a-f]{8}\.scope$/, ''))).toEqual(['seeyourai-try', 'seeyourai-j-demo0001', 'seeyourai-j-demo0002'])
    expect(s.opened.every(o => o.ended === 1)).toBe(true)
    // The bus is systemd-run's alone, and it gets nothing else of the worker's.
    expect(Object.keys(s.opened[1]!.env).sort()).toEqual(['DBUS_SESSION_BUS_ADDRESS', 'LC_ALL', 'PATH', 'XDG_RUNTIME_DIR'])
    expect(s.said).toEqual([])
  })
  test('what it had started before it was moved goes too', async () => {
    const s = systemd({ children: p => ({ 11: [21], 21: [31] })[p] ?? [] })
    ;(await s.open('j-demo0001')).start(() => ({ pid: 11 }))
    expect(new Set([11, 21, 31].map(p => s.at.get(p))).size).toBe(1)
  })
  test('out of memory: only a SIGKILL, and only of what ran in its own unit', async () => {
    const u = await systemd().open('j-demo0001')
    expect(u.ranOut('SIGKILL')).toBe(false)
    u.start(() => ({ pid: 11 }))
    expect([u.ranOut('SIGKILL'), u.ranOut('SIGTERM'), u.ranOut(null), NO_UNIT.ranOut('SIGKILL')]).toEqual([true, false, false, false])
  })
  test('a service that ends its jobs when it is stopped still does; one that leaves them does not', async () => {
    const bound = systemd({ killMode: async () => 'control-group' })
    await bound.open('j-demo0001')
    expect(bound.opened.at(-1)!.argv).toContain('BindsTo=seeyourai-daemon.service')
    const free = systemd()
    await free.open('j-demo0001')
    expect(free.opened.at(-1)!.argv.join(' ')).not.toContain('BindsTo')
    // Both end when the computer shuts down: the service first, so it leaves its jobs for the next start and does not call them failed.
    expect(free.opened.at(-1)!.argv).toContain('Before=seeyourai-daemon.service')
    expect(bound.opened.at(-1)!.argv.join(' ')).not.toContain('Before=')
  })
  test('a systemd that does not know OOMPolicy for a scope is asked without it', async () => {
    const real = systemd()
    const s = systemd({ hold: async (argv, env) => { if (argv.includes('OOMPolicy=continue')) throw new Error('Unknown assignment: OOMPolicy=continue'); return { cgroup: `0::${APP}/${unitOf(argv)}\n`, end: () => { void env } } } })
    ;(await s.open('j-demo0001')).start(() => ({ pid: 11 }))
    expect(s.at.get(11)).toContain('seeyourai-j-demo0001')
    expect([s.said, real.opened]).toEqual([[], []])
  })
})

describe('where it cannot be used, the job runs as before', () => {
  const no = (e: string) => async () => { throw new Error(e) }
  test.each<[string, Partial<UnitParts>, string]>([
    ['macOS', { platform: 'darwin' }, 'it has no systemd'],
    ['a container', { cgroupOf: () => '0::/\n' }, 'does not run under a systemd user manager'],
    ['a system service', { cgroupOf: () => '0::/system.slice/demo.service\n' }, 'does not run under a systemd user manager'],
    ['no /proc', { cgroupOf: () => { throw new Error('ENOENT') } }, 'ENOENT'],
    ['no systemd-run', { hold: no('spawn systemd-run ENOENT') }, 'spawn systemd-run ENOENT'],
    ['no bus', { hold: no('Failed to connect to bus: No medium found') }, 'No medium found'],
    ['a cgroup that may not be written', { move: () => { throw new Error('EACCES: permission denied') } }, 'EACCES'],
    ['a move that did nothing', { move: () => {} }, 'could not be moved'],
    ['a KillMode nobody says', { killMode: async () => '' }, 'does not say how it stops seeyourai-daemon.service'],
  ])('%s: one line, once', async (_, over, why) => {
    const s = systemd(over)
    for (const id of ['j-demo0001', 'j-demo0002']) {
      const u = await s.open(id)
      expect(u.start(() => ({ pid: 11 }))).toEqual({ pid: 11 })
      expect(u.ranOut('SIGKILL')).toBe(false)
    }
    expect(s.said).toHaveLength(1)
    expect(s.said[0]).toContain(why)
  })
  test('a reason that may pass is looked at again after five minutes, and said once; one that lasts is not', async () => {
    let t = 0, asked = 0, slow = true
    const s = systemd({ now: () => t, killMode: async () => { asked++; return slow ? '' : 'process' } })
    const inOwn = async (pid: number) => { (await s.open('j-demo0001')).start(() => ({ pid })); return s.at.get(pid) !== undefined }
    expect([await inOwn(11), await inOwn(12), asked]).toEqual([false, false, 1])
    t += AGAIN_MS
    expect([await inOwn(13), asked, s.said.length]).toEqual([false, 2, 1])
    expect(s.said[0]).toContain('for now')
    slow = false
    t += AGAIN_MS - 1
    expect(await inOwn(14)).toBe(false)
    t += 1
    expect([await inOwn(15), await inOwn(16), asked]).toEqual([true, true, 3])
    let looked = 0
    const mac = systemd({ now: () => t, cgroupOf: () => { looked++; return '0::/\n' } })
    await mac.open('j-demo0001')
    t += 10 * AGAIN_MS
    await mac.open('j-demo0002')
    expect(looked).toBe(1)
  })
  test('one that stops working later: that job runs in the service, and the log says so', async () => {
    let n = 0
    const s = systemd({ move: (c, p) => { if (n++) throw new Error('ENOENT: it has gone'); s.at.set(p, c) } })
    const u = await s.open('j-demo0001')
    expect(u.start(() => ({ pid: 11 }))).toEqual({ pid: 11 })
    expect(u.ranOut('SIGKILL')).toBe(false)
    expect(s.said).toEqual([expect.stringContaining('j-demo0001: it runs in the unit of this service')])
  })
  test('a program that does not start leaves nothing open', async () => {
    const s = systemd()
    const u = await s.open('j-demo0001')
    expect(() => u.start(() => { throw new Error('no such program') })).toThrow('no such program')
    expect(s.opened.at(-1)!.ended).toBe(1)
  })
  test('tests get none', async () => { expect(await jobUnit('j-demo0001')).toBe(NO_UNIT) })
})

describe('what a job says when the memory ran out', () => {
  let n = 0
  /** A job whose `claude` starts and is then killed, by itself. */
  const run = async (unit: JobUnit, more: Partial<RunDeps> = {}) => {
    const user = await realpath(await mkdtemp(join(tmpdir(), 'syai-unit-run-')))
    temps.push(user)
    const home = join(user, '.seeyourai')
    await mkdir(home)
    const bin = join(user, 'claude')
    const init = { type: 'system', subtype: 'init', mcp_servers: [], plugins: [], tools: ['Bash'], skills: [], slash_commands: [], agents: [], sandbox_enabled: true, permissionMode: 'dontAsk', apiKeySource: 'none', claude_code_version: '2.1.340' }
    await writeFile(bin, `#!${process.execPath}\nrequire('fs').writeSync(1, ${JSON.stringify(`${JSON.stringify(init)}\n`)})\nprocess.kill(process.pid, 'SIGKILL')\nsetInterval(() => {}, 1000)\n`, { mode: 0o755 })
    const ended: Parameters<JobLink['finish']>[0][] = []
    const names: string[] = []
    await runJob({ id: `j-unitrun${n++}`, prompt: 'x', timeoutSec: 30, jobKey: 'fake' }, { report: async () => ({ cancel: false }), finish: async b => { ended.push(b) } }, {
      home, userHome: user, env: { PATH: '/usr/bin:/bin', HOME: user, USER: 'demo' }, botDirs: [], bins: { claude: bin }, tailnet: {} as never, toolServer: null, setupBeat: () => () => {}, jobSandbox: async () => ({ ok: true }), authKind: async () => 'plan',
      jobUnit: async name => { names.push(name); return unit }, ...more,
    }, () => {})
    return { end: ended[0]!, names }
  }
  const own: JobUnit = { start: p => p(), ranOut: s => s === 'SIGKILL' }
  test('the reason and the result say it, and it failed; without a unit of its own the words are as before', async () => {
    const [mine, plain] = await Promise.all([run(own), run(NO_UNIT)])
    expect(mine.end).toMatchObject({ status: 'failed', reason: 'this job was killed, most likely because this computer ran out of memory' })
    expect(mine.end.result).toContain(ranOutWords('this job'))
    expect(mine.names).toEqual([expect.stringMatching(/^j-unitrun\d$/)])
    expect(plain.end).toMatchObject({ status: 'failed', reason: expect.stringMatching(/^claude exited abnormally/) })
  })
  test('a job the worker itself stopped does not say it', async () => {
    const ac = new AbortController()
    ac.abort()
    expect((await run(own, { signal: ac.signal })).end.reason ?? '').not.toContain('memory')
  })
})

needs('systemd-user').describe('with the real systemd', () => {
  const scopeOf = (pid: number) => cgroupPath(readFileSync(`/proc/${pid}/cgroup`, 'utf8'))!
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await Bun.sleep(50) }
  test('two jobs in two units: one fills its memory and is killed, the other and this process go on', async () => {
    const said: string[] = []
    const open = createJobUnits()
    const [full, calm] = [await open('test-full', l => { said.push(l) }), await open('test-calm')]
    // `read` waits for a line; then awk keeps more and more. (Not `tail /dev/zero`: the tail of newer Ubuntus keeps nothing.)
    const go = (u: JobUnit, cmd: string) => u.start(() => spawn('/bin/sh', ['-c', cmd], { detached: true, env: { PATH: '/usr/bin:/bin' }, stdio: ['pipe', 'ignore', 'ignore'] }))
    const a = go(full, `read -r _; exec awk 'BEGIN { while (1) a[i++] = i "xxxxxxxxxxxxxxxxxxxxxxxx" }'`)
    const b = go(calm, 'read -r _; exec sleep 60')
    try {
      expect(said).toEqual([])
      const [ua, ub] = [scopeOf(a.pid!), scopeOf(b.pid!)]
      expect(ua).toContain('/seeyourai-test-full-')
      expect(ub).toContain('/seeyourai-test-calm-')
      expect(scopeOf(process.pid)).not.toContain('seeyourai-test-')
      const set = Bun.spawnSync(['systemctl', '--user', 'set-property', '--runtime', ua.split('/').at(-1)!, 'MemoryMax=40M', 'MemorySwapMax=0'])
      expect(String(set.stderr)).toBe('')
      a.stdin!.write('\n')
      await until(() => a.signalCode !== null || a.exitCode !== null)
      expect(full.ranOut(a.signalCode)).toBe(true)
      expect([b.signalCode, b.exitCode]).toEqual([null, null])
      await until(() => !existsSync(`/sys/fs/cgroup${ua}`))
      expect(existsSync(`/sys/fs/cgroup${ua}`)).toBe(false)
    } finally { for (const c of [a, b]) try { process.kill(-c.pid!, 'SIGKILL') } catch { /* gone */ } }
  }, 30_000)
  test('a job\'s environment is exactly what it was, and it leads its own process group', async () => {
    const env = { PATH: '/usr/bin:/bin', DEMO: 'a $HOME b' }
    const u = await createJobUnits()('test-env')
    const c = u.start(() => spawn('/usr/bin/env', ['-0'], { detached: true, env, stdio: ['ignore', 'pipe', 'ignore'] }))
    expect((await new Response(c.stdout as never).text()).split('\0').filter(Boolean).sort()).toEqual(Object.entries(env).map(([k, v]) => `${k}=${v}`).sort())
  })
})
