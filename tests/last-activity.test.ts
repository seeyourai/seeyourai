// A bot's newest message on ANY channel (src/lib/claude/last-activity.ts): which line wins,
// how a mail and a Telegram message read, what a peer may send, and the cache that keeps Home's
// poll from reading transcripts.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChannelItem } from '../src/lib/claude/channel-activity.ts'
import {
  createLastActivityCache, fromChannelItem, LAST_ACTIVITY_CHARS, newestActivity, parseLastActivity, readNewestChannelItem,
} from '../src/lib/claude/last-activity.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { mkdtempSync } from './tmp'

const T0 = Date.parse('2026-12-04T15:00:00Z')
const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
const item = (o: Partial<ChannelItem>): ChannelItem => ({ key: 'k', ts: at(0), source: 'telegram', direction: 'in', text: 'hi', ...o })
const web = (direction: 'in' | 'out', text: string, min: number) => ({ direction, text, ts: at(min) })

describe('newestActivity', () => {
  test('the newest across web and another channel wins, either way round', () => {
    const tgOut = fromChannelItem(item({ direction: 'out', text: 'Set for 20 minutes.', ts: at(30) }))
    expect(newestActivity(web('in', 'old web', 10), tgOut)).toMatchObject({ source: 'telegram', text: 'Set for 20 minutes.' })
    expect(newestActivity(web('out', 'new web', 40), tgOut)).toMatchObject({ source: 'web', text: 'new web' })
  })

  test('a tie goes to the web chat; either alone stands; neither is null', () => {
    const mail = fromChannelItem(item({ source: 'mail', ts: at(5) }))
    expect(newestActivity(web('out', 'w', 5), mail)?.source).toBe('web')
    expect(newestActivity(null, mail)?.source).toBe('mail')
    expect(newestActivity(web('in', 'w', 1), null)?.source).toBe('web')
    expect(newestActivity(null, null)).toBeNull()
  })
})

describe('fromChannelItem', () => {
  test('Telegram in names who wrote; a reply names no one', () => {
    expect(fromChannelItem(item({ from: 'alex', text: 'Can you\ncheck   the oven?' }))).toEqual({ source: 'telegram', direction: 'in', text: 'Can you check the oven?', ts: at(0), who: 'alex' })
    expect(fromChannelItem(item({ direction: 'out', to: 'alex' })).who).toBeUndefined()
  })

  test('mail shows its subject, else its body; mail out names the recipient; a schedule names itself', () => {
    expect(fromChannelItem(item({ source: 'mail', from: 'gardenbot', subject: 'Rota', text: 'long body' }))).toMatchObject({ text: 'Rota', who: 'gardenbot' })
    expect(fromChannelItem(item({ source: 'mail', direction: 'out', to: 'gardenbot', text: 'Then Wednesday.' }))).toMatchObject({ text: 'Then Wednesday.', who: 'gardenbot' })
    expect(fromChannelItem(item({ source: 'schedule', from: 'morning-brief', text: 'Say good morning.' }))).toMatchObject({ source: 'schedule', who: 'morning-brief' })
  })

  test('one line, cut to the limit, never empty', () => {
    const long = fromChannelItem(item({ text: 'x'.repeat(500) }))
    expect(long.text.length).toBe(LAST_ACTIVITY_CHARS)
    expect(long.text.endsWith('…')).toBe(true)
    expect(fromChannelItem(item({ text: '  \n ' })).text).toBe('…')
  })
})

describe('parseLastActivity: what a peer sends', () => {
  const ok = { source: 'telegram', direction: 'in', text: 'hi', ts: at(1), who: 'alex' } as const
  test('a good one is kept; an older peer\'s nothing is nothing', () => {
    expect(parseLastActivity(ok)).toEqual(ok)
    expect(parseLastActivity(undefined)).toBeUndefined()
    expect(parseLastActivity(null)).toBeUndefined()
  })
  test('a wrong shape is dropped, a long text cut', () => {
    expect(parseLastActivity({ ...ok, source: 'carrier-pigeon' })).toBeUndefined()
    expect(parseLastActivity({ ...ok, direction: 'sideways' })).toBeUndefined()
    expect(parseLastActivity({ ...ok, ts: 'yesterday' })).toBeUndefined()
    expect(parseLastActivity({ ...ok, text: 7 })).toBeUndefined()
    expect(parseLastActivity({ ...ok, text: 'y'.repeat(900) })!.text.length).toBe(LAST_ACTIVITY_CHARS)
  })
})

describe('the cache', () => {
  function rig(read: () => ChannelItem | null) {
    let now = T0
    let stamp = { mtimeMs: 1, size: 1 }
    const queued: (() => void)[] = []
    let reads = 0
    const cache = createLastActivityCache({
      now: () => now,
      locate: () => '/example/t.jsonl',
      stat: () => stamp,
      read: () => { reads++; return read() },
      defer: run => { queued.push(run) },
    })
    return {
      cache, reads: () => reads, flush: () => { while (queued.length) queued.shift()!() },
      advance: (ms: number) => { now += ms }, grow: () => { stamp = { mtimeMs: stamp.mtimeMs + 1, size: stamp.size + 10 } },
    }
  }
  const ctx = { dir: '/example/helperbot' }

  test('touch reads nothing: the answer comes after the deferred refresh, and not before', () => {
    const r = rig(() => item({ text: 'from telegram' }))
    r.cache.touch('helperbot', ctx)
    expect(r.cache.peek('helperbot')).toBeNull()
    expect(r.reads()).toBe(0)
    r.flush()
    expect(r.cache.peek('helperbot')?.text).toBe('from telegram')
  })

  test('inside the minute it does not even schedule; after it, an unchanged transcript is not re-read', () => {
    const r = rig(() => item({}))
    r.cache.touch('b', ctx); r.flush()
    r.advance(30_000)
    r.cache.touch('b', ctx); r.flush()
    expect(r.reads()).toBe(1)
    r.advance(31_000)
    r.cache.touch('b', ctx); r.flush()
    expect(r.reads()).toBe(1) // stamp same
    r.grow(); r.advance(61_000)
    r.cache.touch('b', ctx); r.flush()
    expect(r.reads()).toBe(2)
  })

  test('a failing read keeps what was known', () => {
    let boom = false
    const r = rig(() => { if (boom) throw new Error('disk'); return item({ text: 'kept' }) })
    r.cache.touch('b', ctx); r.flush()
    boom = true; r.grow(); r.advance(61_000)
    r.cache.touch('b', ctx); r.flush()
    expect(r.cache.peek('b')?.text).toBe('kept')
  })
})

describe('readNewestChannelItem: a real tail', () => {
  let root: string
  beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-lastact-'))) })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const bot = () => join(root, 'bots', 'helperbot')
  const rec = (text: string, min: number) => JSON.stringify({
    type: 'user', isMeta: true, message: { role: 'user', content: `<channel source="plugin:telegram:telegram" chat_id="5550001" user="alex" ts="${at(min)}">\n${text}\n</channel>` }, timestamp: at(min),
  })

  test('the newest Telegram line, out of a transcript much bigger than the read', () => {
    const dir = join(root, '.claude', 'projects', escapeCwd(bot()))
    mkdirSync(dir, { recursive: true })
    const f = join(dir, 's.jsonl')
    const filler = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'z'.repeat(2000) }] } })
    writeFileSync(f, [rec('first', 1), ...Array.from({ length: 1000 }, () => filler), rec('newest', 2), filler].join('\n') + '\n')
    utimesSync(f, 1_000, 1_000)
    const got = readNewestChannelItem({ dir: bot(), root: join(root, '.claude', 'projects') })
    expect(got?.text).toBe('newest') // 'first' is 2 MB back, outside the 512 KB tail
  })

  test('a bot with no transcript has none', () => {
    expect(readNewestChannelItem({ dir: bot(), root: join(root, '.claude', 'projects') })).toBeNull()
  })
})
