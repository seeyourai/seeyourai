// Reply to a message in the web chat: the pure rules (lib/channels/chat-reply), the store and
// routes (commands/chat.ts + the dashboard), the remote proxy, and the web channel server run
// for real over stdio (what the bot is told, and its `reply_to`).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isReplyTo, replyNote, replyNoteFor, replySnippet, validReplyTo } from '../src/lib/channels/chat-reply.ts'
import { appendMessage, readThread, threadPath } from '../src/commands/chat.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { findPeer, type RemotePeer } from '../src/lib/channels/remote-bots.ts'
import { createRemoteChatProxy } from '../src/lib/channels/remote-chat-proxy.ts'
import { startChannelServer } from './channel-server.ts'
import { mkdtemp } from './tmp'

let home = ''
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'chat-reply-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

// ---------------------------------------------------------------- the rules

describe('replySnippet', () => {
  test('one line, trimmed, cut at ~120 characters with an ellipsis', () => {
    expect(replySnippet('  hello\n\n  there   friend ')).toBe('hello there friend')
    const long = replySnippet('x'.repeat(300))
    expect(long.length).toBe(120)
    expect(long.endsWith('…')).toBe(true)
    expect(replySnippet('short')).toBe('short')
  })
  test('a shared picture or file is named, its path never shown', () => {
    expect(replySnippet('[attached image: /home/demo/a.jpg]')).toBe('[picture]')
    expect(replySnippet('look\n[attached file: /home/demo/r.pdf | r.pdf | 20 bytes]')).toBe('look [file]')
  })
  test('nothing in, nothing out', () => {
    expect(replySnippet(undefined)).toBe('')
    expect(replySnippet(42)).toBe('42')
  })
})

describe('validReplyTo', () => {
  const thread = [{ id: 'a1', direction: 'in' as const, text: 'q' }, { id: 'b2', direction: 'out' as const, text: 'a' }]
  test('a message that is in the thread', () => {
    expect(validReplyTo('b2', thread)).toBe('b2')
  })
  test('anything else is dropped: unknown id, bad shape, not a string', () => {
    expect(validReplyTo('zz99', thread)).toBeUndefined()
    expect(validReplyTo('../x', thread)).toBeUndefined()
    expect(validReplyTo('a'.repeat(65), thread)).toBeUndefined()
    expect(validReplyTo(7, thread)).toBeUndefined()
    expect(validReplyTo(undefined, thread)).toBeUndefined()
    expect(validReplyTo('', thread)).toBeUndefined()
  })
  test('a line with no direction (a reaction) is not a message to answer', () => {
    expect(validReplyTo('r1', [{ id: 'r1' } as never])).toBeUndefined()
  })
  test('isReplyTo is the id shape only', () => {
    expect(isReplyTo('ab12-cd_3')).toBe(true)
    expect(isReplyTo('a b')).toBe(false)
  })
})

describe('what the bot is told', () => {
  test('names who wrote it and quotes the start, with no straight double quotes inside', () => {
    expect(replyNote({ direction: 'out', text: 'It is "sunny" today' })).toBe(`[replying to your earlier message: "It is 'sunny' today"]`)
    expect(replyNote({ direction: 'in', text: 'what about rain?' })).toBe('[replying to their own earlier message: "what about rain?"]')
  })
  test('cut at ~120 characters', () => {
    const note = replyNote({ direction: 'out', text: 'y'.repeat(500) })
    expect(note).toBe(`[replying to your earlier message: "${'y'.repeat(119)}…"]`)
  })
  test('replyNoteFor: the line plus a newline for a reply; nothing for a plain message or a missing target', () => {
    const recs = [{ id: 'a1', direction: 'out', text: 'Shall I book it?' }, { id: 'r1', kind: 'reaction', target: 'a1' }]
    expect(replyNoteFor(recs, { replyTo: 'a1' })).toBe('[replying to your earlier message: "Shall I book it?"]\n')
    expect(replyNoteFor(recs, {})).toBe('')
    expect(replyNoteFor(recs, { replyTo: 'nope' })).toBe('')
    expect(replyNoteFor(recs, { replyTo: 'r1' })).toBe('')
    expect(replyNoteFor(recs, { replyTo: { evil: 1 } })).toBe('')
  })
})

// ---------------------------------------------------------------- the store

describe('appendMessage with replyTo', () => {
  test('stored on the line when it names a message in the thread', async () => {
    const q = await appendMessage(home, 'helperbot', 'voice', 'out', 'Shall I book it?')
    const a = await appendMessage(home, 'helperbot', 'voice', 'in', 'yes', undefined, undefined, q.id)
    expect(a.replyTo).toBe(q.id)
    const read = await readThread(home, 'helperbot', 'voice')
    expect(read.map(m => m.replyTo)).toEqual([undefined, q.id])
  })
  test('dropped without an error when the id is unknown, malformed or in another thread', async () => {
    const other = await appendMessage(home, 'helperbot', 'other', 'out', 'elsewhere')
    await appendMessage(home, 'helperbot', 'voice', 'out', 'here')
    for (const bad of ['ffff0000', '../../etc', other.id, 12, {}, '']) {
      const m = await appendMessage(home, 'helperbot', 'voice', 'in', 'x', undefined, undefined, bad)
      expect('replyTo' in m).toBe(false)
    }
  })
})

// ---------------------------------------------------------------- the routes

describe('POST …/send and …/attach with replyTo', () => {
  const setup = async () => {
    const botDir = join(home, 'checkouts', 'helperbot')
    await mkdir(botDir, { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\n`)
    return webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
  }
  const send = (body: unknown) =>
    new Request('http://h/api/chat/helperbot/threads/voice/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  test('send: the answer line carries replyTo; the thread read shows it', async () => {
    const web = await setup()
    const q = await appendMessage(home, 'helperbot', 'voice', 'out', 'Shall I book it?')
    const r = (await web(send({ text: 'yes please', replyTo: q.id })))!
    expect(r.status).toBe(200)
    const { id } = (await r.json()) as { id: string }
    const read = (await (await web(new Request('http://h/api/chat/helperbot/threads/voice')))!.json()) as { messages: { id: string; replyTo?: string }[] }
    expect(read.messages.find(m => m.id === id)?.replyTo).toBe(q.id)
  })
  test('send: an unknown or malformed replyTo still sends the message, without the field', async () => {
    const web = await setup()
    await appendMessage(home, 'helperbot', 'voice', 'out', 'hello')
    for (const replyTo of ['ffff0000', 'a b c', 5, null]) {
      expect((await web(send({ text: 'hi', replyTo })))!.status).toBe(200)
    }
    const lines = (await readFile(threadPath(home, 'helperbot', 'voice'), 'utf8')).trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>)
    expect(lines.length).toBe(5)
    expect(lines.some(l => 'replyTo' in l)).toBe(false)
  })
  test('attach: a multipart replyTo part is kept the same way', async () => {
    const web = await setup()
    const q = await appendMessage(home, 'helperbot', 'voice', 'out', 'Send me a picture')
    const form = new FormData()
    form.append('file', new File([new Uint8Array([137, 80, 78, 71])], 'pic.png', { type: 'image/png' }))
    form.append('text', 'here')
    form.append('replyTo', q.id)
    const r = (await web(new Request('http://h/api/chat/helperbot/threads/voice/attach', { method: 'POST', body: form })))!
    expect(r.status).toBe(200)
    expect((await readThread(home, 'helperbot', 'voice')).at(-1)!.replyTo).toBe(q.id)
  })
})

// ---------------------------------------------------------------- the remote proxy

needs('listen').describe('remote proxy: …/send with replyTo', () => {
  const servers: { stop: (f?: boolean) => void }[] = []
  afterEach(() => { for (const s of servers.splice(0)) s.stop(true) })
  const start = () => {
    const seen: { path: string; body: string }[] = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        const url = new URL(req.url)
        seen.push({ path: url.pathname, body: await req.text() })
        return Response.json({ ok: true, id: 'abc12345', thread: 'voice' })
      },
    })
    servers.push(server)
    const peer: RemotePeer = { name: 'otherhost', ip: '127.0.0.1', port: server.port as number, reachable: true, bots: [{ name: 'helperbot', status: 'RUNNING' }] }
    const proxy = createRemoteChatProxy({ resolvePeer: async h => findPeer(h, [peer]) })
    const ADDR = { bot: 'helperbot', host: 'otherhost', address: 'helperbot@otherhost' }
    const call = (body: unknown) => {
      const rest = 'threads/voice/send'
      const url = new URL(`http://this-host/api/chat/helperbot%40otherhost/${rest}`)
      return proxy.handle(new Request(url.href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), url, ADDR, rest)
    }
    return { seen, call }
  }

  test('a well-formed replyTo crosses; nothing else extra does', async () => {
    const p = start()
    expect((await p.call({ text: 'yes', replyTo: 'a1b2c3d4', extra: 'smuggled' })).status).toBe(200)
    expect(JSON.parse(p.seen[0]!.body)).toEqual({ text: 'yes', replyTo: 'a1b2c3d4' })
  })
  test('a malformed replyTo is dropped before the peer sees it; the message still goes', async () => {
    const p = start()
    for (const replyTo of ['../x', 'a b', 9, { id: 1 }]) expect((await p.call({ text: 'yes', replyTo })).status).toBe(200)
    expect(p.seen.map(s => JSON.parse(s.body))).toEqual(Array(4).fill({ text: 'yes' }))
  })
})

// ---------------------------------------------------------------- the web channel

describe('web channel server, run for real (stdio MCP)', () => {
  test('a person\'s reply reaches the bot with the quoted line; the `reply` tool takes `reply_to`', async () => {
    const BOT = 'helperbot'
    const q = await appendMessage(home, BOT, 'voice', 'out', 'Shall I book the 7pm table?')
    // Everything so far counts as delivered.
    await writeFile(join(home, 'channels', BOT, 'web', '.server-state.json'), JSON.stringify({ processed: { voice: 1 } }))
    const s = startChannelServer('channels/web/server.ts', { BOT_NAME: BOT, SEEYOURAI_HOME: home })
    try {
      await s.handshake()
      const tools = (await s.call('tools/list')) as { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] }
      expect(Object.keys(tools.tools.find(t => t.name === 'reply')!.inputSchema.properties)).toContain('reply_to')
      const tool = (args: object) => s.call('tools/call', { name: 'reply', arguments: args }) as Promise<{ isError?: boolean; content: { text: string }[] }>

      // person -> bot
      const a = await appendMessage(home, BOT, 'voice', 'in', 'yes please', undefined, undefined, q.id)
      const notes = () => s.delivered() as { content: string; meta: Record<string, string> }[]
      await s.until(() => notes().length >= 1, 'the reply')
      expect(notes()[0]!.content).toBe('[replying to your earlier message: "Shall I book the 7pm table?"]\nyes please')
      expect(notes()[0]!.meta).toMatchObject({ id: a.id, thread: 'voice', reply_to: q.id })

      // a plain message has no quote and no attribute
      await appendMessage(home, BOT, 'voice', 'in', 'thanks')
      await s.until(() => notes().length >= 2, 'the plain message')
      expect(notes()[1]!.content).toBe('thanks')
      expect(notes()[1]!.meta.reply_to).toBeUndefined()

      // a reply whose target is not in the thread: delivered as a plain message
      await appendMessage(home, BOT, 'voice', 'in', 'what about this', undefined, undefined, 'ffff0000')
      await s.until(() => notes().length >= 3, 'the unknown-target message')
      expect(notes()[2]!.content).toBe('what about this')

      // bot -> person
      const ok = await tool({ thread: 'voice', text: 'Booked.', reply_to: a.id })
      expect(ok.isError).toBeUndefined()
      const bad = await tool({ thread: 'voice', text: 'Also, rain later.', reply_to: 'ffff0000' })
      expect(bad.isError).toBeUndefined()
      expect(bad.content[0]!.text).toContain('reply_to ignored')
      const lines = await readThread(home, BOT, 'voice')
      expect(lines.find(m => m.text === 'Booked.')!.replyTo).toBe(a.id)
      expect('replyTo' in lines.find(m => m.text === 'Also, rain later.')!).toBe(false)
    } finally {
      await s.stop()
    }
  })
})
