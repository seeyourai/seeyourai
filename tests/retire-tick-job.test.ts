// The system's every-minute job goes away once the dashboard daemon runs schedules itself.
// Everything is a temp folder and fakes (crontab, launchctl, service state): no real job is touched.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { backgroundOn, CRON_WAITS, retireTickJob } from '../src/service/retire-tick-job.ts'
import { stampTick } from '../src/lib/core/clock-stamp.ts'
import { registerTick, removeTickJob, renderTickPlist, TICK_LABEL } from '../src/service/register-cron.ts'
import type { ExecResult } from '../src/lib/core/proc.ts'
import { mkdtempSync } from './tmp.ts'

const BEGIN = '# >>> SEEYOURAI TICK (managed by seeyourai; do not edit) >>>'
const END = '# <<< SEEYOURAI TICK <<<'
const block = (home?: string) => [BEGIN, 'PATH=/usr/bin:/bin', ...(home ? [`SEEYOURAI_HOME=${home}`] : []), '* * * * * /opt/demo/bin/seeyourai tick', END]

let dir: string, home: string, syHome: string, agents: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'syai-retire-')))
  home = join(dir, 'home'); syHome = join(home, '.seeyourai'); agents = join(dir, 'agents')
  mkdirSync(syHome, { recursive: true }); mkdirSync(agents)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function fakes(o: { crontab?: string | null; loaded?: boolean } = {}) {
  const s = { crontab: o.crontab ?? null as string | null, loaded: o.loaded ?? false, calls: [] as string[] }
  const ok = (stdout = ''): ExecResult => ({ code: 0, stdout, stderr: '' })
  const exec = async (cmd: string[], opts?: { stdin?: string }): Promise<ExecResult> => {
    s.calls.push(cmd.join(' '))
    const [bin, ...a] = cmd
    if (bin === 'crontab' && a[0] === '-l') return s.crontab === null ? { code: 1, stdout: '', stderr: 'crontab: no crontab for you' } : ok(s.crontab)
    if (bin === 'crontab' && a[0] === '-r') { s.crontab = null; return ok() }
    if (bin === 'crontab' && a[0] === '-') { s.crontab = (opts?.stdin ?? '').replace(/\n$/, ''); return ok() }
    if (bin === 'launchctl' && a[0] === 'print') return { code: s.loaded ? 0 : 113, stdout: '', stderr: '' }
    if (bin === 'launchctl' && a[0] === 'bootout') { s.loaded = false; return ok() }
    return { code: 127, stdout: '', stderr: `unexpected: ${cmd.join(' ')}` }
  }
  return { s, exec }
}
const base = (f: ReturnType<typeof fakes>, platform: NodeJS.Platform) =>
  ({ seeyouraiHome: syHome, harnessDir: '/opt/demo', port: 4300, platform, home, uid: 501, exec: f.exec, env: { SEEYOURAI_LAUNCHAGENTS: agents } })
const agentFile = () => join(agents, `${TICK_LABEL}.plist`)
const writeAgent = (seeyouraiHome: string) => writeFileSync(agentFile(), renderTickPlist({ bin: '/opt/demo/bin/seeyourai', path: '/usr/bin', home, seeyouraiHome, env: seeyouraiHome === syHome ? [] : [['SEEYOURAI_HOME', seeyouraiHome]] }))

test('2. the job goes only when the daemon is an installed service AND ticked in the last 90 s (macOS)', async () => {
  writeAgent(syHome)
  const f = fakes({ loaded: true })
  const line = await retireTickJob({ ...base(f, 'darwin'), serviceInstalled: async () => true, daemonTicked: ms => ms === 90_000 })
  expect(line).toContain('removed')
  expect(existsSync(agentFile())).toBe(false)
  expect(f.s.loaded).toBe(false)
})

test('2. the daemon\'s own stamp is what is read: a stale or missing stamp keeps the job and says why', async () => {
  writeAgent(syHome)
  const f = fakes()
  const o = { ...base(f, 'darwin'), serviceInstalled: async () => true }
  expect(await retireTickJob(o)).toContain('stays until the dashboard has run schedules itself')
  await stampTick(syHome, 'job')
  expect(await retireTickJob(o)).toContain('stays until')
  expect(existsSync(agentFile())).toBe(true)
  await stampTick(syHome, 'daemon')
  expect(await retireTickJob(o)).toContain('removed')
  expect(existsSync(agentFile())).toBe(false)
})

test('2. without an installed service the job stays, in one plain line', async () => {
  writeAgent(syHome)
  const f = fakes({ crontab: block().join('\n') })
  const line = await retireTickJob({ ...base(f, 'darwin'), serviceInstalled: async () => false, daemonTicked: () => true })
  expect(line).toContain('not installed as a service')
  expect(line).not.toContain('\n')
  expect(existsSync(agentFile())).toBe(true)
  expect(f.s.crontab).toBe(block().join('\n'))
})

test('2. on Linux only our block goes; every other crontab line stays, and another home\'s block is never touched', async () => {
  const mine = ['MAILTO=me@example.com', '0 3 * * * /usr/local/bin/backup', ...block(), '*/5 * * * * /usr/bin/other']
  const f = fakes({ crontab: mine.join('\n') })
  expect(await retireTickJob({ ...base(f, 'linux'), serviceInstalled: async () => true, daemonTicked: () => true, outlivesLogout: async () => true })).toContain('removed')
  expect(f.s.crontab).toBe(['MAILTO=me@example.com', '0 3 * * * /usr/local/bin/backup', '*/5 * * * * /usr/bin/other'].join('\n'))

  const theirs = ['0 3 * * * /usr/local/bin/backup', ...block(join(dir, 'other-home'))].join('\n')
  const g = fakes({ crontab: theirs })
  expect(await retireTickJob({ ...base(g, 'linux'), serviceInstalled: async () => true, daemonTicked: () => true, outlivesLogout: async () => true })).toBeNull()
  expect(g.s.crontab).toBe(theirs)
  expect(g.s.calls).not.toContain('crontab -')
})

test('2. another home\'s LaunchAgent is never removed; a crontab that is only our block is removed whole', async () => {
  writeAgent(join(dir, 'other-home'))
  const f = fakes()
  expect(await retireTickJob({ ...base(f, 'darwin'), serviceInstalled: async () => true, daemonTicked: () => true })).toBeNull()
  expect(existsSync(agentFile())).toBe(true)
  const h = fakes({ crontab: block().join('\n') })
  const r = await removeTickJob(base(h, 'linux'))
  expect(r.removed).toHaveLength(1)
  expect(h.s.crontab).toBeNull()
})

test('2. a crontab that cannot be read is left alone', async () => {
  const exec = async (): Promise<ExecResult> => ({ code: 1, stdout: '', stderr: 'crontab: Operation not permitted' })
  expect(await retireTickJob({ ...base(fakes(), 'linux'), exec, serviceInstalled: async () => true, daemonTicked: () => true })).toBeNull()
})

const on = (o: Partial<Parameters<typeof backgroundOn>[0]> = {}) => {
  const calls: string[] = []
  return { calls, run: () => backgroundOn({
    installed: async () => false, blocked: async () => null,
    install: async () => { calls.push('install') }, start: async () => { calls.push('start'); return 'daemon start → demo' },
    withoutServices: async () => null,
    retire: async () => { calls.push('retire'); return 'old job removed' }, ...o,
  }) }
}

test('3. background on installs the service first, starts it, and only then removes the job', async () => {
  const t = on()
  const r = await t.run()
  expect(r.ok).toBe(true)
  expect(t.calls).toEqual(['install', 'start', 'retire'])
  expect(r.lines.at(-1)).toBe('old job removed')
})

test('3. an installed service is not installed again', async () => {
  const t = on({ installed: async () => true })
  await t.run()
  expect(t.calls).toEqual(['start', 'retire'])
})

test('3. when the service cannot be installed the job stays, and the person is told schedules need it', async () => {
  for (const o of [{ install: async () => { throw new Error('launchctl enable failed') } }, { blocked: async () => 'the system cannot run user services in this session.' }]) {
    const t = on(o)
    const r = await t.run()
    expect(r.ok).toBe(false)
    expect(t.calls).not.toContain('retire')
    expect(r.lines[0]).toContain('Schedules need the dashboard to run as a service')
    expect(r.lines[0]).toContain('left as it is')
  }
})

test('3. a service that installed but did not start still counts, with a plain line', async () => {
  const r = await on({ start: async () => { throw new Error('port in use') } }).run()
  expect(r.ok).toBe(true)
  expect(r.lines.join('\n')).toContain('did not start just now (port in use)')
})

test('3. a Linux without user services gets the crontab line: nothing else would start the dashboard there', async () => {
  const t = on({ withoutServices: async () => 'crontab line installed' })
  const r = await t.run()
  expect(r).toEqual({ ok: true, lines: [expect.stringContaining('crontab line installed')] })
  expect(t.calls).toEqual([])
})

test('1 and 4. only `background on` can write the job (a Linux without user services), and the watch never puts it back', () => {
  const root = join(import.meta.dir, '..', 'src')
  const hits: string[] = []
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name)
    if (e.isDirectory()) walk(p)
    else if (/\.tsx?$/.test(e.name) && !p.endsWith('service/register-cron.ts') && /\bregister(Tick|Cron)\b/.test(readFileSync(p, 'utf8'))) hits.push(p)
  } }
  walk(root)
  // service/index.ts only re-exports it (the door older callers use).
  expect(hits.map(h => h.slice(root.length + 1)).sort()).toEqual(['cli/tick-cli.ts', 'service/index.ts'])
})

test('6. older code still writes its own job by itself (registerTick is unchanged and independent of the daemon check)', async () => {
  const f = fakes()
  const out = await registerTick('/opt/demo/bin/seeyourai', { platform: 'linux', exec: f.exec, path: '/usr/bin:/bin', env: {} })
  expect(out).toContain('crontab updated')
  expect(f.s.crontab).toContain(`* * * * * /opt/demo/bin/seeyourai tick`)
})

test('2. on Linux the crontab line stays where a logout ends the dashboard service, and goes where it does not', async () => {
  const tab = [...block(), '0 5 * * * /opt/demo/other'].join('\n')
  for (const [linger, gone] of [['no', false], ['yes', true], ['', false]] as const) {
    const f = fakes({ crontab: tab })
    const exec: typeof f.exec = async (cmd, opts) => (cmd[0] === 'loginctl' ? { code: linger ? 0 : 1, stdout: `Linger=${linger}\n`, stderr: '' } : f.exec(cmd, opts))
    const o = { ...base(f, 'linux'), exec }
    const line = await retireTickJob({ ...o, env: { ...o.env, USER: 'demo' }, serviceInstalled: async () => true, daemonTicked: () => true })
    expect(line).toContain(gone ? 'was removed' : 'stops the dashboard when you log out')
    expect(f.s.crontab!.includes('SEEYOURAI TICK')).toBe(!gone)
    expect(f.s.crontab).toContain('/opt/demo/other')
  }
})

test('7. on macOS the daemon never changes the crontab (the system would ask the person); only `background on` does', async () => {
  const tab = ['0 9 * * * /opt/demo/other', ...block()].join('\n')
  const f = fakes({ crontab: tab })
  const o = { ...base(f, 'darwin'), serviceInstalled: async () => true, daemonTicked: () => true }
  const line = await retireTickJob(o)
  expect(line).toContain(CRON_WAITS)
  expect(line).toContain('seeyourai background on')
  expect(f.s.crontab).toBe(tab)
  expect(f.s.calls.some(c => c === 'crontab -' || c === 'crontab -r')).toBe(false)
  // The person runs `background on`: now it goes.
  expect(await retireTickJob({ ...o, crontabOk: true })).toContain('removed')
  expect(f.s.crontab).toBe('0 9 * * * /opt/demo/other')
})

test('7. on macOS a LaunchAgent still goes by itself while the crontab line waits for the person', async () => {
  writeAgent(syHome)
  const tab = block().join('\n')
  const f = fakes({ crontab: tab, loaded: true })
  const line = await retireTickJob({ ...base(f, 'darwin'), serviceInstalled: async () => true, daemonTicked: () => true })
  expect(line).toContain('was removed')
  expect(line).toContain(CRON_WAITS)
  expect(existsSync(agentFile())).toBe(false)
  expect(f.s.crontab).toBe(tab)
})

test('7. on Linux the crontab is changed without asking (no system question there)', async () => {
  const f = fakes({ crontab: block().join('\n') })
  const line = await retireTickJob({ ...base(f, 'linux'), serviceInstalled: async () => true, outlivesLogout: async () => true, daemonTicked: () => true })
  expect(line).toContain('removed')
  expect(f.s.crontab).toBe(null)
})

test('7. the daemon stops asking once the crontab line waits or the removal failed (no question every 10 minutes)', () => {
  const src = readFileSync(join(import.meta.dir, '..', 'src', 'commands', 'daemon.ts'), 'utf8')
  expect(src).toMatch(/line\.includes\(CRON_WAITS\)/)
  expect(src).toMatch(/line\.startsWith\('The background job was left as it is'\)/)
  expect(src).not.toMatch(/retireTickJob\(\{[^}]*crontabOk/)
})
