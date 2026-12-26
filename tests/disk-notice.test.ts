// The owner hears of a computer's disk before it is full, once (src/workers/disk-notice.ts).

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createBusyHistory } from '../src/workers/busy-history.ts'
import type { BusyPoint } from '../src/workers/busy-view.ts'
import { checkComputerDisks, diskOutlook } from '../src/workers/disk-notice.ts'
import { mkdtemp } from './tmp.ts'

const NOW = Date.UTC(2030, 0, 10, 12)
/** Free GB at so many hours ago. */
const points = (...of: [number, number][]): BusyPoint[] => of.map(([ago, d]) => ({ t: (NOW - ago * 3600_000) / 1000, j: 0, d }))

describe('how long a disk has', () => {
  test('the pace of the last day, from at least 6 hours of it; old figures and a disk that is not filling say nothing', () => {
    expect(diskOutlook(points([12, 100], [4, 80], [0, 70]), NOW)).toEqual({ freeGb: 70, hours: 28, dayHours: 28 })
    expect(diskOutlook(points([30, 500], [12, 100], [0, 100]), NOW)).toEqual({ freeGb: 100, hours: null, dayHours: null })
    expect(diskOutlook(points([2, 100], [0, 40]), NOW)).toEqual({ freeGb: 40, hours: null, dayHours: null })
    expect(diskOutlook(points([12, 100], [5, 15]), NOW)).toBeNull()
    expect(diskOutlook([{ t: NOW / 1000, j: 0 }], NOW)).toBeNull()
  })
  test('the last hours must be filling too, and the slower of the two paces counts', () => {
    // 50 GB in one go, 21 hours ago, and nothing since.
    expect(diskOutlook(points([22, 150], [21, 100], [4, 100], [0, 100]), NOW)).toEqual({ freeGb: 100, hours: null, dayHours: expect.closeTo(44, 6) })
    expect(diskOutlook(points([20, 200], [4, 104], [0, 100]), NOW)).toMatchObject({ hours: 100, dayHours: 20 })
    // One big download that ended an hour ago.
    expect(diskOutlook(points([12, 200], [2, 200], [1, 100], [0, 100]), NOW)!.hours).toBeNull()
  })
})

describe('the notice', () => {
  async function world() {
    const dir = await mkdtemp(join(tmpdir(), 'syai-disk-'))
    const sent: string[] = []
    const disks: Record<string, BusyPoint[]> = {}
    let sends = true
    const check = (toldElsewhere?: string) => checkComputerDisks({
      dir, computers: async () => Object.keys(disks), points: async n => disks[n]!, now: () => NOW,
      toldElsewhere: async n => n === toldElsewhere,
      send: async m => { if (sends) sent.push(m); return sends },
    })
    return { dir, sent, disks, check, fail: (v: boolean) => { sends = !v } }
  }

  test('once per computer under 20 GB or full within two days, and again only after it was better', async () => {
    const w = await world()
    w.disks['demo-linux'] = points([0, 19])
    w.disks['demo-mac'] = points([12, 200], [0, 100])
    w.disks['demo-host'] = points([12, 101], [0, 100])
    await w.check()
    await w.check()
    expect(w.sent).toHaveLength(2)
    expect(w.sent[0]).toContain('Disk space on demo-linux: 19.0 GB free.')
    expect(w.sent[1]).toContain('demo-mac: 100.0 GB free. At this pace it is full in about 12 hours.')
    // A little better is not better.
    w.disks['demo-linux'] = points([0, 22])
    await w.check()
    w.disks['demo-linux'] = points([0, 19])
    await w.check()
    expect(w.sent).toHaveLength(2)
    w.disks['demo-linux'] = points([0, 60])
    await w.check()
    w.disks['demo-linux'] = points([0, 10])
    await w.check()
    expect(w.sent).toHaveLength(3)
  })

  test('a big download that is over says nothing, and one notice is not said again because the disk rested for some hours', async () => {
    const w = await world()
    w.disks['demo-linux'] = points([22, 150], [21, 100], [4, 100], [0, 100])
    await w.check()
    expect(w.sent).toEqual([])
    w.disks['demo-linux'] = points([22, 150], [4, 110], [0, 100])
    await w.check()
    w.disks['demo-linux'] = points([22, 150], [4, 100], [0, 100])
    await w.check()
    w.disks['demo-linux'] = points([22, 150], [4, 100], [0, 90])
    await w.check()
    expect(w.sent).toHaveLength(1)
  })

  test('one that did not go out is tried again; one told another way is not said twice', async () => {
    const w = await world()
    w.disks['demo-linux'] = points([0, 5])
    w.fail(true)
    await w.check()
    w.fail(false)
    await w.check()
    await w.check()
    expect(w.sent).toHaveLength(1)
    expect(JSON.parse(await readFile(join(w.dir, 'computer-disk-notice.json'), 'utf8'))).toEqual({ told: ['demo-linux'] })
    const other = await world()
    other.disks['demo-linux'] = points([0, 5])
    await other.check('demo-linux')
    await other.check()
    expect(other.sent).toEqual([])
  })

  test('told before a restart is not told again', async () => {
    const w = await world()
    await writeFile(join(w.dir, 'computer-disk-notice.json'), '{"told":["demo-linux"]}')
    w.disks['demo-linux'] = points([0, 5])
    await w.check()
    expect(w.sent).toEqual([])
  })

  test.each(['{"to', 'null', ''])('a damaged state (%p) never keeps it quiet: told once', async text => {
    const w = await world()
    await writeFile(join(w.dir, 'computer-disk-notice.json'), text)
    w.disks['demo-linux'] = points([0, 5])
    await w.check()
    await w.check()
    expect(w.sent).toHaveLength(1)
  })

  test('a state that cannot be written never keeps it quiet, nor says it every minute', async () => {
    const w = await world()
    await mkdir(join(w.dir, 'computer-disk-notice.json', 'in-the-way'), { recursive: true })
    w.disks['demo-linux'] = points([0, 5])
    for (let i = 0; i < 3; i++) await w.check()
    expect(w.sent).toHaveLength(1)
  })

  test('the busy history keeps the newest disk figure of each 5 minutes', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-diskh-'))
    let now = NOW
    const history = createBusyHistory({ home, authDirPath: authDir(home), now: () => now })
    const machine = { totalMemBytes: 100, availableMemBytes: 50, cores: 4, load1: 1 }
    const GB = 1024 ** 3
    await history.note('demo-linux', { machine, jobs: 0, diskFreeBytes: 50 * GB })
    await history.note('demo-linux', { machine, jobs: 0, diskFreeBytes: 40 * GB })
    await history.note('demo-linux', { machine, jobs: 0 })
    now += 6 * 60_000
    await history.note('demo-linux', { machine, jobs: 0 })
    expect((await history.points('demo-linux', 1)).map(p => p.d)).toEqual([40, undefined])
  })
})
