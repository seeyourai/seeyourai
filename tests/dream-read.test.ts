// Reading the day, counting only: each source forwards from a cursor, gaps, same-millisecond ties, the
// chunk and day caps, and the dry run. Temp homes and invented agents.

import { mailboxIn } from '../src/mail/mailbox.ts'
import { describe, expect, test } from 'bun:test'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatDreamPlan, gatherDreamPlan, soloOwnerOf } from '../src/brain-care/dream-plan.ts'
import { authDir, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { nextDreamState } from '../src/brain/dream-log.ts'
import { writeDreamState } from '../src/brain/dream-log-file.ts'
import { boardOf } from '../src/board/index.ts'
import { cutChunks, dreamCaps, gapOf, isAfter, planDreamRead, readBoardSince, readJobsSince, readMailSince, readTelegramSince, readWebThreads } from '../src/brain-care/dream-read.ts'
import { type DreamItem } from '../src/brain/dream-items.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.parse('2026-12-15T03:17:00Z')
const iso = (h: number) => new Date(NOW - h * 3600_000).toISOString()
const jl = (rows: unknown[]) => rows.map(r => JSON.stringify(r)).join('\n') + '\n'
const msg = (id: string, ts: string, direction: 'in' | 'out' = 'in') => ({ kind: 'message', id, ts, direction, text: `text ${id}` })

describe('the cursor', () => {
  test('after means later in time, or the same millisecond with a later id; never the same item twice', () => {
    const c = { ts: '2026-12-15T01:00:00.000Z', id: 'm-2' }
    expect(isAfter({ ts: c.ts, id: 'm-2' }, c)).toBe(false)
    expect(isAfter({ ts: c.ts, id: 'm-1' }, c)).toBe(false)
    expect(isAfter({ ts: c.ts, id: 'm-3' }, c)).toBe(true)
    expect(isAfter({ ts: '2026-12-15T01:00:00.001Z', id: 'a' }, c)).toBe(true)
    expect(isAfter({ ts: '2026-12-15T00:59:59.999Z', id: 'z' }, c)).toBe(false)
    expect(isAfter({ ts: '2020-01-01T00:00:00.000Z', id: '' }, undefined)).toBe(true)
  })
})

describe('web threads', () => {
  test('a thread that rolled is read across its archive and live file, forwards from the cursor', () => {
    const dir = mkdtempSync('dream-read-')
    mkdirSync(join(dir, 'main.archive'), { recursive: true })
    writeFileSync(join(dir, 'main.archive', '2026-11.jsonl'), jl([msg('m-1', '2026-11-20T10:00:00.000Z'), msg('m-2', '2026-11-21T10:00:00.000Z')]))
    writeFileSync(join(dir, 'main.jsonl'), jl([msg('m-3', '2026-12-14T10:00:00.000Z'), msg('m-4', '2026-12-14T10:00:00.000Z', 'out'), { kind: 'reaction', id: 'x', ts: '2026-12-14T11:00:00.000Z' }]))
    const all = readWebThreads(dir, {}).out.get('web:main')!
    expect(all.items.map(i => i.id)).toEqual(['m-1', 'm-2', 'm-3', 'm-4'])
    const from = readWebThreads(dir, { 'web:main': { ts: '2026-11-21T10:00:00.000Z', id: 'm-2' } }).out.get('web:main')!
    expect(from.items.map(i => i.id)).toEqual(['m-3', 'm-4'])
    expect(from.holdsCursor).toBe(true)
  })

  test('same-millisecond ties: the cursor on the first one leaves the second', () => {
    const dir = mkdtempSync('dream-read-')
    writeFileSync(join(dir, 'main.jsonl'), jl([msg('a', '2026-12-14T10:00:00.000Z'), msg('b', '2026-12-14T10:00:00.000Z')]))
    const r = readWebThreads(dir, { 'web:main': { ts: '2026-12-14T10:00:00.000Z', id: 'a' } }).out.get('web:main')!
    expect(r.items.map(i => i.id)).toEqual(['b'])
  })

  test('each thread has its own cursor', () => {
    const dir = mkdtempSync('dream-read-')
    writeFileSync(join(dir, 'main.jsonl'), jl([msg('m-1', '2026-12-14T10:00:00.000Z')]))
    writeFileSync(join(dir, 'side.jsonl'), jl([msg('s-1', '2026-12-14T10:00:00.000Z')]))
    const out = readWebThreads(dir, { 'web:main': { ts: '2026-12-14T10:00:00.000Z', id: 'm-1' } }).out
    expect(out.get('web:main')!.items).toEqual([])
    expect(out.get('web:side')!.items.length).toBe(1)
  })
})

describe('mail', () => {
  test('inbox, seen/ and seen/YYYY-MM/ are one stream, ordered by the epoch in the name', () => {
    const box = mkdtempSync('dream-read-')
    const put = (dir: string, epoch: number, id: string, body: string) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `${epoch}-${id}.json`), JSON.stringify({ from: 'peer@example.com', subject: 'hi', body }))
    }
    put(join(box, 'seen'), 1_764_000_000_000, 'a', 'old, in seen/')
    put(join(box, 'seen', '2026-12'), 1_765_000_000_000, 'b', 'in a month folder')
    put(join(box, 'inbox'), 1_765_700_000_000, 'c', 'still in the inbox')
    const all = readMailSince(mailboxIn(box), undefined)
    expect(all.items.map(i => i.id)).toEqual(['1764000000000-a.json', '1765000000000-b.json', '1765700000000-c.json'])
    const after = readMailSince(mailboxIn(box), { file: '1765000000000-b.json' })
    expect(after.items.map(i => i.id)).toEqual(['1765700000000-c.json'])
    expect(after.holdsCursor).toBe(true)
    expect(readMailSince(mailboxIn(join(box, 'nothing')), undefined).items).toEqual([])
  })

  test('files named by id alone are ordered by the ts inside them, and the cursor compares by that time', () => {
    const box = mkdtempSync('dream-read-')
    const put = (dir: string, name: string, rec: Record<string, unknown>) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, name), JSON.stringify({ from: 'peer@example.com', to: 'helperbot', subject: 's', body: `body ${name}`, ...rec }))
    }
    // names sort the opposite way to the times, so a name-only order would be wrong
    put(join(box, 'inbox'), '7c3e91ab.json', { ts: '2026-12-14T10:00:00.000Z' })
    put(join(box, 'seen', '2026-12'), 'later01.json', { ts: Date.parse('2026-12-14T11:00:00Z') })
    put(join(box, 'seen'), 'zz-old.json', { ts: '2026-12-01T00:00:00Z' })
    put(join(box, 'seen'), 'no-ts.json', { received: '2026-12-02T00:00:00Z' })
    const all = readMailSince(mailboxIn(box), undefined)
    expect(all.items.map(i => i.id)).toEqual(['zz-old.json', 'no-ts.json', '7c3e91ab.json', 'later01.json'])
    expect(all.items.every(i => !Number.isNaN(Date.parse(i.ts)))).toBe(true)
    const after = readMailSince(mailboxIn(box), { file: '7c3e91ab.json' })
    expect(after.items.map(i => i.id)).toEqual(['later01.json'])
    expect(after.holdsCursor).toBe(true)
    expect(readMailSince(mailboxIn(box), { file: 'later01.json' }).items).toEqual([])
    // a cursor on a file that is gone: not held, so a gap can be told; an epoch name still places it
    expect(readMailSince(mailboxIn(box), { file: 'gone.json', ts: '2026-12-14T10:30:00.000Z' }).items.map(i => i.id)).toEqual(['later01.json'])
  })

  test('old epoch-named files and id-named files mix, ordered by time', () => {
    const box = mkdtempSync('dream-read-')
    mkdirSync(join(box, 'inbox'), { recursive: true })
    writeFileSync(join(box, 'inbox', '1765000000000-a.json'), JSON.stringify({ subject: 'epoch name' })) // 2025-12-06 no ts
    writeFileSync(join(box, 'inbox', 'b0001.json'), JSON.stringify({ subject: 'by ts', ts: '2026-12-10T00:00:00Z' }))
    writeFileSync(join(box, 'inbox', '1765700000000-c.json'), JSON.stringify({ subject: 'epoch + ts', ts: '2026-12-14T09:00:00Z' }))
    const all = readMailSince(mailboxIn(box), undefined)
    expect(all.items.map(i => i.id)).toEqual(['1765000000000-a.json', 'b0001.json', '1765700000000-c.json'])
    expect(readMailSince(mailboxIn(box), { file: '1765000000000-a.json' }).items.map(i => i.id)).toEqual(['b0001.json', '1765700000000-c.json'])
  })
})

describe('telegram, jobs, board', () => {
  test('the Telegram log reads forwards and skips reactions', () => {
    const dir = mkdtempSync('dream-read-')
    writeFileSync(join(dir, 'chat-log.jsonl'), jl([
      { ts: iso(5), dir: 'in', chat: '1', id: 1, name: 'pat', text: 'one' },
      { ts: iso(4), dir: 'out', chat: '1', id: 2, text: 'two', kind: 'reply' },
      { ts: iso(3), dir: 'out', chat: '1', id: 3, text: '', kind: 'react' },
      { ts: iso(2), dir: 'in', chat: '1', id: 4, name: 'pat', text: 'three' },
    ]))
    const all = readTelegramSince(dir, undefined)
    expect(all.items.map(i => i.text)).toEqual(['one', 'two', 'three'])
    const after = readTelegramSince(dir, { ts: iso(4), id: all.items[1]!.id })
    expect(after.items.map(i => i.text)).toEqual(['three'])
  })

  test('Telegram history kept in history/telegram (Bot API shape) is read, without doubling what chat-log holds', () => {
    const state = mkdtempSync('dream-read-')
    const botDir = mkdtempSync('dream-read-')
    mkdirSync(join(botDir, 'history', 'telegram'), { recursive: true })
    const sec = (h: number) => Math.floor((NOW - h * 3600_000) / 1000)
    writeFileSync(join(botDir, 'history', 'telegram', '42.jsonl'), jl([
      { message_id: 1, date: sec(5), chat: { id: 42 }, from: { id: 7, username: 'pat' }, text: 'hello' },
      { message_id: 2, date: sec(4), chat: { id: 42 }, from: { id: 9, is_bot: true, username: 'helperbot' }, text: 'hi pat' },
      { message_id: 2, date: sec(4), edit_date: sec(3), chat: { id: 42 }, from: { id: 9, is_bot: true }, text: 'hi pat!' },
      { message_id: 3, date: sec(2), chat: { id: 42 }, from: { id: 7, username: 'pat' }, caption: 'a photo' },
    ]))
    const r = readTelegramSince(state, undefined, botDir)
    expect(r.items.map(i => [i.who, i.text])).toEqual([['pat', 'hello'], ['agent', 'hi pat'], ['pat', 'a photo']])
    expect(r.gap).toBeUndefined()
    expect(readTelegramSince(state, { ts: r.items[1]!.ts, id: r.items[1]!.id }, botDir).items.map(i => i.text)).toEqual(['a photo'])
    // the same message in chat-log.jsonl is counted once
    writeFileSync(join(state, 'chat-log.jsonl'), jl([{ ts: iso(5), dir: 'in', chat: '42', id: 1, name: 'pat', text: 'hello' }]))
    expect(readTelegramSince(state, undefined, botDir).items.map(i => i.text)).toEqual(['hello', 'hi pat', 'a photo'])
  })

  test('an agent with no Telegram history anywhere reports a gap, not a quiet day', () => {
    const r = readTelegramSince(mkdtempSync('dream-read-'), undefined, mkdtempSync('dream-read-'))
    expect(r.items).toEqual([])
    expect(r.gap).toContain('no history is kept')
  })

  test('job reports: only this agent\'s finished jobs, by finish time', () => {
    const dir = mkdtempSync('dream-read-')
    const job = (id: string, o: Record<string, unknown>) => writeFileSync(join(dir, `${id}.json`), JSON.stringify({ id, ...o }))
    job('j-aaaaaa', { agent: 'helperbot', status: 'done', endedAt: NOW - 3600_000, result: 'built it' })
    job('j-bbbbbb', { agent: 'helperbot', status: 'running' })
    job('j-cccccc', { agent: 'otherbot', status: 'done', endedAt: NOW - 3600_000, result: 'not mine' })
    job('j-dddddd', { startedBy: 'helperbot', status: 'failed', endedAt: NOW - 1800_000, reason: 'timed out' })
    const all = readJobsSince(dir, 'helperbot', undefined)
    expect(all.items.map(i => i.id)).toEqual(['j-aaaaaa', 'j-dddddd'])
    expect(readJobsSince(dir, 'helperbot', { ts: all.items[0]!.ts, id: 'j-aaaaaa' }).items.map(i => i.id)).toEqual(['j-dddddd'])
  })

  const feedLine = (ts: string, id: string, kind = 'status') => ({ ts, bot: 'helperbot', id, title: `card ${id}`, kind, from: 'todo', to: 'done', by: 'bot' })
  const botWithFeed = (rows: unknown[]) => {
    const botDir = mkdtempSync('dream-read-')
    mkdirSync(join(botDir, '.watchdog'), { recursive: true })
    writeFileSync(join(botDir, '.watchdog', 'board-feed.jsonl'), jl(rows))
    return botDir
  }

  test('a board feed that was trimmed past the cursor gives a gap, not silence', async () => {
    const botDir = botWithFeed([feedLine('2026-12-12T10:00:00.000Z', 't-9'), feedLine('2026-12-13T10:00:00.000Z', 't-10')])
    const cursor = { ts: '2026-12-10T10:00:00.000Z' }
    const r = await readBoardSince(boardOf({ dir: botDir, name: 'helperbot' }), cursor)
    expect(r.items.length).toBe(2) // all of what is held is new
    expect(gapOf('board', cursor, r)).toBe('board 2026-12-10..2026-12-12')
  })

  test('a board feed that still holds the cursor has no gap', async () => {
    const botDir = botWithFeed([feedLine('2026-12-10T10:00:00.000Z', 't-1'), feedLine('2026-12-13T10:00:00.000Z', 't-2')])
    const cursor = { ts: '2026-12-10T10:00:00.000Z', id: 't-1:status' }
    const r = await readBoardSince(boardOf({ dir: botDir, name: 'helperbot' }), cursor)
    expect(r.items.map(i => i.id)).toEqual(['t-2:status'])
    expect(gapOf('board', cursor, r)).toBeNull()
  })

  test('an empty source is no evidence of a trim', () => {
    expect(gapOf('board', { ts: '2026-12-10T10:00:00.000Z' }, { oldest: null, holdsCursor: false })).toBeNull()
  })
})

describe('who wrote a web line', () => {
  test('the role, an outside source and a side flag are carried from the server-set line', () => {
    const dir = mkdtempSync('dream-read-')
    const base = { kind: 'message', direction: 'in', text: 'hi' }
    writeFileSync(join(dir, 'main.jsonl'), jl([
      { ...base, id: 'a', ts: '2026-12-14T10:00:00.000Z', role: 'owner' },
      { ...base, id: 'b', ts: '2026-12-14T10:01:00.000Z', role: 'member' },
      { ...base, id: 'c', ts: '2026-12-14T10:02:00.000Z', role: 'owner', source: { app: 'chatapp', place: 'dm', conversation: 'x' } },
      { ...base, id: 'd', ts: '2026-12-14T10:03:00.000Z', role: 'owner', side: 'note' },
    ]))
    const items = readWebThreads(dir, {}).out.get('web:main')!.items
    expect(items.map(i => [i.role, !!i.fromSource, !!i.side])).toEqual([['owner', false, false], ['member', false, false], ['owner', true, false], ['owner', false, true]])
  })

  test('an owner sign-in is a passkey, password, PIN or recovery code on this computer, or a line from before sender fields', () => {
    const dir = mkdtempSync('dream-read-')
    const base = { kind: 'message', direction: 'in', text: 'hi' }
    const here = { via: 'this computer', device: 'Safari on iPhone' }
    const lines: [Record<string, unknown>, boolean][] = [
      [{}, true],
      [{ ...here, auth: 'passkey' }, true],
      [{ ...here, auth: 'PIN' }, true],
      [{ ...here, auth: 'approved device', device_id: 'dev_aaaa' }, false],
      [{ ...here, auth: 'trusted network' }, false],
      [{ ...here, auth: 'this computer' }, false],
      [{ ...here }, false],
      [{ device: 'relayed by another computer', auth: 'trusted network' }, false],
      [{ via: 'demo-linux', auth: 'passkey' }, false],
      [{ from_host: 'demo-linux' }, false],
      [{ ...here, auth: 'passkey', person_id: 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa' }, false],
    ]
    writeFileSync(join(dir, 'main.jsonl'), jl(lines.map(([extra], i) => ({ ...base, id: `x${i}`, ts: `2026-12-14T10:${String(i).padStart(2, '0')}:00.000Z`, ...extra }))))
    const items = readWebThreads(dir, {}).out.get('web:main')!.items
    expect(items.map(i => !!i.ownerSignIn)).toEqual(lines.map(([, want]) => want))
  })
})

describe('the plan', () => {
  const item = (source: DreamItem['source'], ts: string, id: string, len = 100): DreamItem => ({ source, cursor: source, ts, id, text: 'x'.repeat(len) })
  const out = (items: DreamItem[]) => ({ items, oldest: items[0]?.ts ?? null, holdsCursor: true })

  test('owner items and other items never share a chunk, in time order within each kind', () => {
    const own = (it: DreamItem) => it.id.startsWith('o')
    const p = planDreamRead({ now: NOW, state: null, ownerOnly: () => own, outs: [out([item('web', iso(5), 'o1'), item('mail', iso(4), 'mail1'), item('web', iso(3), 'o2'), item('mail', iso(2), 'mail2')])] })
    expect(p.groups.map(g => g.map(i => i.id))).toEqual([['o1', 'o2'], ['mail1', 'mail2']])
    expect(p.ownerChunks).toEqual([true, false])
    expect(p.fresh.length).toBe(4)
  })

  test('nothing new means skip', () => {
    const p = planDreamRead({ now: NOW, state: null, outs: [out([])] })
    expect(p.skip).toBe(true)
    expect(p.chunks).toEqual([])
    const marker = nextDreamState(null, { startedAt: NOW - 3600_000, outcome: 'ok' })
    const old = planDreamRead({ now: NOW, state: marker, outs: [out([item('mail', iso(5), 'a')])] })
    expect(old.skip).toBe(true) // older than the marker
  })

  test('without a cursor the marker is where reading starts; with one, the cursor is', () => {
    const state = nextDreamState(null, { startedAt: NOW - 3 * 3600_000, outcome: 'ok', cursors: { mail: { file: 'x' } } })
    const p = planDreamRead({ now: NOW, state, outs: [out([item('telegram', iso(5), 'a'), item('telegram', iso(1), 'b'), item('mail', iso(5), 'c')])] })
    expect(p.counts).toMatchObject({ telegram: 1, mail: 1 })
  })

  test('a nightly dream with no record reads 2 days; older items are skipped with a gap line', () => {
    const p = planDreamRead({ now: NOW, state: null, outs: [out([item('web', iso(24 * 3), 'old'), item('web', iso(2), 'new')])] })
    expect(p.counts.web).toBe(1)
    expect(p.tooOld).toBe(1)
    expect(p.gaps.some(g => g.includes('older than 2 days'))).toBe(true)
  })

  test('the backfill has no day limit: it reads all the history there is', () => {
    const p = planDreamRead({ now: NOW, state: null, maxDays: Infinity, outs: [out([item('web', iso(24 * 400), 'old'), item('web', iso(2), 'new')])] })
    expect(p.counts.web).toBe(2)
    expect(p.tooOld).toBe(0)
  })

  test('the caps are settings the owner can change; a bad value keeps the default', () => {
    expect(dreamCaps({})).toEqual({ maxChunks: 20, maxDays: 2 })
    expect(dreamCaps({ BOT_DREAM_MAX_CHUNKS: '6', BOT_DREAM_MAX_DAYS: '14' })).toEqual({ maxChunks: 6, maxDays: 14 })
    expect(dreamCaps({ BOT_DREAM_MAX_CHUNKS: '0', BOT_DREAM_MAX_DAYS: '-3' })).toEqual({ maxChunks: 20, maxDays: 2 })
    expect(dreamCaps({ BOT_DREAM_MAX_CHUNKS: 'lots', BOT_DREAM_MAX_DAYS: '1.5' })).toEqual({ maxChunks: 20, maxDays: 2 })
  })

  test('chunks are about 20,000 characters and a backfill run keeps its cap, oldest first; the rest stays behind', () => {
    const items = Array.from({ length: 70 }, (_, i) => item('web', new Date(NOW - (80 - i) * 60_000).toISOString(), `m-${String(i).padStart(3, '0')}`, 2000))
    expect(cutChunks(items).length).toBeGreaterThan(6)
    const p = planDreamRead({ now: NOW, state: null, maxChunks: 6, outs: [out(items)], backfill: true })
    expect(p.chunks.length).toBe(6)
    expect(p.behind).toBe(70 - p.items.length)
    expect(p.behind).toBeGreaterThan(0)
    expect(p.items[0]!.id).toBe('m-000') // oldest first
    for (const c of p.chunks) expect(c.chars).toBeLessThanOrEqual(20_000)
  })
})

describe('the dry run on a demo seed', () => {
  test('counts per source from a temp home, using the marker', async () => {
    const home = mkdtempSync('dream-read-')
    const botDir = join(home, 'checkouts', 'helperbot')
    mkdirSync(join(botDir, '.watchdog'), { recursive: true })
    mkdirSync(join(home, 'channels', 'helperbot', 'web', 'threads'), { recursive: true })
    mkdirSync(join(home, 'channels', 'helperbot', 'telegram'), { recursive: true })
    mkdirSync(join(home, 'mail', 'helperbot', 'inbox'), { recursive: true })
    mkdirSync(join(home, 'jobs'), { recursive: true })
    writeFileSync(join(home, 'channels', 'helperbot', 'web', 'threads', 'main.jsonl'), jl([msg('m-1', iso(30)), msg('m-2', iso(2)), msg('m-3', iso(1), 'out')]))
    writeFileSync(join(home, 'channels', 'helperbot', 'telegram', 'chat-log.jsonl'), jl([{ ts: iso(2), dir: 'in', chat: '1', id: 1, name: 'pat', text: 'hello' }]))
    writeFileSync(join(home, 'mail', 'helperbot', 'inbox', `${NOW - 3600_000}-a1.json`), JSON.stringify({ from: 'peer@example.com', subject: 'status', body: 'all well' }))
    writeFileSync(join(home, 'jobs', 'j-aaaaaa.json'), JSON.stringify({ id: 'j-aaaaaa', agent: 'helperbot', status: 'done', endedAt: NOW - 1800_000, result: 'done' }))
    writeFileSync(join(botDir, '.watchdog', 'board-feed.jsonl'), jl([{ ts: iso(1), bot: 'helperbot', id: 't-1', title: 'a card', kind: 'status', from: 'todo', to: 'done', by: 'bot' }]))
    writeDreamState(home, 'helperbot', nextDreamState(null, { startedAt: NOW - 24 * 3600_000, outcome: 'ok' }))
    const ctx = { seeyouraiHome: home, botName: 'helperbot', botDir, raw: {}, botMailDir: join(home, 'mail') }
    const p = await gatherDreamPlan(ctx, NOW)
    expect(p.counts).toEqual({ web: 2, telegram: 1, mail: 1, jobs: 1, board: 1, session: 0 })
    // No member people in this home, so the web lines are the owner's: an owner-only chunk and one for everything else.
    expect(p.chunks.length).toBe(2)
    const text = formatDreamPlan('helperbot', p)
    expect(text).toContain('web       2')
    expect(text).toContain('chunks tonight: 2')
    // a later marker with nothing after it: the night is skipped
    writeDreamState(home, 'helperbot', nextDreamState(null, { startedAt: NOW + 3600_000, outcome: 'ok' }))
    expect(formatDreamPlan('helperbot', await gatherDreamPlan(ctx, NOW + 7200_000))).toContain('nothing new')
  })
})

describe('is the owner the only person here', () => {
  test('no sign-in file: yes; an owner record only: yes; a member: no; a damaged file: no', async () => {
    const home = mkdtempSync('dream-solo-')
    expect(await soloOwnerOf(home)).toBe(true)
    const owner = { id: 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'Owner', role: 'owner' as const, agents: [], createdAt: 1, updatedAt: 1 }
    const auth = await loadAuth(authDir(home))
    await saveAuth(authDir(home), { ...auth, people: { [owner.id]: owner } })
    expect(await soloOwnerOf(home)).toBe(true)
    const member = { ...owner, id: 'per_bbbbbbbbbbbbbbbbbbbbbbbbbb', name: 'Pat', role: 'member' as const, trust: 'talk' as const }
    await saveAuth(authDir(home), { ...auth, people: { [owner.id]: owner, [member.id]: member } })
    expect(await soloOwnerOf(home)).toBe(false)
    writeFileSync(join(authDir(home), readdirSync(authDir(home)).find(f => f.endsWith('.json'))!), '{ not json')
    expect(await soloOwnerOf(home)).toBe(false)
  })
})
