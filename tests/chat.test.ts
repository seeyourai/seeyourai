// Tests for the web-chat thread store (src/chat/store.ts) — the shared core
// behind the dashboard's Talk tab and channels/web/server.ts.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendMessage, createThread, listThreads, migrateLegacy, readThread, sanitizeId, threadPath, threadsDir } from '../src/chat/store.ts'
import { waitForReply, replyAfter } from '../src/chat/wait.ts'
import { MAX_WAIT_MS } from '../src/lib/core/hold-timeout.ts'
import { mkdtemp } from './tmp'

let home: string
const BOT = 'tbot'

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-chat-'))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

describe('chat thread store', () => {
  test('appendMessage writes a thread file that readThread reads back in order', async () => {
    await appendMessage(home, BOT, 'main', 'in', 'hello')
    await appendMessage(home, BOT, 'main', 'out', 'hi there')
    const msgs = await readThread(home, BOT, 'main')
    expect(msgs.map(m => [m.direction, m.text])).toEqual([
      ['in', 'hello'],
      ['out', 'hi there'],
    ])
    expect(msgs[0]!.id).toBeTruthy()
    expect(msgs[0]!.ts).toBeTruthy()
  })

  test('threads are isolated from each other', async () => {
    await appendMessage(home, BOT, 'main', 'in', 'in main')
    await appendMessage(home, BOT, 'topic-2', 'in', 'in topic-2')
    expect((await readThread(home, BOT, 'main')).map(m => m.text)).toEqual(['in main'])
    expect((await readThread(home, BOT, 'topic-2')).map(m => m.text)).toEqual(['in topic-2'])
  })

  test('listThreads returns title (from first msg), count, lastTs; sorted most-recent first', async () => {
    await appendMessage(home, BOT, 'older', 'in', 'older thread first message')
    await new Promise(r => setTimeout(r, 5))
    await appendMessage(home, BOT, 'newer', 'in', 'newer thread hello')
    const threads = await listThreads(home, BOT)
    expect(threads.map(t => t.id)).toEqual(['newer', 'older']) // most-recent first
    const older = threads.find(t => t.id === 'older')!
    expect(older.title).toBe('older thread first message')
    expect(older.count).toBe(1)
    expect(older.lastTs).toBeTruthy()
  })

  test('createThread makes an empty, listable thread', async () => {
    const t = await createThread(home, BOT, 'planning')
    expect(t.id).toBe('planning')
    expect(t.count).toBe(0)
    const threads = await listThreads(home, BOT)
    expect(threads.map(t => t.id)).toContain('planning')
    expect(threads.find(t => t.id === 'planning')!.title).toBe('(empty)')
  })

  test('migrateLegacy folds a pre-threads conversation.jsonl into the main thread', async () => {
    const webDir = join(home, 'channels', BOT, 'web')
    await mkdir(webDir, { recursive: true })
    const legacyLine = JSON.stringify({ direction: 'in', text: 'from the old world', ts: '2026-01-01T00:00:00Z', id: 'a1' })
    await writeFile(join(webDir, 'conversation.jsonl'), legacyLine + '\n')

    await migrateLegacy(home, BOT)

    const migrated = await readFile(threadPath(home, BOT, 'main'), 'utf8')
    expect(migrated).toContain('from the old world')
    // legacy file is gone (moved, not copied)
    expect(await Bun.file(join(webDir, 'conversation.jsonl')).exists()).toBe(false)
    // and it's readable as the main thread
    expect((await readThread(home, BOT, 'main')).map(m => m.text)).toEqual(['from the old world'])
  })

  test('migrateLegacy is a no-op once a main thread exists (no clobber)', async () => {
    await appendMessage(home, BOT, 'main', 'in', 'already here')
    const webDir = join(home, 'channels', BOT, 'web')
    await writeFile(join(webDir, 'conversation.jsonl'), JSON.stringify({ direction: 'in', text: 'should NOT overwrite', ts: 't', id: 'x' }) + '\n')
    await migrateLegacy(home, BOT)
    expect((await readThread(home, BOT, 'main')).map(m => m.text)).toEqual(['already here'])
  })

  test('sanitizeId strips path-unsafe characters and never yields empty', () => {
    expect(sanitizeId('../../etc/passwd')).toBe('etcpasswd')
    expect(sanitizeId('a b/c')).toBe('abc')
    expect(sanitizeId('ok-thread_1')).toBe('ok-thread_1')
    expect(sanitizeId('')).toBe('main')
    expect(sanitizeId('/////')).toBe('main')
  })

  test('threadPath stays inside the threads dir even for a hostile id', () => {
    const p = threadPath(home, BOT, '../escape')
    expect(p.startsWith(threadsDir(home, BOT))).toBe(true)
  })
})

// --- Long-poll: holding a read open until the bot answers --------------------
//
// Why this exists at all: React Native removes its JS-timer frame callback when
// an Android app is backgrounded, so the phone's old 1.5s poll silently parks
// the moment you leave the app — and a notification that never fires is
// indistinguishable from a bot that is merely slow. Moving the waiting to the
// host means the phone keeps one request in flight instead of a timer.
describe('waitForReply (chat long-poll)', () => {
  test('returns immediately when there is already an answer to the anchor', async () => {
    const mine = await appendMessage(home, BOT, 'main', 'in', 'what is up')
    await appendMessage(home, BOT, 'main', 'out', 'not much')
    let slept = 0
    const msgs = await waitForReply(home, BOT, 'main', {
      after: mine.id,
      waitMs: 30_000,
      sleep: async ms => { slept += ms },
    })
    expect(slept).toBe(0)
    expect(replyAfter(msgs, mine.id)?.text).toBe('not much')
  })

  test('waits, then returns as soon as the answer is appended', async () => {
    const mine = await appendMessage(home, BOT, 'main', 'in', 'still there?')
    let ticks = 0
    const msgs = await waitForReply(home, BOT, 'main', {
      after: mine.id,
      waitMs: 30_000,
      pollMs: 50,
      sleep: async () => {
        // The bot answers on the third look, mid-wait — the case the whole
        // feature exists for.
        if (++ticks === 3) await appendMessage(home, BOT, 'main', 'out', 'here')
      },
    })
    expect(ticks).toBe(3)
    expect(replyAfter(msgs, mine.id)?.text).toBe('here')
  })

  test('a deadline is not an error — it returns what is there and the client asks again', async () => {
    const mine = await appendMessage(home, BOT, 'main', 'in', 'hello?')
    let clock = 0
    const msgs = await waitForReply(home, BOT, 'main', {
      after: mine.id,
      waitMs: 1_000,
      pollMs: 400,
      now: () => clock,
      sleep: async ms => { clock += ms },
    })
    expect(replyAfter(msgs, mine.id)).toBeNull()
    expect(msgs).toHaveLength(1)
  })

  test('no anchor or no budget is a plain immediate read — what old clients get', async () => {
    await appendMessage(home, BOT, 'main', 'in', 'one')
    let slept = 0
    const sleep = async (ms: number) => { slept += ms }
    expect(await waitForReply(home, BOT, 'main', { waitMs: 30_000, sleep })).toHaveLength(1)
    expect(await waitForReply(home, BOT, 'main', { after: 'nope', waitMs: 0, sleep })).toHaveLength(1)
    expect(slept).toBe(0)
  })

  test('an unknown anchor keeps waiting rather than reporting an answer', async () => {
    // The read can race the append: our own line is not visible yet. Answering
    // "no reply" is right; answering with someone else's line would be a lie.
    await appendMessage(home, BOT, 'main', 'out', 'an older answer')
    let clock = 0
    const msgs = await waitForReply(home, BOT, 'main', {
      after: 'deadbeef',
      waitMs: 800,
      pollMs: 400,
      now: () => clock,
      sleep: async ms => { clock += ms },
    })
    expect(replyAfter(msgs, 'deadbeef')).toBeNull()
  })

  test('waitMs is clamped, so a client cannot pin a connection open forever', async () => {
    const mine = await appendMessage(home, BOT, 'main', 'in', 'hi')
    let clock = 0
    await waitForReply(home, BOT, 'main', {
      after: mine.id,
      waitMs: 10 * 60_000,
      pollMs: 10_000,
      now: () => clock,
      sleep: async ms => { clock += ms },
    })
    expect(clock).toBeLessThanOrEqual(MAX_WAIT_MS)
  })

  test('replyAfter takes the first bot line after the anchor, ignoring later ones', () => {
    const msgs = [
      { direction: 'out' as const, text: 'before', ts: '1', id: 'a' },
      { direction: 'in' as const, text: 'mine', ts: '2', id: 'b' },
      { direction: 'in' as const, text: 'also mine', ts: '3', id: 'c' },
      { direction: 'out' as const, text: 'the answer', ts: '4', id: 'd' },
      { direction: 'out' as const, text: 'a follow-up', ts: '5', id: 'e' },
    ]
    expect(replyAfter(msgs, 'b')?.text).toBe('the answer')
    expect(replyAfter(msgs, 'e')).toBeNull()
    expect(replyAfter(msgs, '')).toBeNull()
  })

  test('an empty bot line is not an answer', () => {
    const msgs = [
      { direction: 'in' as const, text: 'mine', ts: '1', id: 'a' },
      { direction: 'out' as const, text: '   ', ts: '2', id: 'b' },
      { direction: 'out' as const, text: 'real', ts: '3', id: 'c' },
    ]
    expect(replyAfter(msgs, 'a')?.text).toBe('real')
  })
})
