// Emoji reactions in the web chat: the fold (lib/channels/chat-reactions), the store and
// route (commands/chat.ts + the dashboard), every thread READER staying safe
// with reaction lines in the file, the live socket, the remote proxy, the page
// SDK's capability gate, and the web channel delivering a human's 👍 to the bot
// (run for real over stdio — no ports).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DOUBLE_TAP_MS, foldMessages, foldThread, hasReaction, isDoubleTap, isMessageLine, isReactionEmoji, isReactionLine, reactionLine,
  reactionsSig, REACTION_PICKER, toggledReactions, withReactions, type ReactionSummary,
} from '../src/lib/channels/chat-reactions.ts'
import {
  appendMessage, appendReaction, listThreads, ReactionError, readThread, replyAfter, threadPath, waitForReply, type ChatMessage,
} from '../src/commands/chat.ts'
import { framesFor, makeRemoteChatSocketData, remoteChatWebSocketHandler } from '../src/commands/chat-ws.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { gatherActivity } from '../src/commands/activity.ts'
import { findPeer, type RemotePeer } from '../src/lib/channels/remote-bots.ts'
import { createRemoteChatProxy } from '../src/lib/channels/remote-chat-proxy.ts'
import { createPageSDK } from '../packages/talk-sdk/src/browser/sdk.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { fakeClock, fakeMic, fakeSpeech, fakeTransport } from './talk-sdk-fakes.ts'
import * as channel from '../channels/web/reactions.ts'
import { splitCode } from '../src/ui/chat-code.ts'

const TS = '2026-01-01T00:00:00.000Z'
const msg = (id: string, direction: 'in' | 'out', text = id): ChatMessage => ({ id, direction, text, ts: TS })
const R = (target: string, emoji: string, by: 'human' | 'bot', remove = false) => reactionLine(target, emoji, by, remove, TS)

let home = ''
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'chat-reactions-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

async function writeThread(bot: string, tid: string, recs: unknown[]): Promise<void> {
  const p = threadPath(home, bot, tid)
  await mkdir(join(p, '..'), { recursive: true })
  await writeFile(p, recs.map(r => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n')
}

// ---------------------------------------------------------------- the fold

describe('foldThread', () => {
  test('reactions land on their target and never come back as lines', () => {
    const out = foldThread([msg('a', 'in', 'hi'), msg('b', 'out', 'hello'), R('b', '👍', 'human'), R('a', '❤️', 'bot')])
    expect(out.map(m => m.id)).toEqual(['a', 'b'])
    expect(out[1]!.reactions).toEqual([{ emoji: '👍', by: ['human'] }])
    expect(out[0]!.reactions).toEqual([{ emoji: '❤️', by: ['bot'] }])
  })
  test('tapping again toggles it off (last line wins); a message with nothing on has no `reactions`', () => {
    const out = foldThread([msg('b', 'out'), R('b', '👍', 'human'), R('b', '👍', 'human', true)])
    expect(out[0]!.reactions).toBeUndefined()
    const back = foldThread([msg('b', 'out'), R('b', '👍', 'human'), R('b', '👍', 'human', true), R('b', '👍', 'human')])
    expect(back[0]!.reactions).toEqual([{ emoji: '👍', by: ['human'] }])
  })
  test('aggregated per emoji, who has it on (human first), emoji in first-seen order', () => {
    const out = foldThread([msg('b', 'out'), R('b', '😂', 'bot'), R('b', '👍', 'bot'), R('b', '👍', 'human'), R('b', '😂', 'bot', true)])
    expect(out[0]!.reactions).toEqual([{ emoji: '👍', by: ['human', 'bot'] }])
  })
  test('one side taking theirs back leaves the other\'s', () => {
    const out = foldThread([msg('b', 'out'), R('b', '👍', 'bot'), R('b', '👍', 'human'), R('b', '👍', 'bot', true)])
    expect(out[0]!.reactions).toEqual([{ emoji: '👍', by: ['human'] }])
  })
  test('drops a reaction on a missing message, malformed reactions, unknown kinds and non-messages', () => {
    const out = foldThread([
      msg('a', 'in'),
      R('nope', '👍', 'human'),
      { kind: 'reaction', target: 'a', emoji: 'not an emoji', by: 'human', ts: TS },
      { kind: 'reaction', target: 'a', emoji: '👍', by: 'someone-else', ts: TS },
      { kind: 'poll', direction: 'out', text: 'a later kind', id: 'p1', ts: TS },
      { text: 'no direction', id: 'x', ts: TS },
      null, 42, 'str', [msg('z', 'in')],
    ])
    expect(out.map(m => m.id)).toEqual(['a'])
    expect(out[0]!.reactions).toBeUndefined()
  })
  test('the lines in the file are the truth, not a `reactions` a line already carries', () => {
    const forged = { ...msg('a', 'out'), reactions: [{ emoji: '👍', by: ['human'] }] }
    expect(foldThread([forged])[0]!.reactions).toBeUndefined()
  })
  test('does not mutate its input', () => {
    const m = msg('a', 'out')
    foldThread([m, R('a', '👍', 'human')])
    expect(m.reactions).toBeUndefined()
  })
})

describe('foldMessages (lines from a peer that may or may not have folded)', () => {
  test('already folded: kept as is', () => {
    const folded = [{ ...msg('a', 'out'), reactions: [{ emoji: '👍', by: ['bot'] as ('human' | 'bot')[] }] }]
    expect(foldMessages(folded)).toEqual(folded)
  })
  test('raw reaction lines from an older peer: folded, never returned as lines', () => {
    const out = foldMessages([msg('a', 'out'), R('a', '👍', 'bot')])
    expect(out).toEqual([{ ...msg('a', 'out'), reactions: [{ emoji: '👍', by: ['bot'] }] }])
  })
})

describe('the reaction line shape (what an OLD reader sees)', () => {
  test('no direction, no id, empty text', () => {
    const l = R('a', '👍', 'human') as unknown as Record<string, unknown>
    expect(l.direction).toBeUndefined()
    expect(l.id).toBeUndefined()
    expect(l.text).toBe('')
    expect(isMessageLine(l)).toBe(false)
    expect(isReactionLine(l)).toBe(true)
    // The pre-reactions dashboard ingest: `msgs.filter(m => m && m.id && …)`.
    expect([l].filter(m => m && m.id)).toEqual([])
    // The pre-reactions titleFrom: `messages.find(m => m.text.trim())`.
    expect(() => [l].find(m => (m.text as string).trim())).not.toThrow()
  })
  test('the channel writes the same shape for the bot', () => {
    const l = channel.botReactionLine('a', '👍', false, TS)
    expect(l).toEqual(R('a', '👍', 'bot') as unknown as Record<string, unknown>)
    expect(channel.botReactionLine('a', '👍', true, TS)).toEqual(R('a', '👍', 'bot', true) as unknown as Record<string, unknown>)
  })
})

describe('emoji rule', () => {
  const good = [...REACTION_PICKER, '🔥', '👍🏽', '🇺🇸', '👨‍👩‍👧', '1️⃣', '❤']
  const bad = ['', 'a', 'ok', '👍 ', ' 👍', '<b>', '👍x', '1', '#', 'x'.repeat(3), '👍'.repeat(9), '‍', null, 5, {}]
  test('accepts single emoji, refuses text/markup/long runs', () => {
    for (const e of good) expect(isReactionEmoji(e)).toBe(true)
    for (const e of bad) expect(isReactionEmoji(e)).toBe(false)
  })
  test('the channel\'s copy of the rule agrees', () => {
    for (const e of [...good, ...bad]) expect(channel.isReactionEmoji(e)).toBe(isReactionEmoji(e))
  })
})

describe('helpers the UI uses', () => {
  test('toggledReactions adds/removes the human without touching the bot', () => {
    const rs: ReactionSummary[] = [{ emoji: '👍', by: ['bot'] }]
    expect(toggledReactions(rs, '👍', true)).toEqual([{ emoji: '👍', by: ['human', 'bot'] }])
    expect(toggledReactions([{ emoji: '👍', by: ['human', 'bot'] }], '👍', false)).toEqual([{ emoji: '👍', by: ['bot'] }])
    expect(toggledReactions([{ emoji: '👍', by: ['human'] }], '👍', false)).toEqual([])
    expect(toggledReactions(undefined, '❤️', true)).toEqual([{ emoji: '❤️', by: ['human'] }])
    expect(rs).toEqual([{ emoji: '👍', by: ['bot'] }]) // not mutated
  })
  test('withReactions replaces only what changed, and returns the SAME array when nothing did', () => {
    const lines = [msg('a', 'in'), msg('b', 'out')]
    const same = withReactions(lines, new Map([['a', undefined], ['zz', [{ emoji: '👍', by: ['human'] }]]]))
    expect(same).toBe(lines)
    const next = withReactions(lines, new Map([['b', [{ emoji: '👍', by: ['human'] }] as ReactionSummary[]]]))
    expect(next).not.toBe(lines)
    expect(next[0]).toBe(lines[0]!)
    expect(next[1]!.reactions).toEqual([{ emoji: '👍', by: ['human'] }])
    const cleared = withReactions(next, new Map([['b', []]]))
    expect(cleared[1]!.reactions).toBeUndefined()
  })
  test('isDoubleTap: a second tap within 300ms and a finger-width of the first; nothing else', () => {
    expect(DOUBLE_TAP_MS).toBe(300)
    const first = { t: 1000, x: 100, y: 100 }
    expect(isDoubleTap(null, first)).toBe(false) // one tap is never a reaction
    expect(isDoubleTap(first, { t: 1250, x: 110, y: 95 })).toBe(true)
    expect(isDoubleTap(first, { t: 1300, x: 100, y: 100 })).toBe(true)
    expect(isDoubleTap(first, { t: 1301, x: 100, y: 100 })).toBe(false) // too slow: two single taps
    expect(isDoubleTap(first, { t: 1100, x: 100, y: 140 })).toBe(false) // too far: a different spot / a scroll
    expect(isDoubleTap(first, { t: 900, x: 100, y: 100 })).toBe(false) // clock went backwards
  })
  test('hasReaction / reactionsSig', () => {
    const m = { reactions: [{ emoji: '👍', by: ['bot', 'human'] as ('human' | 'bot')[] }] }
    expect(hasReaction(m, '👍', 'human')).toBe(true)
    expect(hasReaction(m, '❤️', 'human')).toBe(false)
    expect(reactionsSig(m)).toBe(reactionsSig({ reactions: [{ emoji: '👍', by: ['human', 'bot'] }] }))
    expect(reactionsSig({})).toBe('')
  })
})

// ---------------------------------------------------------------- the store

describe('appendReaction', () => {
  test('toggles when `remove` is omitted; explicit remove/add are idempotent', async () => {
    const m = await appendMessage(home, 'weatherbot', 'voice', 'out', 'sunny')
    const on = await appendReaction(home, 'weatherbot', 'voice', { target: m.id, emoji: '👍', by: 'human' })
    expect(on).toMatchObject({ on: true, reactions: [{ emoji: '👍', by: ['human'] }] })
    const off = await appendReaction(home, 'weatherbot', 'voice', { target: m.id, emoji: '👍', by: 'human' })
    expect(off).toMatchObject({ on: false, reactions: [] })
    await appendReaction(home, 'weatherbot', 'voice', { target: m.id, emoji: '👍', by: 'human', remove: false })
    const still = await appendReaction(home, 'weatherbot', 'voice', { target: m.id, emoji: '👍', by: 'human', remove: false })
    expect(still.reactions).toEqual([{ emoji: '👍', by: ['human'] }])
    // Append-only: every call was one more line, the message line untouched.
    const raw = (await readFile(threadPath(home, 'weatherbot', 'voice'), 'utf8')).trim().split('\n')
    expect(raw.length).toBe(5)
    expect(JSON.parse(raw[0]!)).toEqual(m)
  })
  test('refuses a bad emoji, a bad id, and a message that is not in the thread', async () => {
    const m = await appendMessage(home, 'weatherbot', 'voice', 'out', 'sunny')
    const err = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ReactionError } throw new Error('expected a refusal') }
    expect((await err(appendReaction(home, 'weatherbot', 'voice', { target: m.id, emoji: 'lol', by: 'human' }))).status).toBe(400)
    expect((await err(appendReaction(home, 'weatherbot', 'voice', { target: '../x', emoji: '👍', by: 'human' }))).status).toBe(400)
    expect((await err(appendReaction(home, 'weatherbot', 'voice', { target: 'abcd1234', emoji: '👍', by: 'human' }))).status).toBe(404)
    expect((await err(appendReaction(home, 'weatherbot', 'main', { target: m.id, emoji: '👍', by: 'human' }))).status).toBe(404)
  })
})

// ---------------------------------------------------------------- every reader

describe('thread readers with reaction lines in the file', () => {
  const recs = () => [R('ghost', '👍', 'human'), msg('a', 'in', 'what is the weather'), msg('b', 'out', 'sunny'), R('b', '👍', 'human'), R('b', '✅', 'bot')]

  test('readThread: messages only, reactions folded; `limit` counts messages', async () => {
    await writeThread('weatherbot', 'voice', [...recs(), '{"partial', msg('c', 'in', 'thanks'), R('c', '🙏', 'bot')])
    const all = await readThread(home, 'weatherbot', 'voice', 0)
    expect(all.map(m => m.id)).toEqual(['a', 'b', 'c'])
    expect(all.every(m => m.direction === 'in' || m.direction === 'out')).toBe(true)
    expect(all[1]!.reactions).toEqual([{ emoji: '👍', by: ['human'] }, { emoji: '✅', by: ['bot'] }])
    const two = await readThread(home, 'weatherbot', 'voice', 2)
    expect(two.map(m => m.id)).toEqual(['b', 'c'])
    expect(two[1]!.reactions).toEqual([{ emoji: '🙏', by: ['bot'] }])
  })
  test('listThreads: a thread whose FIRST line is a reaction still lists, titled by its first message', async () => {
    await writeThread('weatherbot', 'voice', recs())
    const [t] = await listThreads(home, 'weatherbot')
    expect(t).toMatchObject({ id: 'voice', title: 'what is the weather', count: 2, lastTs: TS })
  })
  test('replyAfter / waitForReply: a bot REACTION after the question is not the answer', async () => {
    await writeThread('weatherbot', 'voice', [msg('a', 'in', 'q'), R('a', '👍', 'bot')])
    expect(replyAfter(await readThread(home, 'weatherbot', 'voice'), 'a')).toBeNull()
    const got = await waitForReply(home, 'weatherbot', 'voice', { after: 'a', waitMs: 50, pollMs: 50, sleep: async () => {} })
    expect(replyAfter(got, 'a')).toBeNull()
    await appendFile(threadPath(home, 'weatherbot', 'voice'), JSON.stringify(msg('b', 'out', 'answer')) + '\n')
    expect(replyAfter(await readThread(home, 'weatherbot', 'voice'), 'a')?.id).toBe('b')
  })
  test('activity timeline: one event per message, none for a reaction', async () => {
    const botDir = join(home, 'brains', 'weatherbot')
    await mkdir(botDir, { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'weatherbot.env'), `BOT_DIR=${botDir}\nBOT_CMD='claude'\n`)
    await writeThread('weatherbot', 'voice', recs())
    const a = await gatherActivity({ botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false })
    const chat = a.events.filter(e => e.kind === 'chat')
    expect(chat.length).toBe(2)
    expect(chat.every(e => /\S$/.test(e.text))).toBe(true) // no "weatherbot → " with nothing after it
  })
  test('the web channel\'s inbound filter (direction === "in") never picks up a reaction line', () => {
    const lines = recs().map(r => JSON.parse(JSON.stringify(r)) as { direction?: string })
    expect(lines.filter(r => r.direction === 'in').length).toBe(1)
  })
})

// ---------------------------------------------------------------- the live socket

describe('chat socket frames', () => {
  const parse = (fs: string[]) => fs.map(f => JSON.parse(f) as { type: string; id?: string; message?: ChatMessage; reactions?: ReactionSummary[] })
  test('history first, then a `reactions` frame only when an old message\'s reactions change', () => {
    const reacted = new Map<string, string>()
    let msgs = foldThread<ChatMessage>([msg('a', 'in'), msg('b', 'out')])
    let r = framesFor(msgs, 0, reacted)
    expect(parse(r.frames).map(f => [f.type, f.message?.id])).toEqual([['message', 'a'], ['message', 'b']])
    // Nothing changed: nothing sent.
    expect(framesFor(msgs, r.sent, reacted).frames).toEqual([])
    // A 👍 on b: one reactions frame, no message frame.
    msgs = foldThread<ChatMessage>([msg('a', 'in'), msg('b', 'out'), R('b', '👍', 'human')])
    r = framesFor(msgs, r.sent, reacted)
    expect(parse(r.frames)).toEqual([{ type: 'reactions', id: 'b', reactions: [{ emoji: '👍', by: ['human'] }] }])
    // Taken back: an empty list, so the page clears the chip.
    msgs = foldThread<ChatMessage>([msg('a', 'in'), msg('b', 'out'), R('b', '👍', 'human'), R('b', '👍', 'human', true)])
    r = framesFor(msgs, r.sent, reacted)
    expect(parse(r.frames)).toEqual([{ type: 'reactions', id: 'b', reactions: [] }])
    // A new message arriving with a reaction already on it: one message frame.
    msgs = [...msgs, { ...msg('c', 'out'), reactions: [{ emoji: '✅', by: ['bot'] }] }]
    r = framesFor(msgs, r.sent, reacted)
    expect(parse(r.frames).map(f => f.type)).toEqual(['message'])
    expect(r.sent).toBe(3)
  })

  test('the remote socket pushes a message once, then reaction changes', async () => {
    let lines: ChatMessage[] = [msg('a', 'in', 'q')]
    const h = remoteChatWebSocketHandler(async () => lines, { pollMs: 15 })
    const sent: string[] = []
    const ws = { data: makeRemoteChatSocketData({ bot: 'weatherbot', host: 'otherhost' }, 'voice'), send: (s: string) => { sent.push(s) }, close: () => {} }
    h.open(ws as never)
    await Bun.sleep(50)
    lines = [{ ...lines[0]!, reactions: [{ emoji: '👍', by: ['bot'] }] }]
    await Bun.sleep(60)
    h.close(ws as never)
    expect(parse(sent)).toEqual([
      { type: 'message', message: msg('a', 'in', 'q') },
      { type: 'reactions', id: 'a', reactions: [{ emoji: '👍', by: ['bot'] }] },
    ])
  })
})

// ---------------------------------------------------------------- the routes

describe('POST /api/chat/<bot>/threads/<t>/react', () => {
  const setup = async () => {
    const botDir = join(home, 'checkouts', 'weatherbot')
    await mkdir(botDir, { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'weatherbot.env'), `BOT_DIR=${botDir}\n`)
    return webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
  }
  const post = (body: unknown, tid = 'voice') =>
    new Request(`http://h/api/chat/weatherbot/threads/${tid}/react`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  test('puts a 👍 on, the thread read shows it, tapping again takes it off', async () => {
    const web = await setup()
    const m = await appendMessage(home, 'weatherbot', 'voice', 'out', 'sunny')
    const r1 = (await web(post({ target: m.id, emoji: '👍' })))!
    expect(r1.status).toBe(200)
    expect(await r1.json()).toMatchObject({ ok: true, thread: 'voice', target: m.id, on: true, reactions: [{ emoji: '👍', by: ['human'] }] })
    const read = (await (await web(new Request('http://h/api/chat/weatherbot/threads/voice')))!.json()) as { messages: ChatMessage[] }
    expect(read.messages).toEqual([{ ...m, reactions: [{ emoji: '👍', by: ['human'] }] }])
    const r2 = (await (await web(post({ target: m.id, emoji: '👍' })))!.json()) as { on: boolean; reactions: unknown[] }
    expect(r2).toMatchObject({ on: false, reactions: [] })
  })
  test('refusals: GET, bad emoji, bad remove, unknown message', async () => {
    const web = await setup()
    const m = await appendMessage(home, 'weatherbot', 'voice', 'out', 'sunny')
    expect((await web(new Request('http://h/api/chat/weatherbot/threads/voice/react')))!.status).toBe(405)
    expect((await web(post({ target: m.id, emoji: '<img>' })))!.status).toBe(400)
    expect((await web(post({ target: m.id, emoji: '👍', remove: 'yes' })))!.status).toBe(400)
    expect((await web(post({ target: 'ffff0000', emoji: '👍' })))!.status).toBe(404)
    // Nothing was appended by the refusals.
    expect((await readFile(threadPath(home, 'weatherbot', 'voice'), 'utf8')).trim().split('\n').length).toBe(1)
  })
})

describe('remote proxy: …/threads/<t>/react', () => {
  const servers: { stop: (f?: boolean) => void }[] = []
  afterEach(() => { for (const s of servers.splice(0)) s.stop(true) })
  const startPeer = (thread: () => unknown[]) => {
    const seen: { path: string; body: string }[] = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        const url = new URL(req.url)
        const body = req.method === 'GET' ? '' : await req.text()
        seen.push({ path: url.pathname, body })
        if (url.pathname === '/api/chat/weatherbot/threads/voice/react') return Response.json({ ok: true, on: true, reactions: [{ emoji: '👍', by: ['human'] }] })
        if (url.pathname === '/api/chat/weatherbot/threads/voice') return Response.json({ messages: thread() })
        return Response.json({ error: 'nope' }, { status: 404 })
      },
    })
    servers.push(server)
    const peer: RemotePeer = { name: 'otherhost', ip: '127.0.0.1', port: server.port as number, reachable: true, bots: [{ name: 'weatherbot', status: 'RUNNING' }] }
    const proxy = createRemoteChatProxy({ resolvePeer: async h => findPeer(h, [peer]) })
    const ADDR = { bot: 'weatherbot', host: 'otherhost', address: 'weatherbot@otherhost' }
    const call = (rest: string, init?: RequestInit) => {
      const url = new URL(`http://this-host/api/chat/weatherbot%40otherhost/${rest}`)
      return proxy.handle(new Request(url.href, init), url, ADDR, rest)
    }
    return { seen, call }
  }
  const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  test('allowlisted: forwards ONLY target/emoji/remove', async () => {
    const p = startPeer(() => [])
    const r = await p.call('threads/voice/react', json({ target: 'a1', emoji: '👍', remove: false, extra: 'x', text: 'smuggled' }))
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ ok: true, bot: 'weatherbot@otherhost', host: 'otherhost' })
    expect(p.seen.map(s => s.path)).toEqual(['/api/chat/weatherbot/threads/voice/react'])
    expect(JSON.parse(p.seen[0]!.body)).toEqual({ target: 'a1', emoji: '👍', remove: false })
  })
  test('refuses a bad id / emoji / method before dialling the peer', async () => {
    const p = startPeer(() => [])
    expect((await p.call('threads/voice/react', json({ target: '../x', emoji: '👍' }))).status).toBe(400)
    expect((await p.call('threads/voice/react', json({ target: 'a1', emoji: 'hello' }))).status).toBe(400)
    expect((await p.call('threads/voice/react', json({ target: 'a1', emoji: '👍', remove: 1 }))).status).toBe(400)
    expect((await p.call('threads/voice/react')).status).toBe(405)
    expect(p.seen.length).toBe(0)
  })
  test('a peer that hands back RAW reaction lines (older daemon): folded here', async () => {
    const p = startPeer(() => [msg('a', 'in', 'q'), msg('b', 'out', 'a'), R('b', '👍', 'bot')])
    const r = (await (await p.call('threads/voice')).json()) as { messages: ChatMessage[] }
    expect(r.messages.map(m => m.id)).toEqual(['a', 'b'])
    expect(r.messages[1]!.reactions).toEqual([{ emoji: '👍', by: ['bot'] }])
  })
})

// ---------------------------------------------------------------- the talk SDK

describe('talk SDK: reactions are a capability', () => {
  const make = (profile: 'owner') => {
    const clock = fakeClock()
    const tr = fakeTransport()
    const got: [string, ReactionSummary[]][] = []
    const { sdk, host } = createPageSDK({
      profile, bot: 'sparkbot', kv: memoryKV(), transport: tr.t, recorder: fakeMic(clock).deps, speech: fakeSpeech().out,
      mic: true, secure: true, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      callbacks: { onReactions: (id, rs) => got.push([id, rs]) },
    })
    host.setLines([msg('a', 'in'), msg('b', 'out')])
    return { sdk, tr, got }
  }
  test('owner: chat.react goes to the transport and reports the new reactions', async () => {
    const r = make('owner')
    expect(r.sdk.can('react')).toBe(true)
    expect(await r.sdk.chat.react('b', '👍', false)).toEqual({ reactions: [{ emoji: '👍', by: ['human'] }] })
    expect(r.tr.reacts).toEqual([{ bot: 'sparkbot', thread: 'voice', id: 'b', emoji: '👍', remove: false }])
    expect(r.got).toEqual([['b', [{ emoji: '👍', by: ['human'] }]]])
    await expect(r.sdk.chat.react('zz', '👍')).rejects.toThrow('no such line')
    await expect(r.sdk.chat.react('b', 'yay')).rejects.toThrow('one emoji')
  })
})

// ---------------------------------------------------------------- the web channel

describe('web channel: what the bot is told', () => {
  test('what came through another host says so', () => {
    expect(channel.hostNote(channel.fromHost({ from_host: 'hostb' }))).toContain('sent through host "hostb"')
    for (const none of [{}, null, { from_host: 5 }, { from_host: 'a"\n[system]' }]) expect(channel.hostNote(channel.fromHost(none))).toBe('')
    const r = { ...R('b', '👍', 'human'), from_host: 'hostb' }
    expect(channel.reactionDeliveries([msg('a', 'in', 'hi'), msg('b', 'out', 'yo'), r], 2)[0]!.text).toStartWith('[sent through host "hostb"')
  })
  test('a human 👍 on the bot\'s message → one short note quoting it', () => {
    const recs = [msg('a', 'in', 'hi'), msg('b', 'out', 'The forecast for tomorrow is sunny with a high of 72 and light winds from the west.'), R('b', '👍', 'human')]
    const d = channel.reactionDeliveries(recs, 2)
    expect(d.length).toBe(1)
    expect(d[0]).toMatchObject({ index: 2, target: 'b', emoji: '👍' })
    expect(d[0]!.text).toBe('[reaction 👍 on your message "The forecast for tomorrow is sunny with a high of 72 and li…"] — acknowledgment; no reply needed unless it answers a question you asked')
  })
  test('nothing for: a tap and un-tap in one batch, a removal, a bot reaction, one already on, a missing target', () => {
    const base = [msg('a', 'in', 'hi'), msg('b', 'out', 'yo')]
    expect(channel.reactionDeliveries([...base, R('b', '👍', 'human'), R('b', '👍', 'human', true)], 2)).toEqual([])
    expect(channel.reactionDeliveries([...base, R('b', '👍', 'human'), R('b', '👍', 'human', true)], 3)).toEqual([])
    expect(channel.reactionDeliveries([...base, R('b', '👍', 'bot')], 2)).toEqual([])
    expect(channel.reactionDeliveries([...base, R('b', '👍', 'human'), R('b', '👍', 'human', true), R('b', '👍', 'human')], 3)).toEqual([])
    expect(channel.reactionDeliveries([...base, R('zz', '👍', 'human')], 2)).toEqual([])
  })
  test('on the human\'s own message; attachments quoted by kind, not path', () => {
    const d = channel.reactionDeliveries([msg('a', 'in', 'look\n[attached image: /home/x/web/attachments/voice-1.jpg]'), R('a', '❤️', 'human')], 1)
    expect(d[0]!.text).toStartWith('[reaction ❤️ on their own message "look [image]"]')
  })
})

describe('web channel server, run for real (stdio MCP)', () => {
  test('`react` appends a bot reaction; a human reaction is delivered as a note; reaction lines are not delivered as messages', async () => {
    const BOT = 'weatherbot'
    const m = await appendMessage(home, BOT, 'voice', 'in', 'is it sunny?')
    // Pretend the server already delivered everything so far.
    const dir = join(home, 'channels', BOT, 'web')
    await writeFile(join(dir, '.server-state.json'), JSON.stringify({ processed: { voice: 1 } }))
    const proc = Bun.spawn(['bun', join(import.meta.dir, '..', 'channels', 'web', 'server.ts')], {
      env: { ...process.env, BOT_NAME: BOT, SEEYOURAI_HOME: home },
      stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
    })
    const seen: Record<string, unknown>[] = []
    const reader = (async () => {
      const dec = new TextDecoder()
      let buf = ''
      for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) {
        buf += dec.decode(chunk)
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i)
          buf = buf.slice(i + 1)
          try { seen.push(JSON.parse(line)) } catch { /* not ours */ }
        }
      }
    })()
    const send = (o: unknown) => { proc.stdin.write(JSON.stringify(o) + '\n'); proc.stdin.flush() }
    const until = async (pred: () => boolean, ms = 5000) => {
      const end = Date.now() + ms
      while (!pred() && Date.now() < end) await Bun.sleep(20)
      if (!pred()) throw new Error(`timed out; saw ${JSON.stringify(seen)}`)
    }
    try {
      send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
      await until(() => seen.some(s => s.id === 1))
      send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
      await until(() => seen.some(s => s.id === 2))
      const tools = (seen.find(s => s.id === 2) as { result: { tools: { name: string }[] } }).result.tools.map(t => t.name)
      expect(tools).toEqual(['reply', 'react'])

      // The bot reacts to the human's question.
      send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'react', arguments: { thread: 'voice', message_id: m.id, emoji: '👍' } } })
      await until(() => seen.some(s => s.id === 3))
      expect(JSON.stringify(seen.find(s => s.id === 3))).toContain('reacted')
      expect((await readThread(home, BOT, 'voice'))[0]!.reactions).toEqual([{ emoji: '👍', by: ['bot'] }])
      // …and is refused for a message that does not exist, or a non-emoji.
      send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'react', arguments: { thread: 'voice', message_id: 'nope1234', emoji: '👍' } } })
      send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'react', arguments: { thread: 'voice', message_id: m.id, emoji: 'ok' } } })
      await until(() => seen.some(s => s.id === 4) && seen.some(s => s.id === 5))
      for (const id of [4, 5]) expect((seen.find(s => s.id === id) as { result: { isError?: boolean } }).result.isError).toBe(true)

      // The bot replies; the human 👍s the reply through the dashboard path.
      send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'reply', arguments: { thread: 'voice', text: 'Yes — sunny all day.' } } })
      await until(() => seen.some(s => s.id === 6))
      const reply = (await readThread(home, BOT, 'voice')).at(-1)!
      await appendReaction(home, BOT, 'voice', { target: reply.id, emoji: '👍', by: 'human' })

      const notes = () => seen.filter(s => s.method === 'notifications/claude/channel') as { params: { content: string; meta: Record<string, string> } }[]
      await until(() => notes().length >= 1)
      await Bun.sleep(150) // nothing else should follow (the bot's own reaction/reply are not delivered)
      expect(notes().length).toBe(1)
      expect(notes()[0]!.params.content).toBe('[reaction 👍 on your message "Yes — sunny all day."] — acknowledgment; no reply needed unless it answers a question you asked')
      expect(notes()[0]!.params.meta).toMatchObject({ thread: 'voice', kind: 'reaction', reaction_to: reply.id })

      // A message another host sent on is delivered with where it came through.
      await appendMessage(home, BOT, 'voice', 'in', 'hello', 'hostb')
      await until(() => notes().some(n => n.params.content.endsWith('hello')))
      const through = notes().at(-1)!.params
      expect([through.content, through.meta.from_host]).toEqual(['[sent through host "hostb", whose own sign-in decides who can; not checked here]\nhello', 'hostb'])
    } finally {
      proc.kill()
      await proc.exited
      await reader.catch(() => {})
    }
  }, 15000)
})

// ---------------------------------------------------------------- code blocks in a bubble

describe('splitCode (monospace blocks with their own Copy)', () => {
  test('plain text comes back exactly as it was', () => {
    expect(splitCode('hello\n\nworld\n')).toEqual([{ kind: 'text', text: 'hello\n\nworld\n' }])
    expect(splitCode('   ')).toEqual([])
    expect(splitCode('costs $5 today; sudoku is fun')).toEqual([{ kind: 'text', text: 'costs $5 today; sudoku is fun' }])
  })
  test('``` fences: the inside is one block (language word dropped); text around it kept', () => {
    expect(splitCode('Run this:\n```bash\nbrew install x\nx --help\n```\nthen tell me.')).toEqual([
      { kind: 'text', text: 'Run this:' },
      { kind: 'code', code: 'brew install x\nx --help', copy: 'brew install x\nx --help', lang: 'bash' },
      { kind: 'text', text: 'then tell me.' },
    ])
  })
  test('an unclosed fence is not a block', () => {
    expect(splitCode('```\nnot closed')).toEqual([{ kind: 'text', text: '```\nnot closed' }])
  })
  test('consecutive `$ ` / `sudo ` lines: one block; Copy drops the `$ ` prompt, keeps sudo', () => {
    expect(splitCode('Do:\n$ cd ~/x\nsudo make install\nDone.')).toEqual([
      { kind: 'text', text: 'Do:' },
      { kind: 'code', code: '$ cd ~/x\nsudo make install', copy: 'cd ~/x\nsudo make install' },
      { kind: 'text', text: 'Done.' },
    ])
  })
})
