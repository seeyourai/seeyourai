// Rolling waits while a thread writer of an older build may be running (src/lib/channels/thread-writers.ts).
// The process list and environments are injected: nothing here runs ps.

import { beforeEach, describe, expect, onTestFinished, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from './tmp'
import type { ProcRow } from '../src/lib/system/proc.ts'
import {
  forgetRollChecks, isOtherHome, lockOwner, markThreadWriter, readMarkers, rollWaitsFor, threadWriterKind, unmarkedWriters, writersDir, CHECK_MS, WRITER_LEVEL,
} from '../src/lib/channels/thread-writers.ts'
import { appendThreadLine, chatDir, threadPath } from '../src/commands/chat.ts'
import { archiveFilesSync } from '../src/lib/core/segments.ts'
import { threadsLockPath } from '../src/lib/channels/thread-roll.ts'

const BOT = 'helperbot'
const T0 = Date.parse('2031-01-10T10:00:00.000Z')
const row = (pid: number, command: string, start = T0 - 60_000, stat = 'S'): ProcRow => ({ pid, ppid: 1, pgid: pid, stat, start, command })
const WEB = '/opt/seeyourai/bin/seeyourai internal channel web'
const WEB_CHECKOUT = 'bun --no-env-file /opt/seeyourai/channels/web/server.ts'
const DAEMON = '/opt/seeyourai/bin/seeyourai internal daemon --port 4300'

beforeEach(() => forgetRollChecks())

describe('which processes are thread writers', () => {
  test('web channel servers and dashboards, compiled or from a checkout; nothing else', () => {
    expect(threadWriterKind(WEB)).toBe('web-channel')
    expect(threadWriterKind(WEB_CHECKOUT)).toBe('web-channel')
    expect(threadWriterKind(DAEMON)).toBe('dashboard')
    expect(threadWriterKind('/opt/seeyourai/bin/seeyourai dashboard --port 4400')).toBe('dashboard')
    expect(threadWriterKind('bun /opt/seeyourai/src/cli.ts dashboard')).toBe('dashboard')
    expect(threadWriterKind('/opt/seeyourai/bin/seeyourai internal channel mail')).toBeNull()
    expect(threadWriterKind('/opt/seeyourai/bin/seeyourai internal channel webhook')).toBeNull()
    expect(threadWriterKind('/opt/seeyourai/bin/seeyourai chat send hello')).toBeNull()
    expect(threadWriterKind('vim notes-about-internal-daemons.txt')).toBeNull()
    // Only the program counts, not a word in its arguments: a tmux or shell line that starts a dashboard is not one.
    expect(threadWriterKind('tmux -L demo new-session -d -s demo env SEEYOURAI_HOME=/tmp/demo-home seeyourai dashboard')).toBeNull()
    expect(threadWriterKind("zsh -c 'seeyourai internal channel web'")).toBeNull()
    // A checkout run through bun: relative or full path to cli.ts.
    expect(threadWriterKind('bun src/cli.ts internal daemon')).toBe('dashboard')
    expect(threadWriterKind('bun run /opt/seeyourai/src/cli.ts internal channel web')).toBe('web-channel')
  })

  test('a home spelled another way is still this home; a different or missing folder is another', () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-home-'))
    const other = mkdtempSync(join(tmpdir(), 'tw-other-'))
    const link = `${home}-link`
    symlinkSync(home, link)
    onTestFinished(() => rmSync(link, { force: true }))
    expect(isOtherHome(`${home}/`, home)).toBe(false)
    expect(isOtherHome(link, home)).toBe(false)
    expect(isOtherHome(other, home)).toBe(true)
    expect(isOtherHome('/no/such/home', home)).toBe(true) // a home that is gone is not this one
    expect(isOtherHome(home, '/no/such/home')).toBe(false) // ours cannot be resolved: counts as ours
  })

  test('the home and agent of a threads lock', () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    expect(lockOwner(threadsLockPath(chatDir(home, BOT)))).toEqual({ home, bot: BOT })
  })
})

describe('markers', () => {
  test('a marker is written with the lock level, and removed again; markers of processes that are gone are cleared', () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    mkdirSync(writersDir(home), { recursive: true })
    writeFileSync(join(writersDir(home), '999991.json'), JSON.stringify({ pid: 999991, at: T0, level: 1, kind: 'web-channel' }))
    const remove = markThreadWriter(home, 'web-channel', { pid: 4242, now: () => T0, alive: p => p !== 999991, onExit: false })
    expect(readdirSync(writersDir(home)).sort()).toEqual(['4242.json'])
    expect(readMarkers(home).get(4242)).toEqual({ pid: 4242, at: T0, level: WRITER_LEVEL, kind: 'web-channel' })
    remove()
    expect(existsSync(join(writersDir(home), '4242.json'))).toBe(false)
  })

  test('a damaged marker, or one under another pid\'s name, vouches for nobody', () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    mkdirSync(writersDir(home), { recursive: true })
    writeFileSync(join(writersDir(home), '10.json'), '{not json')
    writeFileSync(join(writersDir(home), '11.json'), JSON.stringify({ pid: 12, at: T0, level: 1, kind: 'web-channel' }))
    expect(readMarkers(home).size).toBe(0)
  })
})

describe('unmarkedWriters', () => {
  const env = (home: string, bot = BOT) => `${WEB} SEEYOURAI_HOME=${home} BOT_NAME=${bot} PATH=/usr/bin`

  test('a channel server of this agent with no marker (an older build) is found; one with its marker is not', () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    markThreadWriter(home, 'web-channel', { pid: 200, now: () => T0, alive: () => true, onExit: false })
    const rows = [row(100, WEB), row(200, WEB), row(300, '/usr/bin/vim')]
    const found = unmarkedWriters(home, BOT, { rows: () => rows, readEnv: () => env(home), selfPid: 1 })
    expect(found!.map(r => r.pid)).toEqual([100])
  })

  test('a marker written before its process started (a reused pid) vouches for nobody', () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    markThreadWriter(home, 'web-channel', { pid: 200, now: () => T0, alive: () => true, onExit: false })
    const found = unmarkedWriters(home, BOT, { rows: () => [row(200, WEB, T0 + 5_000)], readEnv: () => env(home), selfPid: 1 })
    expect(found!.map(r => r.pid)).toEqual([200])
  })

  test('a marker of a lower lock level than a roll needs vouches for nobody', () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    mkdirSync(writersDir(home), { recursive: true })
    writeFileSync(join(writersDir(home), '200.json'), JSON.stringify({ pid: 200, at: T0, level: 0, kind: 'web-channel' }))
    expect(unmarkedWriters(home, BOT, { rows: () => [row(200, WEB)], readEnv: () => env(home), selfPid: 1 })!.map(r => r.pid)).toEqual([200])
  })

  test("another agent's channel server, or another home's, is not ours; an unreadable environment is counted", () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    const envs: Record<number, string | null> = {
      101: env(home, 'otherbot'),
      102: env('/elsewhere/.seeyourai'),
      103: null,
      104: `${WEB} PATH=/usr/bin`, // names neither: may be ours
      105: `${DAEMON} SEEYOURAI_HOME=${home}`, // a dashboard serves every agent of its home
    }
    const rows = [row(101, WEB), row(102, WEB), row(103, WEB_CHECKOUT), row(104, WEB), row(105, DAEMON)]
    const found = unmarkedWriters(home, BOT, { rows: () => rows, readEnv: p => envs[p] ?? null, selfPid: 1 })
    expect(found!.map(r => r.pid)).toEqual([103, 104, 105])
  })

  test('this process, and a zombie, are never counted', () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    const found = unmarkedWriters(home, BOT, { rows: () => [row(7, WEB), row(8, WEB, T0, 'Z')], readEnv: () => env(home), selfPid: 7 })
    expect(found).toEqual([])
  })

  test('a process list that cannot be read says so (null)', () => {
    expect(unmarkedWriters(mkdtempSync(join(tmpdir(), 'tw-')), BOT, { rows: () => null })).toBeNull()
  })
})

describe('rollWaitsFor', () => {
  test('says why, logs it once, and keeps its answer for CHECK_MS', () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    let now = T0
    let lists = 0
    const logs: string[] = []
    const o = { now: () => now, rows: () => { lists++; return [row(100, WEB)] }, readEnv: () => null, selfPid: 1, log: (s: string) => logs.push(s) }
    expect(rollWaitsFor(home, BOT, o)).toContain('pid 100')
    expect(rollWaitsFor(home, BOT, o)).toContain('pid 100')
    expect(lists).toBe(1)
    now += CHECK_MS
    expect(rollWaitsFor(home, BOT, o)).toContain('pid 100')
    expect(lists).toBe(2)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain(`not rolling ${BOT}'s threads`)
  })

  test('no unmarked writer: no wait; a process list that cannot be read: wait', () => {
    expect(rollWaitsFor(mkdtempSync(join(tmpdir(), 'tw-')), BOT, { rows: () => [row(5, '/usr/bin/vim')], selfPid: 1 })).toBeNull()
    expect(rollWaitsFor(mkdtempSync(join(tmpdir(), 'tw-')), BOT, { rows: () => null, selfPid: 1 })).toContain('could not be read')
  })
})

describe('a due roll waits for an older writer', () => {
  const OLD_TS = '2031-01-31T23:59:59.000Z'
  const NEW_TS = '2031-02-01T00:00:01.000Z'
  const line = (id: string, ts: string) => ({ direction: 'in', text: id, ts, id })

  test('with an unmarked channel server running, the line goes to the live file and nothing rolls; once it is gone, the next append rolls', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    await appendThreadLine(home, BOT, 'main', line('jan', OLD_TS), { enabled: true, gate: () => null, now: () => new Date(OLD_TS), log: () => {} })
    const live = threadPath(home, BOT, 'main')
    let rows = [row(100, WEB)]
    const logs: string[] = []
    const gate = () => rollWaitsFor(home, BOT, { rows: () => rows, readEnv: () => null, selfPid: 1, now: () => T0, log: s => logs.push(s) })
    await appendThreadLine(home, BOT, 'main', line('feb-1', NEW_TS), { enabled: true, gate, now: () => new Date(NEW_TS), log: () => {} })
    expect(archiveFilesSync(live)).toEqual([])
    expect(logs.join('\n')).toContain('pid 100')
    // The older server restarted on this build (or went away).
    forgetRollChecks()
    rows = []
    await appendThreadLine(home, BOT, 'main', line('feb-2', NEW_TS), { enabled: true, gate, now: () => new Date(NEW_TS), log: () => {} })
    expect(archiveFilesSync(live).map(a => a.split('/').at(-1))).toEqual(['2031-01.jsonl'])
  })

  test('rolling off: the check is never made', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    let asked = 0
    const gate = () => { asked++; return null }
    await appendThreadLine(home, BOT, 'main', line('jan', OLD_TS), { enabled: false, gate, now: () => new Date(OLD_TS), log: () => {} })
    await appendThreadLine(home, BOT, 'main', line('feb', NEW_TS), { enabled: false, gate, now: () => new Date(NEW_TS), log: () => {} })
    expect(asked).toBe(0)
  })

  test('nothing due: the check is not made (an ordinary append never reads the process list)', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tw-'))
    let asked = 0
    const gate = () => { asked++; return null }
    await appendThreadLine(home, BOT, 'main', line('a', NEW_TS), { enabled: true, gate, now: () => new Date(NEW_TS), log: () => {} })
    await appendThreadLine(home, BOT, 'main', line('b', NEW_TS), { enabled: true, gate, now: () => new Date(NEW_TS), log: () => {} })
    expect(asked).toBe(0)
  })
})
