// Edit and delete your own messages in the web chat: pure folding, storage (with honest
// history + tombstones and injected clocks), routes, remote proxy, live WS frames, and
// real stdio MCP delivery to the bot.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteLine, editLine, editSig, isDeleteLine, isEditLine, withEdits, withoutDeleted } from '../src/chat/edits.ts'
import { foldMessages, foldThread } from '../src/chat/reactions.ts'
import { appendMessage, deleteMessage, editMessage, ReactionError, readThread, readThreadPage, threadPath } from '../src/chat/store.ts'
import { lastChat } from '../src/chat/last-chat.ts'
import { searchThread } from '../src/chat/search-threads.ts'
import { framesFor } from '../src/chat/ws.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { findPeer, type RemotePeer } from '../src/computers/peers.ts'
import { createRemoteChatProxy } from '../src/computers/chat-proxy.ts'
import { startChannelServer } from './channel-server.ts'
import { mkdtemp } from './tmp'

let home = ''
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'chat-edit-')) })
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const clock = (startIso = '2026-12-08T12:00:00.000Z') => {
  let ms = Date.parse(startIso)
  return () => { const d = new Date(ms); ms += 1000; return d }
}

// ---------------------------------------------------------------- pure rules & UI state helpers

describe('pure folding & UI state helpers', () => {
  test('foldThread applies edits to "in" messages, ignores edits on "out" messages, and tombstones deletes', () => {
    const recs = [
      { id: 'm1', direction: 'in', text: 'first draft', ts: '2026-12-08T12:00:00.000Z' },
      { id: 'm2', direction: 'out', text: 'bot reply', ts: '2026-12-08T12:00:01.000Z' },
      { id: 'm3', direction: 'in', text: 'typo mesage', ts: '2026-12-08T12:00:02.000Z' },
      editLine('m1', 'edited first', 'first draft', '2026-12-08T12:01:00.000Z'),
      editLine('m2', 'hijack bot', 'bot reply', '2026-12-08T12:01:01.000Z'),
      deleteLine('m3', '2026-12-08T12:01:02.000Z'),
      deleteLine('m2', '2026-12-08T12:01:03.000Z'),
    ]
    const folded = foldThread(recs)
    expect(folded.map(m => m.id)).toEqual(['m1', 'm2'])
    expect(folded[0]!.text).toBe('edited first')
    expect(folded[0]!.edited).toBe('2026-12-08T12:01:00.000Z')
    expect(folded[1]!.text).toBe('bot reply')
    expect(folded[1]!.edited).toBeUndefined()
    expect(foldMessages(recs).map(m => m.id)).toEqual(['m1', 'm2'])
  })

  test('isEditLine / isDeleteLine validate shapes', () => {
    expect(isEditLine(editLine('a1', 'new', 'old'))).toBe(true)
    expect(isEditLine({ kind: 'edit', target: '../bad', text: 'x' })).toBe(false)
    expect(isDeleteLine(deleteLine('a1'))).toBe(true)
    expect(isDeleteLine({ kind: 'delete', target: 'a b' })).toBe(false)
  })

  test('withEdits and withoutDeleted return same reference when unchanged and update cleanly', () => {
    const base: { id: string; text: string; ts: string; edited?: string }[] = [
      { id: 'a', text: 'hello', ts: '2026-12-08T12:00:00.000Z' },
      { id: 'b', text: 'world', ts: '2026-12-08T12:00:01.000Z' },
    ]
    expect(withEdits(base, new Map([['a', { text: 'hello' }]]))).toBe(base)
    const edited = withEdits(base, new Map([['a', { text: 'hi', edited: '2026-12-08T12:01:00.000Z' }]]))
    expect(edited[0]).toEqual({ id: 'a', text: 'hi', ts: '2026-12-08T12:00:00.000Z', edited: '2026-12-08T12:01:00.000Z' })
    expect(withoutDeleted(edited, new Set(['missing']))).toBe(edited)
    expect(withoutDeleted(edited, new Set(['b'])).map(m => m.id)).toEqual(['a'])
    expect(editSig(edited[0])).not.toBe(editSig(base[0]))
  })
})

// ---------------------------------------------------------------- storage

describe('editMessage & deleteMessage storage', () => {
  test('edit keeps previousText on disk, updates folded read, searchThread, and lastChat', async () => {
    const now = clock()
    const m1 = await appendMessage(home, 'helperbot', 'voice', 'in', 'plant tomatoes')
    const r = await editMessage(home, 'helperbot', 'voice', { id: m1.id, text: 'plant basil', now })
    expect(r).toEqual({ id: m1.id, text: 'plant basil', edited: '2026-12-08T12:00:00.000Z' })

    // Disk log keeps original message AND edit record with previousText.
    const raw = (await readFile(threadPath(home, 'helperbot', 'voice'), 'utf8')).trim().split('\n').map(l => JSON.parse(l))
    expect(raw).toHaveLength(2)
    expect(raw[0].text).toBe('plant tomatoes')
    expect(raw[1]).toMatchObject({ kind: 'edit', target: m1.id, text: 'plant basil', previousText: 'plant tomatoes', ts: '2026-12-08T12:00:00.000Z' })

    const msgs = await readThread(home, 'helperbot', 'voice')
    expect(msgs).toHaveLength(1)
    expect(msgs[0]!.text).toBe('plant basil')
    expect(msgs[0]!.edited).toBe('2026-12-08T12:00:00.000Z')

    // Search finds new text, not old text.
    expect((await searchThread(home, 'helperbot', 'voice', { q: 'tomatoes' })).hits).toHaveLength(0)
    expect((await searchThread(home, 'helperbot', 'voice', { q: 'basil' })).hits.map(h => h.id)).toEqual([m1.id])
    expect(lastChat(home, 'helperbot', 'voice')?.text).toBe('plant basil')
  })

  test('delete tombstones on disk, omits from readThread/readThreadPage/searchThread/lastChat', async () => {
    const now = clock()
    const m1 = await appendMessage(home, 'helperbot', 'voice', 'in', 'keep this')
    const m2 = await appendMessage(home, 'helperbot', 'voice', 'in', 'secret typo')
    await deleteMessage(home, 'helperbot', 'voice', { id: m2.id, now })

    const raw = (await readFile(threadPath(home, 'helperbot', 'voice'), 'utf8')).trim().split('\n').map(l => JSON.parse(l))
    expect(raw).toHaveLength(3)
    expect(raw[2]).toMatchObject({ kind: 'delete', target: m2.id, ts: '2026-12-08T12:00:00.000Z' })

    expect((await readThread(home, 'helperbot', 'voice')).map(m => m.id)).toEqual([m1.id])
    expect((await readThreadPage(home, 'helperbot', 'voice')).messages.map(m => m.id)).toEqual([m1.id])
    expect((await searchThread(home, 'helperbot', 'voice', { q: 'secret' })).hits).toHaveLength(0)
    expect(lastChat(home, 'helperbot', 'voice')?.text).toBe('keep this')
  })

  test('refuses bot messages (403) and unknown ids (404)', async () => {
    const now = clock()
    const botMsg = await appendMessage(home, 'helperbot', 'voice', 'out', 'I am the bot')
    await expect(editMessage(home, 'helperbot', 'voice', { id: botMsg.id, text: 'nope', now })).rejects.toMatchObject({ status: 403 })
    await expect(deleteMessage(home, 'helperbot', 'voice', { id: botMsg.id, now })).rejects.toMatchObject({ status: 403 })
    await expect(editMessage(home, 'helperbot', 'voice', { id: 'ffff0000', text: 'nope', now })).rejects.toBeInstanceOf(ReactionError)
    await expect(editMessage(home, 'helperbot', 'voice', { id: 'ffff0000', text: 'nope', now })).rejects.toMatchObject({ status: 404 })
    await expect(deleteMessage(home, 'helperbot', 'voice', { id: 'ffff0000', now })).rejects.toMatchObject({ status: 404 })
  })
})

// ---------------------------------------------------------------- routes & proxy

describe('POST …/edit and …/delete routes', () => {
  const setup = async () => {
    const botDir = join(home, 'checkouts', 'helperbot')
    await mkdir(botDir, { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\n`)
    return webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
  }
  const post = (op: 'edit' | 'delete', body: unknown) =>
    new Request(`http://h/api/chat/helperbot/threads/voice/${op}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  test('edit & delete own message ok; bot message 403; unknown id 404; blank edit 400', async () => {
    const web = await setup()
    const mine = await appendMessage(home, 'helperbot', 'voice', 'in', 'orig')
    const theirs = await appendMessage(home, 'helperbot', 'voice', 'out', 'bot')

    expect((await web(post('edit', { id: mine.id, text: '   ' })))!.status).toBe(400)
    expect((await web(post('edit', { id: theirs.id, text: 'x' })))!.status).toBe(403)
    expect((await web(post('delete', { id: theirs.id })))!.status).toBe(403)
    expect((await web(post('edit', { id: 'ffff0000', text: 'x' })))!.status).toBe(404)
    expect((await web(post('delete', { id: 'ffff0000' })))!.status).toBe(404)

    const e = (await web(post('edit', { id: mine.id, text: 'updated' })))!
    expect(e.status).toBe(200)
    const readAfterEdit = (await (await web(new Request('http://h/api/chat/helperbot/threads/voice')))!.json()) as { messages: { id: string; text: string; edited?: string }[] }
    expect(readAfterEdit.messages.find(m => m.id === mine.id)?.text).toBe('updated')
    expect(readAfterEdit.messages.find(m => m.id === mine.id)?.edited).toBeTruthy()

    const d = (await web(post('delete', { id: mine.id })))!
    expect(d.status).toBe(200)
    const readAfterDel = (await (await web(new Request('http://h/api/chat/helperbot/threads/voice')))!.json()) as { messages: { id: string }[] }
    expect(readAfterDel.messages.map(m => m.id)).toEqual([theirs.id])
  })

  test('remote proxy forwards edit and delete cleanly', async () => {
    const seen: { url: string; body: string }[] = []
    const peer: RemotePeer = { name: 'demo-host', ip: '127.0.0.1', port: 9000, reachable: true, bots: [{ name: 'helperbot', status: 'RUNNING' }] }
    const proxy = createRemoteChatProxy({
      resolvePeer: async h => findPeer(h, [peer]),
      fetch: async (u, init) => {
        seen.push({ url: String(u), body: String(init?.body ?? '') })
        return Response.json({ ok: true, id: 'a1b2c3d4' })
      },
    })
    const addr = { bot: 'helperbot', host: 'demo-host', address: 'helperbot@demo-host' }
    const eRes = await proxy.handle(new Request('http://h/x', { method: 'POST', body: JSON.stringify({ id: 'a1b2c3d4', text: 'new', extra: 1 }) }), new URL('http://h/x'), addr, 'threads/voice/edit')
    expect(eRes.status).toBe(200)
    expect(JSON.parse(seen[0]!.body)).toEqual({ id: 'a1b2c3d4', text: 'new' })
    const dRes = await proxy.handle(new Request('http://h/x', { method: 'POST', body: JSON.stringify({ id: 'a1b2c3d4', extra: 1 }) }), new URL('http://h/x'), addr, 'threads/voice/delete')
    expect(dRes.status).toBe(200)
    expect(JSON.parse(seen[1]!.body)).toEqual({ id: 'a1b2c3d4' })
  })
})

// ---------------------------------------------------------------- live WS frames

describe('chat-ws framesFor edit & delete', () => {
  test('emits edit and delete frames for already-sent messages', () => {
    const reacted = new Map<string, string>()
    const m1 = { id: 'm1', direction: 'in' as const, text: 'hello', ts: '2026-12-08T12:00:00.000Z' }
    const m2 = { id: 'm2', direction: 'out' as const, text: 'hi', ts: '2026-12-08T12:00:01.000Z' }
    const r0 = framesFor([m1, m2], 0, reacted)
    expect(r0.frames.map(f => JSON.parse(f).type)).toEqual(['message', 'message'])

    const m1Edited = { ...m1, text: 'hello world', edited: '2026-12-08T12:01:00.000Z' }
    const r1 = framesFor([m1Edited, m2], r0.sent, reacted)
    expect(r1.frames.map(f => JSON.parse(f))).toEqual([
      { type: 'edit', id: 'm1', text: 'hello world', edited: '2026-12-08T12:01:00.000Z' },
    ])

    const r2 = framesFor([m2], r1.sent, reacted)
    expect(r2.frames.map(f => JSON.parse(f))).toEqual([{ type: 'delete', id: 'm1' }])
    expect(framesFor([m2], r2.sent, reacted).frames).toEqual([])
  })
})

// ---------------------------------------------------------------- web channel MCP delivery

describe('web channel server (stdio MCP) delivers edit and delete notes', () => {
  test('instructions mention edits/deletes and notes arrive with reply_to', async () => {
    const BOT = 'helperbot'
    const now = clock()
    const m1 = await appendMessage(home, BOT, 'voice', 'in', 'buy apples')
    await writeFile(join(home, 'channels', BOT, 'web', '.server-state.json'), JSON.stringify({ processed: { voice: 1 } }))
    const s = startChannelServer('channels/web/server.ts', { BOT_NAME: BOT, SEEYOURAI_HOME: home })
    try {
      const init = (await s.handshake()) as { instructions?: string }
      expect(init.instructions).toContain('EDITS.')
      expect(init.instructions).toContain('DELETES.')

      const notes = () => s.delivered() as { content: string; meta: Record<string, string> }[]

      await editMessage(home, BOT, 'voice', { id: m1.id, text: 'buy pears', now })
      await s.until(() => notes().length >= 1, 'the edit note')
      expect(notes()[0]!.content).toBe(`[edited their earlier message ${m1.id}: "buy pears"]`)
      expect(notes()[0]!.meta).toMatchObject({ thread: 'voice', kind: 'edit', reply_to: m1.id })

      await deleteMessage(home, BOT, 'voice', { id: m1.id, now })
      await s.until(() => notes().length >= 2, 'the delete note')
      expect(notes()[1]!.content).toBe(`[deleted their earlier message ${m1.id}]`)
      expect(notes()[1]!.meta).toMatchObject({ thread: 'voice', kind: 'delete', reply_to: m1.id })
    } finally {
      await s.stop()
    }
  })
})
