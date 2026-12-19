// The ticks on your own web-chat messages: the receipts file and its fold (lib/channels/chat-receipts),
// the transcript reader that says the bot picked a message up (lib/claude/web-picked-up), how the
// thread API and the live socket carry them (commands/chat.ts, chat-ws.ts), the chat's row at the
// bottom (ui/chat-ticks.ts), and the web channel server writing them, run for real over stdio.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyReceipts, cleanReceipt, foldReceiptLines, receiptIdsOf, receiptLine, receiptSig, sinceLine, tickKind, tickWords, withReceipts, RECEIPTS_FILE, type ChatReceipt,
} from '../src/lib/channels/chat-receipts.ts'
import { parsePickedUp } from '../src/lib/claude/web-picked-up.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { appendMessage, appendReaction, chatDir, readThread, readThreadPage, threadPath, type ChatMessage } from '../src/commands/chat.ts'
import { framesFor } from '../src/commands/chat-ws.ts'
import { workRow } from '../src/ui/chat-ticks.ts'
import { startChannelServer } from './channel-server.ts'
import { mkdtempSync } from './tmp'

const T0 = '2026-12-02T14:00:00.000Z'
const at = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString()
const m = (id: string, direction: 'in' | 'out', min: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, direction, text: id, ts: at(min), ...extra })
const store = (...lines: string[]) => foldReceiptLines(lines.join('\n') + '\n')

describe('the receipts file', () => {
  test('folds the earliest time of each stage per message, the earliest since, and skips bad lines', () => {
    const s = store(
      sinceLine(at(5)), sinceLine(at(1)),
      receiptLine('voice', 'a', 'reached', at(3)), receiptLine('voice', 'a', 'reached', at(2)),
      receiptLine('voice', 'a', 'started', at(4)),
      'not json', '{"id":"b","stage":"reached","ts":"nope"}', '{"id":"c","stage":"read","ts":"' + at(1) + '"}',
    )
    expect(s.since).toBe(at(1))
    expect([...s.ids]).toEqual([['a', { thread: 'voice', reached: at(2), started: at(4) }]])
  })
})

describe('the tick state machine', () => {
  const start = sinceLine(at(0))

  test('saved, bot down or starting: queued (an empty receipt) → delivered: one tick → picked up: two ticks', () => {
    const msgs = [m('a', 'in', 1)]
    expect(applyReceipts(msgs, store(start))[0]!.receipt).toEqual({})
    expect(applyReceipts(msgs, store(start, receiptLine('voice', 'a', 'reached', at(2))))[0]!.receipt).toEqual({ reached: at(2) })
    expect(applyReceipts(msgs, store(start, receiptLine('voice', 'a', 'reached', at(2)), receiptLine('voice', 'a', 'started', at(3))))[0]!.receipt)
      .toEqual({ reached: at(2), started: at(3) })
    expect(['queued', 'reached', 'started']).toEqual([{}, { reached: at(2) }, { reached: at(2), started: at(3) }].map(r => tickKind(r)))
  })

  test('a reload reads the same state back from the file alone', () => {
    const file = [start, receiptLine('voice', 'a', 'reached', at(2)), receiptLine('voice', 'a', 'started', at(3))].join('\n')
    const first = applyReceipts([m('a', 'in', 1), m('b', 'in', 4)], foldReceiptLines(file))
    const reloaded = applyReceipts([m('a', 'in', 1), m('b', 'in', 4)], foldReceiptLines(file))
    expect(reloaded).toEqual(first)
    expect(first.map(x => tickKind(x.receipt!))).toEqual(['started', 'queued'])
  })

  test('a message from before receipts were kept shows no ticks at all (not "waiting")', () => {
    expect(applyReceipts([m('old', 'in', -30)], store(start))[0]!.receipt).toBeUndefined()
    expect(applyReceipts([m('old', 'in', -30)], foldReceiptLines(''))[0]!.receipt).toBeUndefined()
    // …unless the bot answered it: that proves it was read.
    expect(applyReceipts([m('old', 'in', -30), m('r', 'out', -29)], foldReceiptLines(''))[0]!.receipt).toEqual({ started: at(-29), via: 'reply' })
  })

  test('picked up with no transcript line: the bot\'s reply, or its reaction, counts, and says so', () => {
    const s = store(start, receiptLine('voice', 'a', 'reached', at(2)))
    const replied = applyReceipts([m('a', 'in', 1), m('r', 'out', 5)], s)[0]!.receipt
    expect(replied).toEqual({ reached: at(2), started: at(5), via: 'reply' })
    const reacted = applyReceipts([m('a', 'in', 1, { reactions: [{ emoji: '👍', by: ['bot'] }] })], s)[0]!.receipt
    expect(reacted).toEqual({ reached: at(2), started: at(2), via: 'reaction' })
    // Your own reaction proves nothing about the bot.
    expect(applyReceipts([m('a', 'in', 1, { reactions: [{ emoji: '👍', by: ['human'] }] })], s)[0]!.receipt).toEqual({ reached: at(2) })
  })

  test('the harness\'s "has not received this yet" notice is not the bot answering', () => {
    const notice = m('n', 'out', 3, { undelivered: 'a' })
    expect(applyReceipts([m('a', 'in', 1), notice], store(start))[0]!.receipt).toEqual({})
  })

  test('an earlier answer is not an answer to a later message; the bot\'s own lines get no receipt', () => {
    const out = applyReceipts([m('r', 'out', 1), m('a', 'in', 2)], store(start))
    expect(out[0]!.receipt).toBeUndefined()
    expect(out[1]!.receipt).toEqual({})
  })

  test('a transcript line beats a later reply for the time, and `via` is only set for the inferred ones', () => {
    const s = store(start, receiptLine('voice', 'a', 'reached', at(2)), receiptLine('voice', 'a', 'started', at(3)))
    expect(applyReceipts([m('a', 'in', 1), m('r', 'out', 9)], s)[0]!.receipt).toEqual({ reached: at(2), started: at(3) })
  })
})

describe('what is drawn', () => {
  const clock = (iso: string) => iso.slice(11, 16)
  test('the plain words, with times', () => {
    const o = { bot: 'helperbot', clock }
    expect(tickWords({ reached: at(18) }, o)).toMatchObject({ kind: 'reached', title: 'Reached helperbot 14:18' })
    expect(tickWords({ reached: at(18), started: at(19) }, o).title).toBe('Reached helperbot 14:18. helperbot started on it 14:19')
    expect(tickWords({ started: at(19), via: 'reply' }, o).title).toBe('helperbot replied 14:19')
    expect(tickWords({ started: at(19), via: 'reaction' }, o).title).toBe('helperbot reacted 14:19')
    const queued = tickWords({}, { ...o, up: false })
    expect(queued).toMatchObject({ kind: 'queued', label: 'waiting for helperbot' })
    expect(queued.title).toContain('offline')
    expect(tickWords({}, { ...o, up: true }).title).toBe('Not delivered to helperbot yet.')
  })
  test('receipts from a socket or a peer are cleaned', () => {
    expect(cleanReceipt({ reached: at(1), started: 'junk', extra: 1 })).toEqual({ reached: at(1) })
    expect(cleanReceipt({ started: at(1), via: 'reply' })).toEqual({ started: at(1), via: 'reply' })
    expect(cleanReceipt({ started: at(1), via: 'weird' })).toEqual({ started: at(1) })
    expect(cleanReceipt(null)).toBeUndefined()
    expect(cleanReceipt('x')).toBeUndefined()
  })
  test('withReceipts changes only what moved, and returns the same array when nothing did', () => {
    const lines = [{ id: 'a' }, { id: 'b', receipt: { reached: at(1) } as ChatReceipt }]
    expect(withReceipts(lines, new Map([['b', { reached: at(1) }]]))).toBe(lines)
    const next = withReceipts(lines, new Map<string, ChatReceipt | undefined>([['a', {}], ['b', { reached: at(1), started: at(2) }]]))
    expect(next.map(l => receiptSig(l))).toEqual(['//', `${at(1)}/${at(2)}/`])
    expect(withReceipts(next, new Map([['a', undefined]]))[0]).not.toHaveProperty('receipt')
  })
})

describe('the transcript reader', () => {
  const env = (id: string, extra = '') => `<channel source="web" id="${id}" ts="${at(1)}" thread="voice"${extra}>\nhello\n</channel>`
  const rec = (o: object) => JSON.stringify(o)
  test('a message counts once the bot took it up: a user record (idle) or a queued command (mid-turn), not the enqueue', () => {
    const chunk = [
      rec({ type: 'queue-operation', operation: 'enqueue', timestamp: at(2), content: env('idle1') }),
      rec({ type: 'queue-operation', operation: 'enqueue', timestamp: at(5), content: env('busy1') }),
      rec({ type: 'user', timestamp: at(3), message: { role: 'user', content: env('idle1') } }),
      rec({ type: 'attachment', timestamp: at(7), attachment: { type: 'queued_command', prompt: env('busy1') } }),
      rec({ type: 'queue-operation', operation: 'enqueue', timestamp: at(8), content: env('waiting1') }),
    ].join('\n')
    const got = parsePickedUp(chunk, new Set(['idle1', 'busy1', 'waiting1']))
    expect([...got]).toEqual([['idle1', at(3)], ['busy1', at(7)]])
  })
  test('only the ids asked for; not a side chain, a tool result that quotes it, a Telegram message, or a fragment', () => {
    const chunk = [
      'fragment of a line "id=\\"x\\""}',
      rec({ type: 'user', timestamp: at(3), isSidechain: true, message: { content: env('side') } }),
      rec({ type: 'user', timestamp: at(3), message: { content: [{ type: 'tool_result', content: env('quoted') }] } }),
      rec({ type: 'user', timestamp: at(3), message: { content: '<channel source="plugin:telegram:telegram" id="web1">hi</channel>' } }),
      rec({ type: 'user', timestamp: at(4), message: { content: [{ type: 'text', text: env('mine', ' surface="phone-browser"') }] } }),
      rec({ type: 'user', timestamp: at(4), message: { content: env('other') } }),
    ].join('\n')
    expect([...parsePickedUp(chunk, new Set(['side', 'quoted', 'web1', 'mine']), true)]).toEqual([['mine', at(4)]])
  })
  test('a typed message long enough to be wrapped as a paste (the notes NOTE_PICKER=show adds) still counts', () => {
    const typed = `<channel source="web" id="long1" ts="${at(1)}" thread="voice">\nhello\n\n--- added by seeyourai, not written by the person ---\nSaved notes\n- memory/a.md: one\n--- end of what seeyourai added ---\n</channel>`
    const chunk = [
      rec({ type: 'user', timestamp: at(4), message: { content: `<pasted_content id="p1">${typed}</pasted_content id="p1">` } }),
      rec({ type: 'user', timestamp: at(5), message: { content: `please look at <pasted_content id="p2">${env('notfirst')}</pasted_content id="p2">` } }),
    ].join('\n')
    expect([...parsePickedUp(chunk, new Set(['long1', 'notfirst']))]).toEqual([['long1', at(4)]])
  })
})

describe('the thread API and the live socket', () => {
  let home = ''
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'chat-receipts-')) })
  afterEach(() => rmSync(home, { recursive: true, force: true }))
  const BOT = 'helperbot'
  const writeReceipts = (...lines: string[]) => {
    mkdirSync(chatDir(home, BOT), { recursive: true })
    appendFileSync(join(chatDir(home, BOT), RECEIPTS_FILE), lines.join('\n') + '\n')
  }

  test('a host that never wrote receipts says nothing; one that did puts them on the person\'s messages', async () => {
    const a = await appendMessage(home, BOT, 'voice', 'in', 'water the tomatoes')
    expect((await readThread(home, BOT, 'voice'))[0]!.receipt).toBeUndefined()
    writeReceipts(sinceLine(new Date(Date.parse(a.ts) - 1000).toISOString()))
    expect((await readThread(home, BOT, 'voice'))[0]!.receipt).toEqual({})
    writeReceipts(receiptLine('voice', a.id, 'reached', a.ts))
    expect((await readThread(home, BOT, 'voice'))[0]!.receipt).toEqual({ reached: a.ts })
    // Pages carry them too.
    expect((await readThreadPage(home, BOT, 'voice')).messages[0]!.receipt).toEqual({ reached: a.ts })
    // The bot's reaction is an answer, with no receipt line at all.
    await appendReaction(home, BOT, 'voice', { target: a.id, emoji: '👍', by: 'bot' })
    expect((await readThread(home, BOT, 'voice'))[0]!.receipt).toEqual({ reached: a.ts, started: a.ts, via: 'reaction' })
    expect(existsSync(threadPath(home, BOT, 'voice'))).toBe(true)
    expect(readFileSync(threadPath(home, BOT, 'voice'), 'utf8')).not.toContain('"stage"') // receipts never go into the thread
  })

  test('the socket sends a receipt frame when one changes on a message already sent, and nothing when it did not', () => {
    const queued = [{ ...m('a', 'in', 1), receipt: {} }]
    const reacted = new Map<string, string>()
    const first = framesFor(queued, 0, reacted)
    expect(first.frames.map(f => JSON.parse(f).type)).toEqual(['message'])
    expect(framesFor(queued, first.sent, reacted).frames).toEqual([])
    const one = [{ ...m('a', 'in', 1), receipt: { reached: at(2) } }]
    expect(framesFor(one, first.sent, reacted).frames.map(f => JSON.parse(f))).toEqual([{ type: 'receipt', id: 'a', receipt: { reached: at(2) } }])
    const two = [{ ...m('a', 'in', 1), receipt: { reached: at(2), started: at(3) }, reactions: [{ emoji: '👍', by: ['bot' as const] }] }]
    expect(framesFor(two, first.sent, reacted).frames.map(f => JSON.parse(f).type)).toEqual(['reactions', 'receipt'])
    expect(framesFor(two, first.sent, reacted).frames).toEqual([])
  })
})

describe('the row at the bottom', () => {
  const base = { name: 'helperbot', up: true, working: false, grace: false, permission: false }
  test('working while on a turn (any turn), the permission wait, offline, and nothing when idle', () => {
    expect(workRow({ ...base, working: true })).toEqual({ kind: 'working', text: 'helperbot is working…' })
    expect(workRow({ ...base, grace: true })).toEqual({ kind: 'working', text: 'helperbot is working…' })
    expect(workRow({ ...base, working: true, permission: true })).toEqual({ kind: 'permission', text: 'helperbot is waiting for permission' })
    expect(workRow({ ...base, permission: true })?.kind).toBe('permission')
    expect(workRow({ ...base, up: false, working: true })).toEqual({ kind: 'offline', text: 'helperbot is offline' })
    expect(workRow(base)).toBeNull()
    // Not known (the list is not back yet): nothing claimed.
    expect(workRow({ ...base, up: undefined, working: undefined })).toBeNull()
  })
})

describe('the web channel server writes them (real process over stdio)', () => {
  let home = ''
  let botDir = ''
  let claude = ''
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'chat-receipts-srv-'))
    botDir = join(home, 'botdir')
    claude = join(home, 'claude')
    mkdirSync(botDir, { recursive: true })
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  test('queued before the bot is ready, one tick when delivered, two when its transcript shows it picked up', async () => {
    const BOT = 'helperbot'
    const s = startChannelServer('channels/web/server.ts', {
      BOT_NAME: BOT, SEEYOURAI_HOME: home, BOT_DIR: botDir, CLAUDE_CONFIG_DIR: claude, BOT_RECEIPT_POLL_MS: '20',
    })
    try {
      await s.logged('web channel: up as')
      // Sent while Claude Code has not connected: saved, and waiting.
      const sent = await appendMessage(home, BOT, 'voice', 'in', 'Is it going to rain?')
      expect((await readThread(home, BOT, 'voice'))[0]!.receipt).toEqual({})
      // The bot's session connects: the channel delivers what queued.
      await s.handshake()
      await s.logged(`receipt reached ${sent.id}`)
      expect((await readThread(home, BOT, 'voice'))[0]!.receipt).toMatchObject({ reached: expect.any(String) })
      expect((await readThread(home, BOT, 'voice'))[0]!.receipt!.started).toBeUndefined()
      // Its transcript: the enqueue (which alone is not a pick-up, see the reader's own test) and then the turn.
      const dir = join(claude, 'projects', escapeCwd(botDir))
      mkdirSync(dir, { recursive: true })
      const env = `<channel source="web" id="${sent.id}" ts="${sent.ts}" thread="voice">\nIs it going to rain?\n</channel>`
      writeFileSync(join(dir, 's1.jsonl'), JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: at(0), content: env }) + '\n'
        + JSON.stringify({ type: 'user', timestamp: at(1), message: { role: 'user', content: env } }) + '\n')
      await s.logged(`receipt started ${sent.id}`)
      expect((await readThread(home, BOT, 'voice'))[0]!.receipt).toMatchObject({ reached: expect.any(String), started: at(1) })
    } finally {
      await s.stop()
    }
  })
})

test('receiptIdsOf: the ids of one thread with a receipt; other threads, since lines and bad lines are not counted', () => {
  const text = [
    sinceLine('2031-01-01T00:00:00.000Z'),
    receiptLine('main', 'aa01', 'reached', '2031-01-01T00:00:01.000Z'),
    receiptLine('main', 'aa02', 'started', '2031-01-01T00:00:02.000Z'),
    receiptLine('other', 'bb01', 'reached', '2031-01-01T00:00:03.000Z'),
    '{"thread":"main","id":"aa03","stage":"read"}',
    '{"thread":"main", broken',
  ].join('\n')
  expect([...receiptIdsOf(text, 'main')].sort()).toEqual(['aa01', 'aa02'])
  expect([...receiptIdsOf(text, 'other')]).toEqual(['bb01'])
  expect(receiptIdsOf('', 'main').size).toBe(0)
})
