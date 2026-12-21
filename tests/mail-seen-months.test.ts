// a mailbox's seen/ folder with month folders (seen/YYYY-MM/). The files already
// in seen/ are the oldest month. Nothing writes month folders yet; these fixtures are made by hand.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatherMail } from '../src/mail/store.ts'
import { mailboxIn } from '../src/mail/mailbox.ts'
import { findSeen, seenDirs, seenFiles, seenMonthOf, seenMonths } from '../src/mail/seen.ts'
import { mkdtemp } from './tmp'

let home: string
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'syai-mail-months-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const seen = (bot: string) => join(home, 'mail', bot, 'seen')
async function put(dir: string, id: string, epoch: number) {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${epoch}-${id}.json`), JSON.stringify({ from: 'helperbot', to: 'demo-bot', text: id, id, ts: new Date(epoch).toISOString() }))
}
const T = (iso: string) => Date.parse(iso)

describe('findSeen on a big seen/', () => {
  test('a new mail does not list seen/ again and again: the month list is read once while seen/ is unchanged', async () => {
    const s = seen('demo-bot')
    await put(s, 'a', T('2026-09-01T00:00:00Z'))
    await put(join(s, '2026-11'), 'b', T('2026-11-05T00:00:00Z'))
    const settle = (d: string, ago = 10_000) => utimes(d, new Date(Date.now() - ago), new Date(Date.now() - ago))
    let lists = 0
    const list = (d: string) => { lists++; return seenMonths(d) }
    // Just changed: a listing is not kept, so a second change in the same mtime tick cannot hide a folder.
    findSeen(s, `${T('2026-12-01T00:00:00Z')}-n0.json`, list)
    findSeen(s, `${T('2026-12-01T00:00:00Z')}-n0.json`, list)
    expect(lists).toBe(2)
    lists = 0
    await settle(s)
    for (const id of ['n1', 'n2', 'n3']) expect(findSeen(s, `${T('2026-12-01T00:00:00Z')}-${id}.json`, list)).toBeNull()
    expect(lists).toBe(1)
    // A duplicate in its own month, or flat in seen/, is found without any listing.
    expect(findSeen(s, `${T('2026-11-05T00:00:00Z')}-b.json`, list)).not.toBeNull()
    expect(findSeen(s, `${T('2026-09-01T00:00:00Z')}-a.json`, list)).not.toBeNull()
    expect(lists).toBe(1)
    // A new month folder (seen/ changed) is seen on the next miss.
    await put(join(s, '2026-12'), 'c', T('2026-12-02T00:00:00Z') )
    await settle(s, 5_000)
    expect(findSeen(s, `${T('2026-10-01T00:00:00Z')}-zz.json`, list)).toBeNull()
    expect(lists).toBe(2)
  })
})

describe('seen/ with month folders', () => {
  test('the helper: flat files are the oldest month, then month folders in order; month of a name; find by name', async () => {
    const s = seen('demo-bot')
    await put(s, 'a', T('2026-09-01T00:00:00Z'))
    await put(join(s, '2026-11'), 'b', T('2026-11-05T00:00:00Z'))
    await put(join(s, '2026-10'), 'c', T('2026-10-05T00:00:00Z'))
    await mkdir(join(s, 'not-a-month'), { recursive: true })
    expect(seenMonths(s)).toEqual(['2026-10', '2026-11'])
    expect(seenDirs(s)).toEqual([s, join(s, '2026-10'), join(s, '2026-11')])
    expect(seenFiles(s).map(f => f.name.split('-')[1])).toEqual(['a.json', 'c.json', 'b.json'])
    expect(seenMonthOf(`${T('2026-10-05T00:00:00Z')}-c.json`)).toBe('2026-10')
    expect(seenMonthOf('plain.json')).toBeNull()
    expect(findSeen(s, `${T('2026-10-05T00:00:00Z')}-c.json`)).toBe(join(s, '2026-10', `${T('2026-10-05T00:00:00Z')}-c.json`))
    expect(findSeen(s, `${T('2026-09-01T00:00:00Z')}-a.json`)).toBe(join(s, `${T('2026-09-01T00:00:00Z')}-a.json`))
    expect(findSeen(s, 'nope.json')).toBeNull()
    expect(seenMonths(join(home, 'nothing'))).toEqual([])
  })

  test('gatherMail reads month folders: same messages as the flat folder, newest N, window, de-dupe with inbox', async () => {
    const s = seen('demo-bot')
    const flat = seen('flat-bot')
    const epochs = [T('2026-08-01T00:00:00Z'), T('2026-10-03T00:00:00Z'), T('2026-10-20T00:00:00Z'), T('2026-11-02T00:00:00Z'), T('2026-12-01T00:00:00Z')]
    for (const [i, e] of epochs.entries()) {
      await put(i === 0 ? s : join(s, new Date(e).toISOString().slice(0, 7)), `m${i}`, e)
      await put(flat, `m${i}`, e)
    }
    await put(join(home, 'mail', 'demo-bot', 'inbox'), 'm4', epochs[4]!) // also pending: counts once, as processed
    const a = await gatherMail(home, { limit: 0 })
    expect(a.messages.filter(m => m.to === 'demo-bot').map(m => m.id).sort()).toEqual(['m0', 'm1', 'm2', 'm3', 'm4'])
    expect(a.messages.find(m => m.id === 'm4' && m.to === 'demo-bot')).toBeDefined()
    const states = a.messages.filter(m => m.id === 'm4').map(m => m.state)
    expect(states.length).toBeGreaterThan(0)
    const newest = await gatherMail(home, { limit: 3 })
    expect(newest.messages.length).toBe(3)
    const windowed = await gatherMail(home, { limit: 0, windowMs: Date.now() - T('2026-10-25T00:00:00Z') })
    expect(windowed.messages.every(m => ['m3', 'm4'].includes(m.id!))).toBe(true)
  })

  test('takenSince looks in month folders that changed, and not at older ones', async () => {
    const s = seen('demo-bot')
    const ctx = { botMailDir: join(home, 'mail'), botName: 'demo-bot' }
    await mkdir(s, { recursive: true })
    await put(join(s, '2026-10'), 'old', T('2026-10-05T00:00:00Z'))
    const oldTime = new Date('2026-10-06T00:00:00Z')
    await utimes(join(s, '2026-10', `${T('2026-10-05T00:00:00Z')}-old.json`), oldTime, oldTime)
    await utimes(join(s, '2026-10'), oldTime, oldTime)
    await utimes(s, oldTime, oldTime)
    expect(mailboxIn(join(ctx.botMailDir, ctx.botName)).takenSince(Date.parse('2026-11-01T00:00:00Z'))).toBe(false)
    // Taken now, but filed by the month in its name (October): the folder's mtime says it changed.
    await put(join(s, '2026-10'), 'late', T('2026-10-30T00:00:00Z'))
    expect(mailboxIn(join(ctx.botMailDir, ctx.botName)).takenSince(Date.parse('2026-11-01T00:00:00Z'))).toBe(true)
    // And a flat file (the oldest month) still counts.
    await rm(join(s, '2026-10'), { recursive: true })
    expect(mailboxIn(join(ctx.botMailDir, ctx.botName)).takenSince(0)).toBe(false)
    await put(s, 'flat', Date.now())
    expect(mailboxIn(join(ctx.botMailDir, ctx.botName)).takenSince(Date.now() - 60_000)).toBe(true)
  })
})
