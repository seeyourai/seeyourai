// The OOMPolicy repair, against a throwaway home: systemctl is a fake, and nothing on this machine is touched.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { keepJobsOnOom, removeOomDropIn } from '../src/service/index.ts'
import { mkdtempSync } from './tmp'

const templates = join(import.meta.dir, '..', 'src/templates/services/linux')
let home: string, sya: string, units: string
let calls: string[], said: string[], code: number

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-oom-'))
  sya = join(home, '.seeyourai')
  units = join(home, '.config', 'systemd', 'user')
  mkdirSync(join(sya, 'bots'), { recursive: true })
  mkdirSync(units, { recursive: true })
  writeFileSync(join(sya, 'bots', 'helperbot.env'), `BOT_DIR=${join(home, 'helperbot')}\n`)
  calls = []
  said = []
  code = 0
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const repair = (over: Partial<Parameters<typeof keepJobsOnOom>[0]> = {}) => keepJobsOnOom({
  seeyouraiHome: sya, home, platform: 'linux', env: {}, say: line => said.push(line),
  exec: async cmd => (calls.push(cmd.join(' ')), { code, stdout: '', stderr: code ? 'no bus' : '' }),
  ...over,
})
const put = (name: string, text: string) => {
  const p = join(units, name)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, text)
  return p
}
const old = (run: string) => `[Service]\nExecStart=%h/.seeyourai/bin/seeyourai ${run}\nKillMode=process\n`
const dropIn = (unit: string) => join(`${unit}.d`, 'seeyourai-oom.conf')

test('both templates carry the line under [Service]', () => {
  for (const f of ['seeyourai-daemon.service.example', 'seeyourai.service.example']) {
    const service = readFileSync(join(templates, f), 'utf8').split('\n[Service]\n')[1]!.split('\n[Install]')[0]!
    expect(service).toContain('\nOOMPolicy=continue')
    // What grows in an agent's unit is for the guard to find.
    expect(service.includes('\nManagedOOMPreference=avoid')).toBe(f.includes('daemon'))
  }
})

test('old units get a drop-in and one reload, and the second time nothing happens', async () => {
  const daemon = put('seeyourai-daemon.service', old('internal daemon'))
  const agent = put('seeyourai-helperbot.service', old('launch helperbot'))
  await repair()
  expect(readFileSync(dropIn(daemon), 'utf8')).toBe('[Service]\nOOMPolicy=continue\nManagedOOMPreference=avoid\n')
  expect(readFileSync(dropIn(agent), 'utf8')).toBe('[Service]\nOOMPolicy=continue\n')
  expect(calls).toEqual(['systemctl --user daemon-reload'])
  expect(said).toHaveLength(1)
  await repair()
  expect(calls).toHaveLength(1)
  expect(said).toHaveLength(1)
})

test('a unit from the template needs nothing', async () => {
  const daemon = put('seeyourai-daemon.service', readFileSync(join(templates, 'seeyourai-daemon.service.example'), 'utf8'))
  await repair()
  expect(existsSync(dropIn(daemon))).toBe(false)
  expect([calls, said]).toEqual([[], []])
})

test.each([
  ['the unit itself', 'seeyourai-daemon.service'],
  ['its drop-in', 'seeyourai-daemon.service.d/override.conf'],
  ['a drop-in for every seeyourai unit', 'seeyourai-.service.d/mine.conf'],
  ['a drop-in for every service', 'service.d/mine.conf'],
])("an owner's OOMPolicy in %s stays", async (_, at) => {
  const daemon = put('seeyourai-daemon.service', old('internal daemon'))
  put(at, `${at.endsWith('.service') ? old('internal daemon') : '[Service]\n'}OOMPolicy=kill\n`)
  await repair()
  expect(readFileSync(dropIn(daemon), 'utf8')).toBe('[Service]\nManagedOOMPreference=avoid\n')
  await repair()
  expect(calls).toHaveLength(1)
})

test('a drop-in from before gets the second line, once; not where its owner chose, nor one that says anything else', async () => {
  const daemon = put('seeyourai-daemon.service', old('internal daemon'))
  const before = '[Service]\nOOMPolicy=continue\n'
  put('seeyourai-daemon.service.d/seeyourai-oom.conf', before)
  code = 1
  await repair()
  expect(readFileSync(dropIn(daemon), 'utf8')).toBe(before) // systemd did not take it: as it was
  code = 0
  await repair()
  expect(readFileSync(dropIn(daemon), 'utf8')).toBe('[Service]\nOOMPolicy=continue\nManagedOOMPreference=avoid\n')
  await repair()
  expect(calls).toHaveLength(2)
  writeFileSync(dropIn(daemon), before)
  const mine = put('seeyourai-daemon.service.d/mine.conf', '[Service]\nManagedOOMPreference=none\n')
  await repair()
  expect(readFileSync(dropIn(daemon), 'utf8')).toBe(before)
  rmSync(mine)
  writeFileSync(dropIn(daemon), '[Service]\nOOMPolicy=stop\n')
  await repair()
  expect(readFileSync(dropIn(daemon), 'utf8')).toBe('[Service]\nOOMPolicy=stop\n')
  expect(calls).toHaveLength(2)
})

test("foreign units and another home's are not touched", async () => {
  const foreign = put('rocket.service', '[Service]\nExecStart=/usr/bin/rocket launch helperbot\n')
  const daemon = put('seeyourai-daemon.service', `${old('internal daemon')}Environment=SEEYOURAI_HOME=${join(home, 'other')}\n`)
  const agent = put('seeyourai-helperbot.service', `${old('launch helperbot')}Environment=SEEYOURAI_HOME=${join(home, 'other')}\n`)
  await repair()
  for (const u of [foreign, daemon, agent]) expect(existsSync(`${u}.d`)).toBe(false)
  expect(calls).toEqual([])
})

test('nothing on macOS', async () => {
  const daemon = put('seeyourai-daemon.service', old('internal daemon'))
  await repair({ platform: 'darwin' })
  expect(existsSync(`${daemon}.d`)).toBe(false)
  expect(calls).toEqual([])
})

test('a failing systemctl says one line, throws nothing, and the next start tries again', async () => {
  const daemon = put('seeyourai-daemon.service', old('internal daemon'))
  code = 1
  await repair()
  expect(said).toEqual([expect.stringContaining('no bus')])
  expect(existsSync(`${daemon}.d`)).toBe(false)
  await repair({ exec: async () => { throw new Error('spawn failed') } })
  expect(said).toHaveLength(2)
  code = 0
  await repair()
  expect(existsSync(dropIn(daemon))).toBe(true)
})

test('removing takes only the drop-in as written, and keeps a folder with more in it', async () => {
  const daemon = put('seeyourai-daemon.service', old('internal daemon'))
  await repair()
  const other = put('seeyourai-daemon.service.d/override.conf', '[Service]\nNice=5\n')
  await removeOomDropIn(daemon)
  expect(existsSync(dropIn(daemon))).toBe(false)
  expect(existsSync(other)).toBe(true)
  writeFileSync(dropIn(daemon), '[Service]\nOOMPolicy=kill\n')
  await removeOomDropIn(daemon)
  expect(existsSync(dropIn(daemon))).toBe(true)
})
