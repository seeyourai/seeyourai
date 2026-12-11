// The Telegram log our channel keeps for agents off Claude Code (src/lib/channels/telegram-log.ts),
// and how the Chat timeline route reads it instead of a transcript.

import { afterEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { logTelegramLine, readTelegramLog, telegramLogPath, MAX_LOG_BYTES } from '../src/lib/channels/telegram-log.ts'
import { mkdtempSync } from './tmp'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 'syai-tglog-')); dirs.push(d); return d }

const T = (min: number) => new Date(Date.parse('2026-12-04T15:00:00Z') + min * 60_000).toISOString()

describe('telegram chat log reader', () => {
  test('items come out oldest first, named by person, the operator chat marked, files as attachments', () => {
    const d = fresh()
    logTelegramLine(d, { ts: T(2), dir: 'out', kind: 'reply', chat: '5550001', id: 9, text: 'on it' })
    logTelegramLine(d, { ts: T(1), dir: 'in', chat: '5550001', id: 8, name: 'alex', text: 'can you check the garden?', files: ['/tmp/demo/photo.jpg'] })
    logTelegramLine(d, { ts: T(3), dir: 'out', kind: 'react', chat: '5550001', id: 8, text: '👍' })
    logTelegramLine(d, { ts: T(4), dir: 'in', chat: '5550002', name: 'sam', text: 'other chat' })
    const items = readTelegramLog(d, { operatorChatId: '5550001' })
    expect(items.map(i => [i.direction, i.from ?? i.to ?? null, i.text, i.operator ?? false])).toEqual([
      ['in', 'alex', 'can you check the garden?', true],
      ['out', 'alex', 'on it', true],
      ['out', 'alex', 'reacted 👍', true],
      ['in', 'sam', 'other chat', false],
    ])
    expect(items[0]!.source).toBe('telegram')
    expect(items[0]!.paths).toEqual(['/tmp/demo/photo.jpg'])
    expect(items[0]!.files).toEqual(['photo.jpg'])
    expect('chat' in items[0]!).toBe(false)
    expect(new Set(items.map(i => i.key)).size).toBe(4)
  })

  test('no file, a damaged line and a relative file path are all harmless; limit keeps the newest', () => {
    const d = fresh()
    expect(readTelegramLog(d)).toEqual([])
    logTelegramLine(d, { ts: T(1), dir: 'in', chat: '1', name: 'alex', text: 'one', files: ['relative/x.png'] })
    appendFileSync(telegramLogPath(d), '{not json\n')
    logTelegramLine(d, { ts: T(2), dir: 'in', chat: '1', name: 'alex', text: 'two' })
    const all = readTelegramLog(d)
    expect(all.map(i => i.text)).toEqual(['one', 'two'])
    expect(all[0]!.paths).toBeUndefined()
    expect(readTelegramLog(d, { limit: 1 }).map(i => i.text)).toEqual(['two'])
  })

  test('the log is cut to its newest half when it grows past the cap', () => {
    const d = fresh()
    mkdirSync(d, { recursive: true })
    const line = JSON.stringify({ ts: T(1), dir: 'in', chat: '1', name: 'alex', text: 'x'.repeat(1000) }) + '\n'
    writeFileSync(telegramLogPath(d), line.repeat(Math.ceil(MAX_LOG_BYTES / line.length) + 5))
    logTelegramLine(d, { ts: T(9), dir: 'in', chat: '1', name: 'alex', text: 'newest' })
    const items = readTelegramLog(d, { limit: 5000 })
    expect(items.length).toBeLessThan(1100)
    expect(items.at(-1)!.text).toBe('newest')
  })
})
