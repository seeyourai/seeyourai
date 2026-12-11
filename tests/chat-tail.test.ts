// The live chat reads only the end of a thread: on open the newest page, later from the oldest
// message the page was sent. A long thread costs what is shown, not the whole file.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendMessage, deleteMessage, readThread, readThreadTail, threadPath } from '../src/commands/chat.ts'
import { chatWebSocketHandler, makeChatSocketData } from '../src/commands/chat-ws.ts'
import { FIRST_LOOK } from '../src/lib/channels/chat-page.ts'
import { Changes } from './wait.ts'
import { mkdtemp } from './tmp'

const BOT = 'helperbot'
const N = 300
let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'syai-chat-tail-'))
  // Long enough that the newest page is a small part of the file (each line ~500 bytes). One real
  // append gives the record's shape; the rest are written in one go (fast on a busy machine).
  await appendMessage(home, BOT, 'voice', 'in', 'message 0')
  const file = threadPath(home, BOT, 'voice')
  const first = JSON.parse((await readFile(file, 'utf8')).trim())
  const lines: string[] = []
  for (let i = 1; i < N; i++) {
    const id = first.id.slice(0, -6) + String(i).padStart(6, '0')
    lines.push(JSON.stringify({ ...first, id, direction: i % 2 ? 'out' : 'in', text: `message ${i} ${'demo text '.repeat(40)}` }))
  }
  await appendFile(file, `${lines.join('\n')}\n`)
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

describe('readThreadTail', () => {
  test('the newest messages, without reading the whole thread', async () => {
    const all = await readThread(home, BOT, 'voice', 0)
    const tail = await readThreadTail(home, BOT, 'voice', { newest: 20 })
    expect(tail.length).toBeGreaterThan(20)
    expect(tail.length).toBeLessThan(N)
    expect(tail.map(m => m.id)).toEqual(all.slice(-tail.length).map(m => m.id))
  })
  test('reaches back to every anchor; an unknown one reads it all', async () => {
    const all = await readThread(home, BOT, 'voice', 0)
    const tail = await readThreadTail(home, BOT, 'voice', { newest: 5, anchors: [all[10]!.id] })
    expect(tail.some(m => m.id === all[10]!.id)).toBe(true)
    expect((await readThreadTail(home, BOT, 'voice', { newest: 5, anchors: ['m-nowhere'] })).length).toBe(N)
  })
})

describe('the chat socket on a long thread', () => {
  type Fake = { data: ReturnType<typeof makeChatSocketData>; sent: any[]; send: (s: string) => void }
  test('sends the newest page on open, then only what changes', async () => {
    const changes = new Changes()
    const handler = chatWebSocketHandler()
    const ws: Fake = { data: makeChatSocketData(BOT, 'voice', home), sent: [], send(s: string) { ws.sent.push(JSON.parse(s)); changes.ping() } }
    await handler.open(ws as never)
    try {
      const all = await readThread(home, BOT, 'voice', 0)
      const opened = ws.sent.filter(f => f.type === 'message').map(f => f.message.id)
      expect(opened).toEqual(all.slice(-FIRST_LOOK).map(m => m.id))
      ws.sent.length = 0
      const next = await appendMessage(home, BOT, 'voice', 'out', 'a new answer')
      await deleteMessage(home, BOT, 'voice', { id: all.at(-2)!.id })
      await changes.until(() => ws.sent.some(f => f.type === 'delete'), 'the delete on the socket')
      await changes.until(() => ws.sent.some(f => f.type === 'message'), 'the new message on the socket')
      expect(ws.sent.filter(f => f.type === 'message').map(f => f.message.id)).toEqual([next.id])
      expect(ws.sent.filter(f => f.type === 'delete').map(f => f.id)).toEqual([all.at(-2)!.id])
    } finally {
      handler.close(ws as never)
    }
  })
})

describe('listThreads', () => {
  test('a thread read once is not read again until it changes, and the change shows at once', async () => {
    const { listThreads } = await import('../src/commands/chat.ts')
    const first = await listThreads(home, BOT)
    expect(first).toMatchObject([{ id: 'voice', count: N }])
    expect(await listThreads(home, BOT)).toEqual(first)
    await appendMessage(home, BOT, 'voice', 'in', 'one more')
    expect((await listThreads(home, BOT))[0]).toMatchObject({ id: 'voice', count: N + 1 })
  })
})
