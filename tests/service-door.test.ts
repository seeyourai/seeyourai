// The front door of the Service (src/service/index.ts), on made-up homes in temp folders and a fake exec: nothing here touches
// this computer's launchd, systemd or crontab.

import { expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  assertUnitKeepsTmux, createBackgroundWatch, createDaemonTick, DAEMON_LABEL, DAEMON_UNIT, daemonUnit, daemonUnitPath, DEFAULT_PORT,
  describeBackground, everyMinute, installedTickServes, processStart, registerTick, serviceFiles, serviceLoaded, serviceSays,
  userServicesUp,
} from '../src/service/index.ts'
import { mkdtempSync } from './tmp.ts'

type R = { code: number; stdout: string; stderr: string }
const ok = (stdout = ''): R => ({ code: 0, stdout, stderr: '' })

test('the dashboard service file is where install.sh puts it, and the usual port is 4300', () => {
  const home = mkdtempSync('/tmp/svc-door-')
  expect(daemonUnitPath('darwin', {}, home)).toBe(join(home, 'Library', 'LaunchAgents', `${DAEMON_LABEL}.plist`))
  expect(daemonUnitPath('linux', {}, home)).toBe(join(home, '.config', 'systemd', 'user', `${DAEMON_UNIT}.service`))
  expect(daemonUnitPath('linux', { SEEYOURAI_SYSTEMD_USER: '/x/units' }, home)).toBe(`/x/units/${DAEMON_UNIT}.service`)
  expect(daemonUnitPath('win32', {}, home)).toBe(null)
  expect(DEFAULT_PORT).toBe(4300)
})

test('a service file for this home is ours, with its port; one for another home is left alone', () => {
  const home = mkdtempSync('/tmp/svc-door-')
  const dir = join(home, 'units')
  mkdirSync(dir)
  const env = { SEEYOURAI_SYSTEMD_USER: dir, SEEYOURAI_HOME: join(home, '.seeyourai') }
  const file = join(dir, `${DAEMON_UNIT}.service`)
  // No file in a looked-in folder that is not the usual one: nothing here is ours to touch.
  expect(daemonUnit({ platform: 'linux', env, home })).toMatchObject({ whose: 'other', file: null })
  writeFileSync(file, `[Service]\nEnvironment=SEEYOURAI_HOME=${join(home, '.seeyourai')}\nExecStart=/opt/bin/seeyourai internal daemon --port 4411\n`)
  expect(daemonUnit({ platform: 'linux', env, home })).toMatchObject({ whose: 'ours', file, port: 4411 })
  writeFileSync(file, `[Service]\nEnvironment=SEEYOURAI_HOME=${join(home, 'elsewhere')}\nExecStart=/opt/bin/seeyourai internal daemon\n`)
  const other = daemonUnit({ platform: 'linux', env, home })
  expect(other).toMatchObject({ whose: 'other', file, port: 4300 })
  expect(other.why).toContain('left alone')
  expect(serviceSays(file, 'SEEYOURAI_HOME', home)).toBe(join(home, 'elsewhere'))
})

test('service files of an agent are found by what they launch', async () => {
  const home = mkdtempSync('/tmp/svc-door-')
  writeFileSync(join(home, 'ai.seeyour.mybot.plist'), '<plist><dict><key>Label</key><string>x</string><key>ProgramArguments</key><array><string>/opt/bin/seeyourai</string><string>bot</string><string>launch</string><string>mybot</string></array></dict></plist>')
  writeFileSync(join(home, 'unrelated.plist'), '<plist><dict><key>Label</key><string>y</string></dict></plist>')
  const found = await serviceFiles('mybot', home, '.plist')
  expect(found.map(f => f.path)).toEqual([join(home, 'ai.seeyour.mybot.plist')])
  expect(await serviceFiles('otherbot', home, '.plist')).toEqual([])
})

test('the service manager is asked through the exec it is given', async () => {
  const asked: string[][] = []
  const exec = async (cmd: string[]): Promise<R> => { asked.push(cmd); return cmd.includes('show-environment') ? { code: 1, stdout: '', stderr: 'no bus' } : ok('ActiveState=active\nKillMode=control-group\n') }
  expect(await userServicesUp({ platform: 'darwin', exec })).toBe(true)
  expect(await userServicesUp({ platform: 'win32', exec })).toBe(false)
  expect(await userServicesUp({ platform: 'linux', exec })).toBe(false)
  expect(asked).toEqual([['systemctl', '--user', 'show-environment']])
  expect(await serviceLoaded({ manager: 'launchd', id: 'ai.seeyour.x' }, { uid: 501, exec: async cmd => { asked.push(cmd); return ok() } })).toBe(true)
  expect(asked.at(-1)).toEqual(['launchctl', 'print', 'gui/501/ai.seeyour.x'])
  await expect(assertUnitKeepsTmux('seeyourai-daemon', { exec })).rejects.toThrow('KillMode=control-group')
  await assertUnitKeepsTmux('seeyourai-daemon', { exec: async () => ok('ActiveState=active\nKillMode=process\n') })
})

test('the every-minute tick: one at a time, never throws, a bad exit is false', async () => {
  const lines: string[] = []
  let release = () => {}
  const slow = createDaemonTick({ run: () => new Promise<number>(r => { release = () => r(0) }), log: l => lines.push(l) })
  const first = slow.tick()
  expect(await slow.tick()).toBe(false)
  expect(lines).toEqual(['daemon tick: the last one is still running, skipped'])
  release()
  expect(await first).toBe(true)
  expect(await createDaemonTick({ run: async () => 3, log: l => lines.push(l) }).tick()).toBe(false)
  expect(lines.at(-1)).toBe('daemon tick: exited 3')
  expect(await createDaemonTick({ run: async () => { throw new Error('boom') }, log: l => lines.push(l) }).tick()).toBe(false)
  expect(lines.at(-1)).toBe('daemon tick: boom')
})

test('everyMinute waits to just past the next minute, and stop ends it', () => {
  const waits: number[] = []
  let stopped = 0
  let fired = 0
  const stop = everyMinute(() => { fired++ }, () => 90_000, (ms, f) => { waits.push(ms); if (waits.length === 1) f(); return { stop: () => { stopped++ } } })
  expect(waits).toEqual([30_250, 30_250])
  expect(fired).toBe(1)
  stop()
  expect(stopped).toBe(1)
})

test('registerTick on Linux writes one managed block into the crontab, and writes nothing when it is current', async () => {
  let crontab = 'MAILTO=me\n'
  const writes: string[] = []
  const exec = async (cmd: string[], o?: { stdin?: string }): Promise<R> => {
    if (cmd[0] === 'crontab' && cmd[1] === '-l') return ok(crontab)
    if (cmd[0] === 'crontab' && cmd[1] === '-') { crontab = (o?.stdin ?? '').replace(/\n$/, ''); writes.push(crontab); return ok() }
    return { code: 1, stdout: '', stderr: 'unexpected' }
  }
  const o = { platform: 'linux' as const, path: '/usr/bin:/bin', env: {}, exec }
  expect(await registerTick('/opt/bin/seeyourai', o)).toBe('crontab updated (machine tick: /opt/bin/seeyourai tick)')
  expect(crontab).toContain('MAILTO=me')
  expect(crontab).toContain('* * * * * /opt/bin/seeyourai tick')
  expect(await registerTick('/opt/bin/seeyourai', o)).toBe('crontab already current — no write')
  expect(writes).toHaveLength(1)
  expect(await installedTickServes(join(mkdtempSync('/tmp/svc-door-'), '.seeyourai'), { platform: 'linux', crontab: async () => crontab, home: '/nonexistent-home' })).toBe('other')
})

test('registerTick on macOS writes the LaunchAgent file, and refuses another home\'s', async () => {
  const home = mkdtempSync('/tmp/svc-door-')
  const agents = join(home, 'agents')
  const env = { SEEYOURAI_LAUNCHAGENTS: agents, SEEYOURAI_NO_LOAD: '1', SEEYOURAI_HOME: join(home, '.seeyourai') }
  const exec = async (cmd: string[]): Promise<R> => (cmd[0] === 'crontab' ? { code: 1, stdout: '', stderr: 'no crontab for me' } : ok())
  const o = { platform: 'darwin' as const, home, path: '/usr/bin:/bin', env, exec }
  expect(await registerTick('/opt/bin/seeyourai', o)).toContain('written')
  const file = join(agents, 'ai.seeyour.tick.plist')
  expect(readFileSync(file, 'utf8')).toContain('<string>/opt/bin/seeyourai</string>')
  expect(existsSync(join(home, '.seeyourai', '.watchdog'))).toBe(true)
  expect(await registerTick('/opt/bin/seeyourai', o)).toContain('already current')
  expect(await installedTickServes(join(home, '.seeyourai'), { platform: 'darwin', env, home })).toBe('this')
  await expect(registerTick('/opt/bin/seeyourai', { ...o, env: { ...env, SEEYOURAI_HOME: join(home, 'second') } })).rejects.toThrow('left alone')
})

test('the background watch says when the every-minute job has stopped', () => {
  const now = 10 * 3_600_000
  expect(describeBackground(now - 30_000, now)).toMatchObject({ running: true, message: null })
  expect(describeBackground(null, now).message).toBe('Background running has never started: schedules and updates are paused.')
  expect(describeBackground(now - 3 * 3_600_000, now)).toMatchObject({ running: false, hoursAgo: 3 })
  expect(describeBackground(now - 30_000, now, 'daemon')).toMatchObject({ running: true, message: null })
  expect(typeof createBackgroundWatch).toBe('function')
})

// macOS asks ps for it; Linux reads /proc.
const startTest = process.platform === 'linux' ? test : needs('ps').test
startTest('a process start is told for this very process, and not for one that is not there', () => {
  const t = processStart(process.pid)
  expect(t).not.toBe(null)
  expect(Math.abs(Date.now() / 1000 - t!)).toBeLessThan(10 * 365 * 86_400)
  expect(t! <= Date.now() / 1000 + 2).toBe(true)
  expect(processStart(2 ** 22 + 12345, { platform: 'darwin', ps: () => null })).toBe(null)
})
