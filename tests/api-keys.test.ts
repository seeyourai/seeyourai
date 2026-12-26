// The owner's API keys (src/api-keys): which one a job gets (ai-setup/account-choice.ts), the months and dates they run by, the two files
// (a damaged one means no key), money set aside so that two jobs cannot both have the last of an amount, and who may see or change them.
// Invented names and keys, temp homes, a clock set here, no API.

import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import type { RouteCtx } from '../src/access/index.ts'
import { apiKeyRoutes, createKeyDesk, type KeyComputer } from '../src/api-keys/index.ts'
import { DAY_MS, monthOf, pastDate, shareToday } from '../src/api-keys/month.ts'
import { type AccountStanding, chooseAccount, keyPassed, type KeyStanding } from '../src/ai-setup/account-choice.ts'
import { oldJobsKey } from '../src/workers/job-key.ts'

const at = (iso: string) => Date.parse(iso)
const T = at('2030-06-10T12:00:00Z')
const HOUR = 3600_000
const usage = (pct: number, resets = T + 3 * HOUR) => [{ group: '', window: '5-hour', windowLabel: '5-hour', pct, remainingPct: 100 - pct, resetsAt: new Date(resets).toISOString() }] as never
const free: AccountStanding = { id: 'first', name: 'main', on: true, signedIn: true, usage: usage(10), readAt: new Date(T).toISOString() }
const out: AccountStanding = { ...free, id: 'a-00000002', name: 'second', usage: usage(100) }
const key = (o: Partial<KeyStanding> = {}): KeyStanding => ({ id: 'k-00000001', name: 'one', on: true, amountUsd: 20, usedUsd: 0, renewsAt: at('2030-07-01T00:00:00Z'), ...o })
const pays = (list: AccountStanding[], keys: KeyStanding[], more: object = {}) => {
  const c = chooseAccount(list, { next: true, now: T, keys, ...more })
  return c.key?.name ?? (c.waits ? 'waits' : c.account?.name ?? 'nothing')
}

describe('which one pays: the one rule', () => {
  test('the accounts first, and the keys in their order when every account is out', () => {
    const two = [key(), key({ id: 'k-00000002', name: 'two' })]
    expect(pays([free], two)).toBe('main')
    expect(pays([out, free], two)).toBe('main')
    expect(pays([out], two)).toBe('one')
    expect(pays([out], [...two].reverse())).toBe('two')
    expect(pays([{ ...free, on: false }], two)).toBe('one')
    expect(pays([{ ...free, signedIn: false }], two)).toBe('one')
    // The accounts refused this very job, whatever is known of them.
    expect(pays([free], two, { held: { until: T + HOUR } })).toBe('one')
    // Without "Use the next one when one is out" the first account alone says when the keys begin.
    expect(chooseAccount([out, free], { next: false, now: T, keys: two }).key?.name).toBe('one')
    // Nobody asked for the keys: nothing of them in the answer.
    expect(chooseAccount([out], { next: true, now: T })).not.toHaveProperty('key')
    expect(chooseAccount([out], { next: true, now: T })).not.toHaveProperty('waits')
  })
  test('passed over: off, no amount, past its date, used up, refused for credit, a wrong key; the next one pays', () => {
    const good = key({ id: 'k-00000002', name: 'two' })
    const bad: [Partial<KeyStanding>, RegExp, boolean][] = [
      [{ on: false }, /switched off/, false], [{ amountUsd: 0 }, /no amount/, false], [{ ended: true }, /date is past/, false],
      [{ usedUsd: 20 }, /amount for this month is used/, true], [{ usedUsd: 25 }, /amount for this month is used/, true],
      [{ refused: 'credit' }, /credit is gone/, true], [{ refused: 'wrong' }, /wrong key/, false],
      [{ usedUsd: NaN }, /amount for this month/, true], [{ amountUsd: NaN }, /no amount/, false],
    ]
    for (const [o, why, comesBack] of bad) {
      expect([o, pays([out], [key(o), good])]).toEqual([o, 'two'])
      expect(keyPassed(key(o))!.why).toMatch(why)
      expect([o, keyPassed(key(o))!.until]).toEqual([o, comesBack ? key().renewsAt : null])
      expect([o, pays([out], [key({ ...o, ahead: true })])]).toEqual([o, 'waits'])
    }
    expect(pays([out], [key({ usedUsd: 19.99 })])).toBe('one')
  })
  test('"Use it up" goes before an account that has room, and only while its share of today lasts', () => {
    expect(pays([free], [key(), key({ id: 'k-00000002', name: 'two', ahead: true })])).toBe('two')
    expect(pays([free], [key({ ahead: true, usedUsd: 20 })])).toBe('main')
  })
  test('everything out: it waits, says why of each, and until the first that is back', () => {
    const c = chooseAccount([out], { next: true, now: T, keys: [key({ usedUsd: 20 }), key({ id: 'k-00000002', name: 'two', on: false })] })
    expect(c.waits!.why).toMatch(/every API key: one, its amount for this month is used; two, switched off/)
    expect(c.waits!.until).toBe(T + 3 * HOUR)
    expect(chooseAccount([], { next: true, now: T, keys: [key({ refused: 'credit' })] }).waits!.until).toBe(key().renewsAt)
    expect(chooseAccount([], { next: true, now: T, keys: [key({ on: false })] }).waits!.until).toBeNull()
  })
})

describe('months, dates and the share of a day (UTC)', () => {
  const span = (now: string, e?: { on: string; monthly?: true }) => { const m = monthOf(at(now), e); return [new Date(m.start).toISOString().slice(0, 10), new Date(m.end).toISOString().slice(0, 10)] }
  test('the month of the calendar, or from one repeating date to the next', () => {
    expect(span('2030-06-30T23:59:59Z')).toEqual(['2030-06-01', '2030-07-01'])
    expect(span('2030-07-01T00:00:00Z')).toEqual(['2030-07-01', '2030-08-01'])
    expect(span('2030-12-31T23:00:00Z')).toEqual(['2030-12-01', '2031-01-01'])
    const mid = { on: '2030-01-14', monthly: true } as const
    expect(span('2030-06-14T23:59:59Z', mid)).toEqual(['2030-05-15', '2030-06-15'])
    expect(span('2030-06-15T00:00:00Z', mid)).toEqual(['2030-06-15', '2030-07-15'])
    // The 31st in a month without one is its last day.
    const last = { on: '2030-01-31', monthly: true } as const
    expect(span('2030-02-28T12:00:00Z', last)).toEqual(['2030-02-01', '2030-03-01'])
    expect(span('2030-03-01T00:00:00Z', last)).toEqual(['2030-03-01', '2030-04-01'])
  })
  test('one date: all the days to it are one, also over the end of a month and of a year', () => {
    const e = { on: '2031-01-09' }
    expect(monthOf(at('2030-12-26T12:00:00Z'), e, '2030-12-26')).toEqual({ start: at('2030-12-26T00:00:00Z'), end: at('2031-01-10T00:00:00Z') })
    // December 26 to January 9: 15 days.
    expect(shareToday({ amountUsd: 150, usedBefore: 0, now: at('2030-12-26T12:00:00Z'), expires: e })).toBeCloseTo(10)
    expect(shareToday({ amountUsd: 150, usedBefore: 60, now: at('2031-01-01T12:00:00Z'), expires: e })).toBeCloseTo(10)
  })
  test('one date: good to the end of that day; one that repeats is never past', () => {
    expect(pastDate(at('2030-06-10T23:59:59Z'), { on: '2030-06-10' })).toBe(false)
    expect(pastDate(at('2030-06-11T00:00:00Z'), { on: '2030-06-10' })).toBe(true)
    expect(pastDate(at('2035-01-01T00:00:00Z'), { on: '2030-06-10', monthly: true })).toBe(false)
    expect(pastDate(T)).toBe(false)
  })
  test('what is left is spread evenly over the days left, today counted; an earlier date ends the days', () => {
    // June 10 to June 30: 21 days.
    expect(shareToday({ amountUsd: 42, usedBefore: 0, now: T })).toBeCloseTo(2)
    expect(shareToday({ amountUsd: 42, usedBefore: 21, now: T })).toBeCloseTo(1)
    expect(shareToday({ amountUsd: 42, usedBefore: 50, now: T })).toBe(0)
    expect(shareToday({ amountUsd: 42, usedBefore: 0, now: at('2030-06-30T23:00:00Z') })).toBeCloseTo(42)
    expect(shareToday({ amountUsd: 42, usedBefore: 0, now: T, expires: { on: '2030-06-11' } })).toBeCloseTo(21)
  })
})

// ---------------------------------------------------------------- the desk

const HERE: KeyComputer = { id: 'this-computer', name: 'this-computer', here: true }
const LINUX: KeyComputer = { id: 'hash-linux', name: 'demo-linux' }
const MAC: KeyComputer = { id: 'hash-mac', name: 'demo-mac' }
const ALL = [HERE, LINUX, MAC]
const secret = (n: number) => `sk-ant-fake-example-key-${String(n).padStart(4, '0')}`

async function desk(now = T) {
  const home = await mkdtemp(join(tmpdir(), 'syai-keys-'))
  const clock = { t: now }
  const d = createKeyDesk({ home, now: () => clock.t })
  let n = 0
  const add = async (o: object = {}) => {
    n++
    await d.change({ do: 'add', name: `key ${n}`, key: secret(n), amountUsd: 20, computers: ALL.map(c => c.name), ...o } as never, ALL)
    return (await d.view(ALL)).keys.at(-1)!
  }
  const take = (id: string, run: string, o: object = {}) => d.take(id, { computer: LINUX.id, by: 'owner', run, usd: 5, ...o })
  const used = async (id: string) => (await d.view(ALL)).keys.find(k => k.id === id)!.usedUsd
  const files = { list: join(home, 'job-credentials', 'api-keys.json'), use: join(home, 'job-credentials', 'api-key-use.json') }
  return { home, clock, d, add, take, used, files, offered: (computer = LINUX.id, by: 'owner' | 'agents' = 'owner') => d.offered(computer, by) }
}

describe('the list', () => {
  test('add, change, order, remove; the key itself is in no answer, its last 4 characters are; private files', async () => {
    const r = await desk()
    const a = await r.add({ name: 'Console team', workspaceId: 'wrkspc_example1', expires: { on: '2030-06-30', monthly: true } })
    const b = await r.add({ useUp: true, computers: ['demo-mac'] })
    expect(a).toMatchObject({ name: 'Console team', last4: '0001', workspaceId: 'wrkspc_example1', expires: { on: '2030-06-30', monthly: true }, useUp: false, usedUsd: 0, computers: ['this-computer', 'demo-linux', 'demo-mac'] })
    expect(b).toMatchObject({ useUp: true, computers: ['demo-mac'] })
    await r.d.change({ do: 'order', ids: [b.id, a.id] }, ALL)
    await r.d.change({ do: 'change', id: a.id, name: 'renamed', amountUsd: 7, on: false, workspaceId: '', expires: null, useUp: true, computers: [] }, ALL)
    const v = await r.d.view(ALL)
    expect(v.keys.map(k => k.name)).toEqual(['key 2', 'renamed'])
    expect(v.keys[1]).toMatchObject({ amountUsd: 7, on: false, useUp: true, computers: [] })
    expect(v.keys[1]).not.toHaveProperty('workspaceId')
    expect(v.keys[1]).not.toHaveProperty('expires')
    expect(JSON.stringify(v)).not.toContain('sk-ant')
    for (const f of Object.values(r.files)) expect((await stat(f)).mode & 0o777).toBe(0o600)
    expect((await stat(join(r.home, 'job-credentials'))).mode & 0o777).toBe(0o700)
    await r.d.change({ do: 'remove', id: b.id }, ALL)
    expect((await r.d.view(ALL)).keys.map(k => k.name)).toEqual(['renamed'])
    expect(await readFile(r.files.list, 'utf8')).not.toContain(secret(2))
  })
  test('refused, with nothing changed and no key in the words', async () => {
    const r = await desk()
    const a = await r.add()
    const before = await readFile(r.files.list, 'utf8')
    const x = { do: 'add', name: 'x', key: secret(9), amountUsd: 1, computers: [] as string[] }
    const bad: object[] = [
      { ...x, key: 'short' }, { ...x, key: 'sk-ant-oat01-fake-sign-in-token-0001' }, { ...x, name: 'KEY 1' }, { ...x, key: secret(1) }, { ...x, name: secret(9) },
      { ...x, amountUsd: -1 }, { ...x, amountUsd: NaN }, { ...x, computers: ['demo-other'] }, { ...x, expires: { on: '2030-02-31' } }, { ...x, workspaceId: 'no good' },
      { do: 'change', id: 'k-ffffffff', on: false }, { do: 'order', ids: [] }, { do: 'order', ids: [a.id, a.id] }, { do: 'agents', computer: 'demo-other', on: true },
    ]
    for (const c of bad) {
      const e = await r.d.change(c as never, ALL).then(() => null, (err: Error) => err)
      expect([c, e?.constructor.name]).toEqual([c, 'KeyChangeError'])
      expect(e!.message).not.toContain('sk-ant-fake')
    }
    expect(await readFile(r.files.list, 'utf8')).toBe(before)
  })
  test('only a computer the owner chose; for agents only where the owner switched it on; a computer enrolled again is another one', async () => {
    const r = await desk()
    const k = await r.add({ computers: ['demo-linux'] })
    expect(await r.offered()).toHaveLength(1)
    expect(await r.offered(MAC.id)).toEqual([])
    expect(await r.offered('hash-linux-again')).toEqual([])
    // Off by default, on every computer.
    expect((await r.d.view(ALL)).computers.map(c => c.agents)).toEqual([false, false, false])
    expect(await r.offered(LINUX.id, 'agents')).toEqual([])
    expect(await r.take(k.id, 'r1', { by: 'agents' })).toBeNull()
    await r.d.change({ do: 'agents', computer: 'demo-mac', on: true }, ALL)
    expect(await r.offered(LINUX.id, 'agents')).toEqual([])
    expect(await r.offered(MAC.id, 'agents')).toEqual([]) // switched on there, but no key is for it
    expect(await r.take(k.id, 'r1', { computer: MAC.id })).toBeNull()
    await r.d.change({ do: 'agents', computer: 'demo-linux', on: true }, ALL)
    expect(await r.offered(LINUX.id, 'agents')).toHaveLength(1)
    expect(await r.take(k.id, 'r1', { by: 'agents' })).toMatchObject({ key: secret(1) })
    await r.d.change({ do: 'agents', computer: 'demo-linux', on: false }, ALL)
    expect(await r.offered(LINUX.id, 'agents')).toEqual([])
    expect(await r.take(k.id, 'r2', { by: 'agents' })).toBeNull()
  })
})

describe('what is used', () => {
  test('two jobs at once near the amount: the second gets nothing; the cost replaces what was set aside', async () => {
    const r = await desk()
    const k = await r.add({ amountUsd: 5 })
    const got = await Promise.all([r.take(k.id, 'r1'), r.take(k.id, 'r2')])
    expect(got.map(g => g?.usd)).toEqual([5, undefined])
    expect((await r.offered())[0]).toMatchObject({ usedUsd: 5 })
    await r.d.settle('r1', 1.25)
    expect(await r.used(k.id)).toBe(1.25)
    expect(await r.take(k.id, 'r3')).toMatchObject({ usd: 5 })
  })
  test('never more set aside for a run than the amount; the same run is not taken twice; no amount, no key', async () => {
    const r = await desk()
    const k = await r.add({ amountUsd: 2 })
    expect(await r.take(k.id, 'r1', { usd: 50 })).toMatchObject({ usd: 2 })
    const more = await r.add()
    await r.take(more.id, 'r2')
    expect(await r.take(more.id, 'r2')).toBeNull()
    for (const usd of [0, -1, NaN]) expect(await r.take(more.id, 'r3', { usd })).toBeNull()
    const none = await r.add({ amountUsd: 0 })
    expect(await r.take(none.id, 'r4')).toBeNull()
  })
  test('a cost nobody reported counts as all of it, is put right when it comes late, and is counted once', async () => {
    const r = await desk()
    const k = await r.add()
    for (const cost of [undefined, NaN, -3]) {
      await r.take(k.id, 'r1')
      await r.d.settle('r1', cost)
      expect([cost, await r.used(k.id)]).toEqual([cost, 5])
      await r.d.settle('r1', 0)
      expect(await r.used(k.id)).toBe(0)
    }
    await r.take(k.id, 'r2')
    await r.d.settle('r2')
    await r.d.settle('r2', 0.5)
    await r.d.settle('r2', 3)
    await r.d.settle('r2')
    await r.d.settle('unknown', 9)
    expect(await r.used(k.id)).toBe(0.5)
    // This computer stopped in between: a run no job has any more.
    await r.take(k.id, 'r3')
    await r.take(k.id, 'r4')
    await r.d.settleStrays(new Set(['r4']))
    expect((await r.d.view(ALL)).keys[0]).toMatchObject({ usedUsd: 10.5, runningUsd: 5, running: 1 })
  })
  test('the month turns: the amount and the credit are there again, and a run that goes on over it is kept', async () => {
    const r = await desk(at('2030-06-30T23:59:00Z'))
    const k = await r.add({ amountUsd: 5 })
    await r.take(k.id, 'r1')
    await r.d.ended('r1', { error: 'credit', answered: false })
    await r.d.settle('r1', 5)
    expect(keyPassed((await r.offered())[0]!)?.why).toMatch(/credit is gone/)
    r.clock.t = at('2030-07-01T00:00:00Z')
    expect((await r.offered())[0]).toMatchObject({ usedUsd: 0 })
    expect(keyPassed((await r.offered())[0]!)).toBeNull()
    expect(await r.take(k.id, 'r2')).not.toBeNull()
    r.clock.t = at('2030-08-01T00:00:00Z')
    expect(await r.used(k.id)).toBe(5)
  })
  test('the date turns: the key is out from the next day on', async () => {
    const r = await desk(at('2030-08-01T23:59:00Z'))
    const k = await r.add({ expires: { on: '2030-08-01' } })
    expect(await r.take(k.id, 'r1')).not.toBeNull()
    r.clock.t = at('2030-08-02T00:00:00Z')
    expect(await r.take(k.id, 'r2')).toBeNull()
    expect((await r.offered())[0]).toMatchObject({ ended: true })
  })
  test('two keys to be used up by two dates, over the new year: the earlier one first, never more than each amount in all', async () => {
    const r = await desk(at('2030-12-26T12:00:00Z'))
    const a = await r.add({ amountUsd: 60, useUp: true, expires: { on: '2031-01-04' } })
    const b = await r.add({ amountUsd: 200, useUp: true, expires: { on: '2031-01-09' } })
    const spent: Record<string, number> = { [a.id]: 0, [b.id]: 0 }
    const days: string[][] = []
    for (let day = 0; day < 17; day++) {
      r.clock.t = at('2030-12-26T12:00:00Z') + day * 24 * HOUR
      const paid: string[] = []
      for (let job = 0; job < 40; job++) {
        const c = chooseAccount([free], { next: true, now: r.clock.t, keys: await r.offered() })
        if (!c.key) { paid.push('plan'); continue }
        const run = `${day}-${job}`
        expect(await r.take(c.key.id, run)).not.toBeNull()
        await r.d.settle(run, 1.5)
        spent[c.key.id]! += 1.5
        paid.push(c.key.id)
      }
      days.push(paid)
    }
    expect(days[0]![0]).toBe(a.id)
    for (const d of days.slice(0, 10)) expect(new Set(d)).toEqual(new Set([a.id, b.id, 'plan']))
    // January 5 to 9: only the second one. From January 10 on: the plan alone.
    for (const d of days.slice(10, 15)) expect(new Set(d)).toEqual(new Set([b.id, 'plan']))
    for (const d of days.slice(15)) expect(new Set(d)).toEqual(new Set(['plan']))
    expect(spent[a.id]).toBeGreaterThanOrEqual(60); expect(spent[a.id]).toBeLessThan(61.5)
    expect(spent[b.id]).toBeGreaterThanOrEqual(200); expect(spent[b.id]).toBeLessThan(201.5)
  }, 60_000)
  test('one date: a date put right keeps the count; a new one after it was past begins it again; used up says no day', async () => {
    const r = await desk(at('2030-12-30T12:00:00Z'))
    const k = await r.add({ expires: { on: '2031-01-04' } })
    await r.take(k.id, 'r1'); await r.d.settle('r1', 20)
    r.clock.t = at('2031-01-02T12:00:00Z')
    expect(await r.used(k.id)).toBe(20)
    expect(keyPassed((await r.offered())[0]!)).toEqual({ why: 'its amount is used', until: null })
    await r.d.change({ do: 'change', id: k.id, expires: { on: '2031-01-09' } }, ALL)
    expect(await r.used(k.id)).toBe(20)
    r.clock.t = at('2031-01-12T12:00:00Z')
    await r.d.change({ do: 'change', id: k.id, expires: { on: '2031-02-09' } }, ALL)
    expect(await r.used(k.id)).toBe(0)
    expect(keyPassed((await r.offered())[0]!)).toBeNull()
  })
  test('"Use it up": before the accounts until its share of today is used, and again tomorrow', async () => {
    const r = await desk()
    const k = await r.add({ amountUsd: 42, useUp: true }) // 21 days left: $2 a day
    const ahead = async () => (await r.offered())[0]!.ahead === true
    expect(await ahead()).toBe(true)
    await r.take(k.id, 'r1', { usd: 1 })
    expect(await ahead()).toBe(true)
    await r.take(k.id, 'r2', { usd: 1 })
    expect(await ahead()).toBe(false)
    expect(keyPassed((await r.offered())[0]!)).toBeNull() // still there after the accounts
    await r.d.settle('r1', 1)
    await r.d.settle('r2', 1)
    expect(await ahead()).toBe(false)
    r.clock.t += DAY_MS
    expect(await ahead()).toBe(true)
    await r.d.change({ do: 'change', id: k.id, useUp: false }, ALL)
    expect(await ahead()).toBe(false)
  })
  test('an error of the API: out at the third in a row, whatever the month; a real answer, the owner’s word or another key begins the count again', async () => {
    const r = await desk(at('2030-06-10T12:00:00Z'))
    const k = await r.add({ amountUsd: 200 })
    let n = 0
    const run = async (error: 'error' | 'busy' | 'job' | null, answered = false) => { const id = `r${n++}`; await r.take(k.id, id); const said = await r.d.ended(id, { error, answered }); await r.d.settle(id, 0); return said }
    const out = async () => (await r.offered())[0]!.refused
    for (const again of [() => run(null, true), () => run('error', true), () => r.d.change({ do: 'good', id: k.id }, ALL), () => r.d.change({ do: 'change', id: k.id, key: secret(900) }, ALL)]) {
      expect([await run('error'), await run('error')]).toEqual([null, null])
      await again()
    }
    expect([await run('error'), await run('job'), await run('busy'), await run(null)]).toEqual([null, null, null, null])
    r.clock.t += 16 * 60_000
    expect([await run('error'), await out()]).toEqual([null, undefined])
    // Taken before it is out, ended after: no more news.
    await r.take(k.id, 'late')
    expect(await run('error')).toEqual({ name: 'key 1', is: 'failing' })
    expect(await r.d.ended('late', { error: 'error', answered: false })).toBeNull()
    r.clock.t = at('2031-02-01T00:00:00Z')
    expect(await out()).toBe('failing')
    expect(await r.take(k.id, 'no')).toBeNull()
    await r.d.change({ do: 'good', id: k.id }, ALL)
    expect([await out(), await run('error'), await run('error'), await out()]).toEqual([undefined, null, null, undefined])
  })
  test('a busy API: the key rests a quarter of an hour, is taken by nobody meanwhile, and is never out for it', async () => {
    const r = await desk()
    const k = await r.add({ amountUsd: 200 })
    for (let i = 0; i < 6; i++) {
      await r.take(k.id, `b${i}`)
      expect(await r.d.ended(`b${i}`, { error: 'busy', answered: false })).toBeNull()
      const [s] = await r.offered()
      expect(keyPassed(s!)).toMatchObject({ until: r.clock.t + 15 * 60_000 })
      expect(await r.take(k.id, `c${i}`)).toBeNull()
      r.clock.t += 15 * 60_000
      expect(keyPassed((await r.offered())[0]!)).toBeNull()
    }
    // The clock was set back a year: it does not rest until then.
    await r.take(k.id, 'x'); await r.d.ended('x', { error: 'busy', answered: false })
    r.clock.t -= 365 * DAY_MS
    expect((await r.offered())[0]).not.toHaveProperty('restsUntil')
  })
  test('refused: told once; good again, or another key pasted, puts it back, and an older run then says nothing of it', async () => {
    const r = await desk()
    const k = await r.add({ amountUsd: 200 })
    for (const run of ['r1', 'r2', 'r3', 'r4']) await r.take(k.id, run)
    expect(await r.d.ended('r1', { error: 'wrong', answered: false })).toEqual({ name: 'key 1', is: 'wrong' })
    expect(await r.d.ended('r2', { error: 'wrong', answered: false })).toBeNull()
    expect(await r.d.ended('r2', { error: 'credit', answered: false })).toBeNull()
    r.clock.t = at('2031-01-01T00:00:00Z')
    expect(keyPassed((await r.offered())[0]!)).toMatchObject({ until: null }) // a new month does not mend a wrong key
    await r.d.change({ do: 'good', id: k.id }, ALL)
    expect((await r.offered())[0]).not.toHaveProperty('refused')
    expect(await r.d.ended('r3', { error: 'wrong', answered: false })).toBeNull()
    expect((await r.offered())[0]).not.toHaveProperty('refused')
    await r.take(k.id, 'r5')
    await r.d.ended('r5', { error: 'wrong', answered: false })
    expect((await r.offered())[0]).toMatchObject({ refused: 'wrong' })
    await r.d.change({ do: 'change', id: k.id, key: secret(77) }, ALL)
    expect((await r.offered())[0]).not.toHaveProperty('refused')
  })
})

describe('a file that is not whole means no key', () => {
  test('the list', async () => {
    const r = await desk()
    const k = await r.add()
    const good = JSON.parse(await readFile(r.files.list, 'utf8'))
    const but = (o: object) => JSON.stringify({ ...good, keys: [{ ...good.keys[0], ...o }] })
    const bad = ['', '{', 'null', '[]', '{}', JSON.stringify({ keys: good.keys }), JSON.stringify({ ...good, keys: [good.keys[0], good.keys[0]] }), JSON.stringify({ ...good, agents: 'all' }),
      but({ amountUsd: '20' }), but({ amountUsd: -1 }), but({ amountUsd: null }), but({ on: 'yes' }), but({ key: '' }), but({ computers: '*' }), but({ expires: { on: 'soon' } }), but({ refused: { is: 'maybe', at: 1 } }), but({ rev: 'x' })]
    for (const text of bad) {
      await writeFile(r.files.list, text)
      expect([text, await r.offered(), await r.take(k.id, 'r1')]).toEqual([text, [], null])
      const v = await r.d.view(ALL)
      expect([text, v.problem?.what, v.keys]).toEqual([text, 'list', []])
      await expect(r.d.change({ do: 'good', id: k.id }, ALL)).rejects.toThrow(/cannot be read/)
      expect(await readFile(r.files.list, 'utf8')).toBe(text) // never written over
    }
    await rm(r.files.list)
    await mkdir(r.files.list)
    expect(await r.offered()).toEqual([])
  })
  test('the count: damaged or gone, until the owner begins it again', async () => {
    const r = await desk()
    const k = await r.add()
    await r.take(k.id, 'r1')
    const good = JSON.parse(await readFile(r.files.use, 'utf8'))
    const days = (d: object) => JSON.stringify({ ...good, days: { [k.id]: d } })
    for (const text of [null, '', 'null', '{}', '{"days":{}}', days({ '2030-06-10': '3' }), days({ today: 3 }), days({ '2030-06-10': -30 }), JSON.stringify({ ...good, open: { r1: { key: k.id } } })]) {
      if (text === null) await rm(r.files.use)
      else await writeFile(r.files.use, text)
      expect([text, await r.offered(), await r.take(k.id, 'r2')]).toEqual([text, [], null])
      await expect(r.d.settle('r1', 1)).rejects.toThrow()
      expect((await r.d.view(ALL)).problem?.what).toBe('count')
    }
    // Another key added does not begin the count again by itself.
    await r.add()
    expect(await r.offered()).toEqual([])
    await r.d.change({ do: 'recount' }, ALL)
    expect(await r.offered()).toHaveLength(2)
  })
  test('a list others can read is made private before it is used', async () => {
    const r = await desk()
    await r.add()
    await chmod(r.files.list, 0o644)
    expect(await r.offered()).toHaveLength(1)
    expect((await stat(r.files.list)).mode & 0o777).toBe(0o600)
  })
})

// ---------------------------------------------------------------- the route

const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
const NOT_OWNER: [string, object][] = [
  ['an agent or program on this computer', { access: 'full', via: 'loopback' }], ['nothing known', {}],
  ['a full session that is not Owner', { access: 'full', via: 'session', signIn: true, scope: 'full' }], ['a No Terminal session', { access: 'no-terminal', via: 'session', signIn: true, scope: 'no-terminal' }],
  ['a person', { access: 'full', via: 'session', signIn: true, scope: 'member', person: { id: 'p1' } }], ['a worker', { access: 'worker', via: 'worker', worker: { name: 'demo-linux', tokenHash: 'h' } }],
  ['another computer', { access: 'full', via: 'host', host: { name: 'demo-mac' }, signIn: true }], ['the owner where no sign-in is required', { access: 'full', via: 'session', signIn: false, scope: 'owner' }],
]

async function page() {
  const r = await desk()
  const logs: string[] = []
  const route = apiKeyRoutes({ desk: r.d, computers: async () => ALL, oldKey: oldJobsKey(r.home), log: l => logs.push(l) })
  const call = async (method: string, body?: unknown, ctx: object = OWNER) => {
    const req = new Request('http://127.0.0.1:4300/api/api-keys', { method, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
    const res = (await route(req, new URL(req.url), ctx as RouteCtx, {}))!
    const text = await res.text()
    return { status: res.status, text, body: JSON.parse(text) as Record<string, any> }
  }
  return { ...r, call, logs }
}

describe('the route', () => {
  test('nobody but the signed-in owner reads or changes anything', async () => {
    const r = await page()
    const one = { do: 'add', name: 'one', key: secret(1), amountUsd: 5, computers: ['demo-linux'] }
    expect((await r.call('POST', one)).status).toBe(200)
    const before = await readFile(r.files.list, 'utf8')
    for (const [who, ctx] of NOT_OWNER) {
      for (const [method, body] of [['GET', undefined], ['POST', { ...one, name: 'two', key: secret(2) }], ['POST', { do: 'agents', computer: 'demo-linux', on: true }], ['POST', { do: 'recount' }]] as const) {
        const a = await r.call(method, body, ctx)
        expect([who, method, a.status]).toEqual([who, method, 403])
        expect(a.text).not.toMatch(/0001|demo-linux/)
      }
    }
    expect(await readFile(r.files.list, 'utf8')).toBe(before)
  })
  test('no answer, refusal or log line has the key', async () => {
    const r = await page()
    const said: string[] = []
    const post = async (b: unknown) => { const a = await r.call('POST', b); said.push(a.text); return a.status }
    const one = { do: 'add', name: 'one', key: secret(1), amountUsd: 5, computers: ['demo-linux'] }
    expect(await post(one)).toBe(200)
    const id = (await r.call('GET')).body.keys[0].id
    expect(await post({ ...one, name: 'two' })).toBe(409)
    expect(await post({ ...one, name: secret(3), key: secret(3) })).toBe(409)
    expect(await post({ do: 'change', id, key: secret(4) })).toBe(200)
    expect(await post({ do: 'add', key: secret(5) })).toBe(400)
    expect(await post(`{"do":"add","key":"${secret(6)}`)).toBe(400)
    expect(await post({ do: 'nothing', key: secret(6) })).toBe(400)
    expect(await post({ ...one, name: 'x'.repeat(20_000) })).toBe(413)
    said.push((await r.call('GET')).text)
    expect([...said, ...r.logs].join('\n')).not.toContain('sk-ant-fake')
    expect(JSON.parse(said.at(-1)!).keys[0].last4).toBe('0004')
  })
  test('the old jobs key file is moved into the list, with its workspace, and only then taken away', async () => {
    const r = await page()
    expect((await r.call('POST', { do: 'move-old', name: 'old', amountUsd: 5 })).status).toBe(404)
    const dir = join(r.home, 'job-credentials')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'anthropic-api-key'), `${secret(8)}\n`, { mode: 0o600 })
    await writeFile(join(dir, 'anthropic-workspace-id'), 'wrkspc_example8\n', { mode: 0o600 })
    expect((await r.call('POST', { do: 'move-old', name: '???', amountUsd: 5 })).status).toBe(409)
    expect(await readdir(dir)).toContain('anthropic-api-key')
    const a = await r.call('POST', { do: 'move-old', name: 'old', amountUsd: 5 })
    expect(a.body.keys).toEqual([expect.objectContaining({ name: 'old', last4: '0008', workspaceId: 'wrkspc_example8', amountUsd: 5, computers: ['this-computer'] })])
    expect(a.text).not.toContain('sk-ant')
    expect((await readdir(dir)).sort()).toEqual(['api-key-use.json', 'api-keys.json'])
  })
})

describe('no order of changes gives a key fresh money before its date was past', () => {
  // Everything a change to the date, its kind or the amount can be: from none, one day, and that day of every month; near, far, today and past.
  const DATES = [null, { on: '2030-06-12' }, { on: '2030-07-20' }, { on: '2030-12-31' }, { on: '2030-06-10' }, { on: '2030-06-05' }, { on: '2030-01-11', monthly: true }, { on: '2030-01-28', monthly: true }] as const
  type Change = { expires: (typeof DATES)[number] } | { amountUsd: number }
  const CHANGES: Change[] = [...DATES.map(expires => ({ expires })), { amountUsd: 50 }, { amountUsd: 0 }]
  const NOW = at('2030-06-10T12:00:00Z')
  const endOf = (day: string) => at(`${day}T00:00:00Z`) + DAY_MS
  /** The first moment the count may be lower than it was, by the owner's words alone: the end of the period, or of the last single date still to come that they gave. */
  const until = (start: (typeof DATES)[number], changes: readonly Change[], times: readonly number[]): number => {
    const period = (d: (typeof DATES)[number], t: number) => monthOf(t, d ?? undefined).end
    let end = period(start, NOW), d = start, over = false
    changes.forEach((c, i) => {
      if (times[i]! >= end) over = true
      // The same date sent again is no change.
      if (!('expires' in c) || c.expires === d) return
      const single = (x: typeof d) => !!x && !('monthly' in x)
      if (single(c.expires) && endOf(c.expires!.on) > times[i]!) end = endOf(c.expires!.on)
      else if (!single(d)) end = Math.max(end, period(d, times[i]!))
      d = c.expires
    })
    // It was past before the last change: what counts since is another test's.
    return over ? 0 : end
  }
  const run = async (start: (typeof DATES)[number], changes: readonly Change[], step = 0) => {
    const r = await desk(NOW - 30 * DAY_MS)
    const k = await r.add({ amountUsd: 20, ...(start ? { expires: start } : {}) })
    const use = async (id: string, usd: number) => { expect(await r.take(k.id, id, { usd })).not.toBeNull(); await r.d.settle(id, usd) }
    r.clock.t = NOW - 5 * DAY_MS
    await use('r1', 7)
    r.clock.t = NOW - 60_000
    await use('r2', 12)
    r.clock.t = NOW
    const had = await r.used(k.id)
    const times: number[] = []
    for (const c of changes) {
      times.push(r.clock.t)
      await r.d.change({ do: 'change', id: k.id, ...c } as never, ALL)
      r.clock.t += step
    }
    const free = until(start, changes, times)
    const what = JSON.stringify([start, changes, step])
    // The same moment, each day until it may, and the last moment before.
    for (const t of [r.clock.t, r.clock.t + DAY_MS, r.clock.t + 2 * DAY_MS, r.clock.t + 20 * DAY_MS, free - 1]) {
      if (t < r.clock.t || t >= free) continue
      const was = r.clock.t
      r.clock.t = t
      expect([what, new Date(t).toISOString(), await r.used(k.id)]).toEqual([what, new Date(t).toISOString(), had])
      r.clock.t = was
    }
    return { r, k, free }
  }
  const STARTS = [null, { on: '2030-06-30' }, { on: '2030-01-28', monthly: true as const }] as unknown as typeof DATES[number][]
  test('two changes, all at once and with days between', async () => {
    for (const s of STARTS) for (const a of CHANGES) await Promise.all(CHANGES.flatMap(b => [0, DAY_MS, 4 * DAY_MS].map(step => run(s, [a, b], step))))
  }, 240_000)
  for (const s of STARTS) test(`three changes, from ${JSON.stringify(s)}`, async () => {
    for (const a of CHANGES) for (const b of CHANGES) await Promise.all(CHANGES.flatMap(c => [0, 4 * DAY_MS].map(step => run(s, [a, b, c], step))))
  }, 240_000)
  test('the date taken off and put on again in a new month: what was used last month still counts', async () => {
    const r = await desk(at('2030-06-20T12:00:00Z'))
    const k = await r.add({ amountUsd: 20, expires: { on: '2030-08-15' } })
    await r.take(k.id, 'r1'); await r.d.settle('r1', 5)
    r.clock.t = at('2030-07-02T12:00:00Z')
    const set = (expires: object | null) => r.d.change({ do: 'change', id: k.id, expires } as never, ALL)
    await set(null)
    expect(await r.used(k.id)).toBe(5)
    await set({ on: '2030-08-15' })
    expect(await r.used(k.id)).toBe(5)
    // Its date is past, and the owner gives it another: that is new money.
    r.clock.t = at('2030-08-16T00:00:00Z')
    await set({ on: '2030-10-01' })
    expect(await r.used(k.id)).toBe(0)
  })
  test('and it does come: from the first moment it may, the count of a repeating key begins again, and the page says when', async () => {
    for (const change of [null, { on: '2030-01-11', monthly: true }]) {
      const { r, k, free } = await run({ on: '2030-07-20' } as never, [{ expires: change } as never])
      expect((await r.offered())[0]!.renewsAt).toBe(free)
      r.clock.t = free
      expect(await r.used(k.id)).toBe(0)
      expect((await r.offered())[0]!.renewsAt).toBeGreaterThan(free)
    }
  })
  test('credit that was gone is not there again for a change of the date', async () => {
    const r = await desk(at('2030-06-29T12:00:00Z'))
    const k = await r.add({ expires: { on: '2030-08-15' } })
    await r.take(k.id, 'r1'); await r.d.ended('r1', { error: 'credit', answered: false }); await r.d.settle('r1', 0)
    r.clock.t = at('2030-07-02T12:00:00Z')
    for (const expires of [null, { on: '2030-01-01', monthly: true }, { on: '2030-08-15' }]) {
      await r.d.change({ do: 'change', id: k.id, expires } as never, ALL)
      expect((await r.offered())[0]).toMatchObject({ refused: 'credit' })
    }
  })
})
