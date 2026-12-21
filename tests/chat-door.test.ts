// Chat (src/chat/index.ts): what it promises, for the real one (threads in files) and for the fake that other tests use.

import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { fakeChat } from '../src/chat/fake.ts'
import { chatOf, replyAfter, type Talk } from '../src/chat/index.ts'
import { mkdtempSync } from './tmp'

const real = (): Talk => chatOf(mkdtempSync('chat-door-'), 'helperbot')
const words = (ms: { direction: string; text: string }[] | null) => ms?.map(m => `${m.direction}: ${m.text}`)

for (const [name, make] of [['the real chat', real], ['the fake', () => fakeChat()]] as const) {
  describe(name, () => {
    test('what the person and the agent said is read back in order', async () => {
      const c = make()
      const sent = await c.hear('main', 'Is the build green?')
      await c.say('main', 'Yes.')
      expect(words(await c.read('main'))).toEqual(['in: Is the build green?', 'out: Yes.'])
      expect(words(await c.read('main', 1))).toEqual(['out: Yes.'])
      expect((await c.find('main', sent.id))?.text).toBe('Is the build green?')
      expect(await c.find('main', 'ffffffff')).toBeNull()
    })

    test('threads are apart, and one that does not exist is empty', async () => {
      const c = make()
      await c.say('main', 'Hello')
      expect(await c.read('other')).toEqual([])
      expect((await c.threads()).map(t => t.id)).toEqual(['main'])
    })

    test('since a message: it and what came after, with some before; null when it is not there', async () => {
      const c = make()
      await c.say('main', 'one')
      const two = await c.say('main', 'two')
      await c.say('main', 'three')
      expect(words(await c.since('main', two.id))).toEqual(['out: two', 'out: three'])
      expect(words(await c.since('main', two.id, 1))).toEqual(['out: one', 'out: two', 'out: three'])
      expect(await c.since('main', 'ffffffff')).toBeNull()
    })

    test('sayOnce with the same id writes one message', async () => {
      const c = make()
      for (let i = 0; i < 2; i++) await c.sayOnce('main', '0123456789abcdef', 'The plan is used up.', '2026-01-07T09:00:00.000Z')
      expect(words(await c.read('main'))).toEqual(['out: The plan is used up.'])
    })

    test('answers waits for the agent, and comes back without one when the time is over', async () => {
      const c = make()
      const sent = await c.hear('main', 'Are you there?')
      const waiting = c.answers('main', { after: sent.id, waitMs: 5_000, pollMs: 50 })
      await c.say('main', 'Yes, here.')
      expect(replyAfter(await waiting, sent.id)?.text).toBe('Yes, here.')
      const again = await c.hear('main', 'And now?')
      expect(replyAfter(await c.answers('main', { after: again.id, waitMs: 60, pollMs: 50 }), again.id)).toBeNull()
    })

    test('a new thread has nothing in it', async () => {
      const c = make()
      const t = await c.start('trip')
      expect(t).toMatchObject({ id: 'trip', count: 0, lastTs: null })
      expect(await c.read('trip')).toEqual([])
    })
  })
}

test('the real one: last reads the newest line, page goes back in time, and what is known of the sender is kept', async () => {
  const c = chatOf(mkdtempSync('chat-door-'), 'helperbot')
  for (const t of ['one', 'two', 'three']) await c.say('main', t)
  await c.hear('main', 'four', { sender: { device: 'Test phone', via: 'this computer', auth: 'passkey' }, surface: 'computer' })
  expect(c.last('main')).toMatchObject({ direction: 'in', text: 'four' })
  const p = await c.page('main', { limit: 2 })
  expect(words(p.messages)).toEqual(['out: three', 'in: four'])
  expect(p.hasMore).toBe(true)
  expect(words((await c.page('main', { limit: 2, cursor: p.cursor })).messages)).toEqual(['out: one', 'out: two'])
  expect((await c.read('main')).at(-1)).toMatchObject({ device: 'Test phone', auth: 'passkey', surface: 'computer' })
  expect(existsSync(c.paths.thread('main'))).toBe(true)
  expect(c.paths.thread('main').startsWith(c.paths.threads)).toBe(true)
})

test('view.ts is pure: the dashboard page can load it', () => {
  const seen = new Set<string>()
  const walk = (f: string): void => {
    if (seen.has(f)) return
    seen.add(f)
    const text = readFileSync(f, 'utf8')
    expect({ f, node: /^(?:import|export)(?! type)[^'"]*from 'node:/m.test(text) }).toEqual({ f, node: false })
    for (const m of text.matchAll(/^(?:import|export)(?! type)[^'"]*from '(\.[^']+)'/gm)) walk(Bun.resolveSync(m[1]!, f.slice(0, f.lastIndexOf('/'))))
  }
  walk(new URL('../src/chat/view.ts', import.meta.url).pathname)
})
