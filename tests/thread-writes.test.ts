// the write paths (reaction, edit, delete, answer card, replyTo) and the thread
// list find their message through the overlay instead of reading the whole thread. The thread is a
// real 50 MB file in a temp home; the reader's fs counts the bytes it hands out.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ThreadReader } from '../src/lib/channels/thread-read.ts'
import { nodeTranscriptFs, type TranscriptFs } from '../src/lib/claude/transcript-cache.ts'
import {
  answerCard, appendMessage, appendReaction, deleteMessage, editMessage, listThreads, readThread, threadPath,
  ReactionError, type ChatMessage,
} from '../src/commands/chat.ts'

const BOT = 'helperbot'
const N = 50_000
const mid = (i: number) => `m${String(i).padStart(6, '0')}`
const msg = (i: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ direction: i % 2 ? 'out' : 'in', text: `message ${i} ${'x'.repeat(900)}`, ts: new Date(1_700_000_000_000 + i * 1000).toISOString(), id: mid(i), ...extra })
const card = JSON.stringify({
  direction: 'out', text: 'Which one?', ts: '2026-01-01T00:00:00.000Z', id: 'card0001',
  decision: { question: 'Which one?', choices: ['Yes', 'No'] },
})

let home: string
let big: string
let counter: { bytes: number }
let reader: ThreadReader

function countingReader(): { reader: ThreadReader; counter: { bytes: number } } {
  const counter = { bytes: 0 }
  const fs: TranscriptFs = {
    stat: p => nodeTranscriptFs.stat(p),
    open: async p => {
      const h = await nodeTranscriptFs.open(p)
      return { read: async (b, at) => { const n = await h.read(b, at); counter.bytes += n; return n }, close: () => h.close() }
    },
  }
  return { reader: new ThreadReader({ fs, chunkBytes: 256 * 1024 }), counter }
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'thread-writes-'))
  mkdirSync(join(home, 'channels', BOT, 'web', 'threads'), { recursive: true })
  big = threadPath(home, BOT, 'big')
  // Message 0 (the person's) is first; the card is near the end and unanswered; late changes follow.
  const lines: string[] = []
  for (let i = 0; i < N; i++) lines.push(msg(i))
  lines.push(card)
  writeFileSync(big, `${lines.join('\n')}\n`)
  ;({ reader, counter } = countingReader())
  await reader.overlay(big) // the one streamed build
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

const oneMB = 1024 * 1024
const cold = () => { counter.bytes = 0 }

describe('write paths on a 50 MB thread, overlay warm', () => {
  test('a reaction on the FIRST message reads under 1 MB, and answers as before', async () => {
    cold()
    const r = await appendReaction(home, BOT, 'big', { target: mid(0), emoji: '👍', by: 'human' }, reader)
    expect(r).toEqual({ target: mid(0), emoji: '👍', on: true, reactions: [{ emoji: '👍', by: ['human'] }] })
    expect(counter.bytes).toBeLessThan(oneMB)
    cold()
    const off = await appendReaction(home, BOT, 'big', { target: mid(0), emoji: '👍', by: 'human' }, reader) // toggles off
    expect(off.on).toBe(false)
    expect(off.reactions).toEqual([])
    expect(counter.bytes).toBeLessThan(oneMB)
  })

  test('404 for an unknown id, 400 for a bad one', async () => {
    cold()
    await expect(appendReaction(home, BOT, 'big', { target: 'zzzzzz', emoji: '👍', by: 'human' }, reader)).rejects.toMatchObject({ status: 404 })
    await expect(appendReaction(home, BOT, 'big', { target: 'bad id!', emoji: '👍', by: 'human' }, reader)).rejects.toMatchObject({ status: 400 })
  })

  test('edit: the first message, with the same answers (403 for the agent\'s, 404 unknown, noChange)', async () => {
    cold()
    const e = await editMessage(home, BOT, 'big', { id: mid(0), text: 'new words', now: () => new Date('2026-02-01T00:00:00.000Z') }, reader)
    expect(e).toEqual({ id: mid(0), text: 'new words', edited: '2026-02-01T00:00:00.000Z' })
    expect(counter.bytes).toBeLessThan(oneMB)
    expect(await editMessage(home, BOT, 'big', { id: mid(0), text: 'new words' }, reader)).toMatchObject({ noChange: true, edited: '2026-02-01T00:00:00.000Z' })
    await expect(editMessage(home, BOT, 'big', { id: mid(1), text: 'x' }, reader)).rejects.toMatchObject({ status: 403 })
    await expect(editMessage(home, BOT, 'big', { id: 'nope', text: 'x' }, reader)).rejects.toMatchObject({ status: 404 })
    await expect(editMessage(home, BOT, 'big', { id: mid(0), text: '  ' }, reader)).rejects.toMatchObject({ status: 400 })
    await expect(editMessage(home, BOT, 'big', { id: mid(0), text: 'x', personId: 'per_other' }, reader)).rejects.toMatchObject({ status: 403 })
  })

  test('delete: the first message, then it is gone (404), and the agent\'s are refused (403)', async () => {
    cold()
    expect(await deleteMessage(home, BOT, 'big', { id: mid(2) }, reader)).toEqual({ id: mid(2) })
    expect(counter.bytes).toBeLessThan(oneMB)
    await expect(deleteMessage(home, BOT, 'big', { id: mid(2) }, reader)).rejects.toMatchObject({ status: 404 })
    await expect(deleteMessage(home, BOT, 'big', { id: mid(3) }, reader)).rejects.toMatchObject({ status: 403 })
  })

  test('answer card: a tap is appended once, a second is 409, a bad choice 400, an unknown card 404', async () => {
    cold()
    await expect(answerCard(home, BOT, 'big', { card: 'nope', choice: 0 }, reader)).rejects.toMatchObject({ status: 404 })
    await expect(answerCard(home, BOT, 'big', { card: 'card0001', choice: 9 }, reader)).rejects.toMatchObject({ status: 400 })
    const a = await answerCard(home, BOT, 'big', { card: 'card0001', choice: 1 }, reader)
    expect(a).toMatchObject({ direction: 'in', replyTo: 'card0001', choice: 1 })
    expect(counter.bytes).toBeLessThan(oneMB)
    await expect(answerCard(home, BOT, 'big', { card: 'card0001', choice: 0 }, reader)).rejects.toMatchObject({ status: 409 })
  })

  test('appendMessage replyTo: a real id is kept, an unknown or deleted one dropped; reads under 1 MB', async () => {
    cold()
    const ok = await appendMessage(home, BOT, 'big', 'in', 'hi', undefined, undefined, mid(1), undefined, undefined, reader)
    expect(ok.replyTo).toBe(mid(1))
    expect(counter.bytes).toBeLessThan(oneMB)
    expect((await appendMessage(home, BOT, 'big', 'in', 'hi', undefined, undefined, 'nope0000', undefined, undefined, reader)).replyTo).toBeUndefined()
    expect((await appendMessage(home, BOT, 'big', 'in', 'hi', undefined, undefined, mid(2), undefined, undefined, reader)).replyTo).toBeUndefined() // deleted above
    expect((await appendMessage(home, BOT, 'big', 'in', 'hi', undefined, undefined, 'bad id!', undefined, undefined, reader)).replyTo).toBeUndefined()
  })

  test('a message appended after the overlay last looked is still found (never a 404 for a behind overlay)', async () => {
    appendFileSync(big, `${msg(N + 10)}\n`)
    const r = await appendReaction(home, BOT, 'big', { target: mid(N + 10), emoji: '❤️', by: 'bot' }, reader)
    expect(r.reactions).toEqual([{ emoji: '❤️', by: ['bot'] }])
    // …even when it is the last line and has no newline yet.
    appendFileSync(big, msg(N + 12).replace(mid(N + 12), 'tail0001'))
    expect((await editMessage(home, BOT, 'big', { id: 'tail0001', text: 'edited tail' }, reader)).text).toBe('edited tail')
  })
})

describe('small threads: same results as the whole read', () => {
  test('listThreads gives the same title / lastTs / count as folding the whole thread', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'thread-list-'))
    try {
      mkdirSync(join(dir, 'channels', BOT, 'web', 'threads'), { recursive: true })
      const w = (id: string, ...l: string[]) => writeFileSync(threadPath(dir, BOT, id), l.length ? `${l.join('\n')}\n` : '')
      const line = (id: string, direction: 'in' | 'out', n: number, text: string) => JSON.stringify({ direction, text, ts: new Date(1_700_000_000_000 + n * 1000).toISOString(), id })
      w('plain', line('a1', 'in', 0, 'First  words\nhere'), line('a2', 'out', 1, 'ok'))
      w('empty')
      w('edited', line('b1', 'in', 2, 'old'), line('b2', 'out', 3, 'x'), JSON.stringify({ kind: 'edit', target: 'b1', text: 'brand new', previousText: 'old', ts: '2026-01-02T00:00:00.000Z' }))
      w('firstdeleted', line('c1', 'in', 4, 'gone'), line('c2', 'out', 5, 'stays'), line('c3', 'in', 6, 'last one'), JSON.stringify({ kind: 'delete', target: 'c1', ts: '2026-01-02T00:00:00.000Z', text: '' }), JSON.stringify({ kind: 'delete', target: 'c3', ts: '2026-01-02T00:00:00.000Z', text: '' }))
      w('blankfirst', line('d1', 'out', 7, '   '), line('d2', 'in', 8, 'L'.repeat(100)))
      appendFileSync(threadPath(dir, BOT, 'plain'), line('a3', 'in', 9, 'no newline'))
      const got = await listThreads(dir, BOT, new ThreadReader())
      for (const t of got) {
        const msgs = await readThread(dir, BOT, t.id, 0)
        const first = msgs.find(m => m.text.trim())
        const title = first ? first.text.trim().replace(/\s+/g, ' ') : '(empty)'
        expect(t.title).toBe(title.length > 48 ? `${title.slice(0, 47)}…` : title)
        expect(t.lastTs).toBe(msgs.at(-1)?.ts ?? null)
        expect(t.count).toBe(msgs.length)
      }
      expect(got.map(t => t.id).sort()).toEqual(['blankfirst', 'edited', 'empty', 'firstdeleted', 'plain'])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  test('listThreads on the big thread reads under 1 MB once warm', async () => {
    cold()
    const t = (await listThreads(home, BOT, reader)).find(x => x.id === 'big')!
    const msgs = await readThread(home, BOT, 'big', 0)
    expect(t.count).toBe(msgs.length)
    expect(t.lastTs).toBe(msgs.at(-1)!.ts)
    expect(t.title).toBe('new words'.length > 48 ? '' : 'new words')
    expect(counter.bytes).toBeLessThan(oneMB)
  })

  test('ReactionError is still the error type', () => {
    expect(new ReactionError('x', 404).status).toBe(404)
    const _m: ChatMessage | undefined = undefined
    expect(_m).toBeUndefined()
  })
})
