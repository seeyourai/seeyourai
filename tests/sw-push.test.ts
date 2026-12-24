// The service worker's push handling (src/ui/sw.js): when a reply's notification is shown, and where a
// tap on it goes. The real file runs against stand-ins for the browser's clients and registration;
// the worker's wait for a page's answer uses a timer the test fires itself.

import { swSource } from '../src/commands/static-routes.ts'
import { describe, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

type Handler = (e: Record<string, unknown>) => void
interface FakeClient {
  url: string
  visibilityState: 'visible' | 'hidden'
  /** What the page answers to "sya-state?": null = no answer. */
  answer: { inCall: boolean } | null
  focused?: boolean
  navigated?: string
  postMessage(m: unknown, ports: MessagePort[]): void
  focus(): Promise<FakeClient>
  navigate(u: string): Promise<FakeClient>
}
const ORIGIN = 'https://demo-host.example.com'
const client = (url: string, o: Partial<FakeClient> = {}): FakeClient => {
  const c: FakeClient = {
    url: ORIGIN + url, visibilityState: 'hidden', answer: { inCall: false },
    postMessage(_m, ports) { if (c.answer) ports[0]!.postMessage(c.answer) },
    focus: async () => { c.focused = true; return c },
    navigate: async u => { c.navigated = u; return c },
    ...o,
  }
  return c
}

async function worker(clients: FakeClient[]) {
  const on: Record<string, Handler> = {}
  const shown: { title: string; opts: Record<string, unknown> }[] = []
  const opened: string[] = []
  const timers: (() => void)[] = []
  const active = new Map<string, { title: string; opts: Record<string, unknown> }>()
  const closedByWorker: string[] = []
  const self = {
    addEventListener: (t: string, f: Handler) => { on[t] = f },
    skipWaiting() {}, location: { origin: ORIGIN },
    clients: {
      claim() {}, matchAll: async () => clients, openWindow: async (u: string) => { opened.push(u) },
    },
    registration: {
      showNotification: async (title: string, opts: Record<string, unknown>) => { shown.push({ title, opts }); active.set(String(opts.tag), { title, opts }) },
      getNotifications: async (q: { tag: string }) => (active.has(q.tag) ? [{ data: active.get(q.tag)!.opts.data, close: () => { active.delete(q.tag); closedByWorker.push(q.tag) } }] : []),
    },
  }
  const src = swSource(await readFile(join(import.meta.dir, '..', 'src', 'ui', 'sw.js'), 'utf8'), 'See Your AI')
  const fakeTimeout = (fn: () => void) => { timers.push(fn); return timers.length }
  new Function('self', 'caches', 'fetch', 'setTimeout', 'clearTimeout', src)(self, {}, async () => new Response(''), fakeTimeout, () => {})
  const push = async (data: unknown, fireTimers = false) => {
    let done: Promise<unknown> = Promise.resolve()
    const p = Promise.resolve(on.push!({ data: { json: () => data }, waitUntil: (x: Promise<unknown>) => { done = x } }))
    await p
    if (fireTimers) { await new Promise<void>(r => queueMicrotask(r)); for (const t of timers) t() }
    await done
  }
  const click = async (url: string) => {
    let done: Promise<unknown> = Promise.resolve()
    let closed = false
    on.notificationclick!({ notification: { close: () => { closed = true }, data: { url } }, waitUntil: (x: Promise<unknown>) => { done = x } })
    await done
    return closed
  }
  return { push, click, shown, opened, active, closedByWorker }
}

const reply = { title: 'helperbot', body: 'The report is ready.', bot: 'helperbot', url: '/talk?bot=helperbot' }

describe('when a push becomes a notification', () => {
  test('page closed: it shows the bot and the start of the reply, one per bot', async () => {
    const w = await worker([])
    await w.push(reply)
    expect(w.shown).toHaveLength(1)
    expect(w.shown[0]!.title).toBe('helperbot')
    expect(w.shown[0]!.opts).toMatchObject({ body: 'The report is ready.', tag: 'bot-helperbot', renotify: true, data: { url: '/talk?bot=helperbot' } })
  })

  test('a message the bot marked low is shown without a sound', async () => {
    const w = await worker([])
    await w.push({ ...reply, priority: 'low' })
    expect(w.shown[0]!.opts).toMatchObject({ silent: true, renotify: false })
    await w.push({ ...reply, priority: 'urgent' })
    expect(w.shown[1]!.opts).toMatchObject({ silent: false, renotify: true })
  })

  test('a page that is visible and showing that chat means no notification', async () => {
    const w = await worker([client('/talk?bot=helperbot', { visibilityState: 'visible' })])
    await w.push(reply)
    expect(w.shown).toHaveLength(0)
  })

  test('another chat, another page, or the same chat in a hidden tab still notifies', async () => {
    for (const c of [client('/talk?bot=otherbot', { visibilityState: 'visible' }), client('/mail', { visibilityState: 'visible' }), client('/talk?bot=helperbot', { visibilityState: 'hidden' })]) {
      const w = await worker([c])
      await w.push(reply)
      expect(w.shown).toHaveLength(1)
    }
  })

  test('a clone has its own notification, held back only by its own page', async () => {
    const url = '/bot/helperbot/clone/i-0a1b2c3d'
    const agentPage = await worker([client('/talk?bot=helperbot', { visibilityState: 'visible' })])
    await agentPage.push({ ...reply, url })
    expect(agentPage.shown[0]!.opts).toMatchObject({ tag: `bot-${url}`, data: { url } })
    const clonePage = await worker([client(url, { visibilityState: 'visible' })])
    await clonePage.push({ ...reply, url })
    expect(clonePage.shown).toHaveLength(0)
    await clonePage.push(reply) // its agent's still shows
    expect(clonePage.shown).toHaveLength(1)
  })

  test('a call running in any page of this device means no notification', async () => {
    const w = await worker([client('/talk?bot=otherbot', { answer: { inCall: true } }), client('/')])
    await w.push(reply)
    expect(w.shown).toHaveLength(0)
  })

  test('a page that never answers is taken as not in a call', async () => {
    const w = await worker([client('/', { answer: null })])
    await w.push(reply, true)
    expect(w.shown).toHaveLength(1)
  })

  test('a push with no readable body still shows something (the browser requires it)', async () => {
    const w = await worker([])
    await w.push(null)
    expect(w.shown[0]!.title).toBe('See Your AI')
    expect(w.shown[0]!.opts.data).toEqual({ url: '/' })
  })

  test('a url that leaves the site is not followed', async () => {
    const w = await worker([])
    await w.push({ ...reply, url: 'https://elsewhere.example.com/x' })
    expect(w.shown[0]!.opts.data).toEqual({ url: '/' })
  })
})

describe('a chat read on another device', () => {
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 12, 0, s)).toISOString()
  const msg = (id: string, s: number, o: object = {}) => ({ ...reply, thread: 'voice', id, ts: at(s), ...o })
  const readTo = (id: string, s: number, o: { thread?: string; url?: string } = {}) => ({
    title: '', body: '', bot: 'helperbot', url: o.url ?? reply.url, kind: 'terminal-closed', tag: 'perm-read-helperbot', read: { thread: o.thread ?? 'voice', id, ts: at(s) },
  })
  test('its notification goes, with nothing left behind', async () => {
    const w = await worker([])
    await w.push(msg('m1', 1))
    await w.push(readTo('m1', 1))
    expect(w.active.size).toBe(0)
  })
  test('a newer message, another thread, another chat, or one of unknown time keeps it', async () => {
    const clone = '/bot/helperbot/clone/i-0a1b2c3d'
    for (const [shown, read] of [
      [msg('m2', 2), readTo('m1', 1)],
      [msg('m1', 1, { thread: 'main' }), readTo('m9', 9)],
      [msg('m1', 1, { url: clone, thread: 'i-0a1b2c3d' }), readTo('m9', 9)],
      [msg('m1', 1, { ts: '' }), readTo('m9', 9)],
      [msg('m2', 1), readTo('m1', 1)], // the same millisecond
    ] as const) {
      const w = await worker([])
      await w.push(shown)
      await w.push(read)
      expect([...w.active.values()].map(n => n.opts.body)).toEqual(['The report is ready.'])
    }
  })
  test('with none showing: something is shown and closed (the browser requires it), and nothing at all while a page is on screen', async () => {
    const away = await worker([])
    await away.push(readTo('m1', 1))
    expect([away.shown.length, away.shown[0]!.opts.silent, away.active.size]).toEqual([1, true, 0])
    const here = await worker([client('/talk?bot=helperbot', { visibilityState: 'visible' })])
    await here.push(readTo('m1', 1))
    expect(here.shown).toHaveLength(0)
  })
})

describe('a new message while the read one is being taken away', () => {
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 12, 0, s)).toISOString()
  // The new message's push starts after each of the worker's steps in turn.
  for (let step = 0; step < 12; step++) test(`keeps its notification (${step} steps in)`, async () => {
    const w = await worker([])
    await w.push({ ...reply, thread: 'voice', id: 'm1', ts: at(1) })
    const reading = w.push({ title: '', body: '', bot: 'helperbot', url: reply.url, kind: 'terminal-closed', tag: 'perm-read-helperbot', read: { thread: 'voice', id: 'm1', ts: at(1) } })
    for (let i = 0; i < step; i++) await Promise.resolve()
    await Promise.all([reading, w.push({ ...reply, body: 'A new one.', thread: 'voice', id: 'm2', ts: at(2) })])
    expect([...w.active.values()].map(n => n.opts.body)).toEqual(['A new one.'])
  })
})

describe('tapping it', () => {
  test('an open window is focused and taken to that chat', async () => {
    const c = client('/mail')
    const w = await worker([c])
    expect(await w.click('/talk?bot=helperbot')).toBe(true)
    expect(c.focused).toBe(true)
    expect(c.navigated).toBe('/talk?bot=helperbot')
    expect(w.opened).toEqual([])
  })
  test('a window already on that chat is only focused', async () => {
    const c = client('/talk?bot=helperbot')
    const w = await worker([c])
    await w.click('/talk?bot=helperbot')
    expect(c.focused).toBe(true)
    expect(c.navigated).toBeUndefined()
  })
  test('no window open: one is opened on the chat', async () => {
    const w = await worker([])
    await w.click('/talk?bot=helperbot')
    expect(w.opened).toEqual(['/talk?bot=helperbot'])
  })
})

describe('an agent asks to use a tool', () => {
  const ask = { title: 'Helper wants to use Bash', body: 'ls -la', bot: 'helperbot', url: '/talk?bot=helperbot', kind: 'permission', tag: 'perm-0123456789abcdef0123456789abcdef', priority: 'urgent' }
  const closed = { title: 'Helper', body: '', bot: 'helperbot', url: '/talk?bot=helperbot', kind: 'permission-closed', tag: ask.tag }

  test('one notification per prompt, no action buttons, a tap opens the chat', async () => {
    const w = await worker([])
    await w.push(ask)
    await w.push(ask)
    expect(w.active.size).toBe(1)
    expect(w.shown[0]!.title).toBe('Helper wants to use Bash')
    expect(w.shown[0]!.opts).toMatchObject({ body: 'ls -la', tag: ask.tag, data: { url: '/talk?bot=helperbot' } })
    expect(w.shown[0]!.opts.actions).toBeUndefined()
  })

  test('when the prompt ends, its notification is closed directly: nothing stale, no line left behind', async () => {
    const w = await worker([])
    await w.push(ask)
    await w.push(closed)
    expect(w.active.size).toBe(0)
    expect(w.closedByWorker).toEqual([ask.tag])
    expect(w.shown).toHaveLength(1) // only the opening was shown
  })

  test('if it was already dismissed, the push still shows something (else the browser adds its own notice), closed at once', async () => {
    const w = await worker([])
    await w.push(closed)
    expect(w.shown).toHaveLength(1)
    expect(w.shown[0]!.opts).toMatchObject({ silent: true, tag: ask.tag })
    expect(w.active.size).toBe(0)
  })

  test('closing works even while that chat is open on screen; opening does not notify there (the card is on the page)', async () => {
    const w = await worker([client('/talk?bot=helperbot', { visibilityState: 'visible' })])
    await w.push(ask)
    expect(w.shown).toHaveLength(0)
  })

  test('a tag or kind that is not ours is shown as an ordinary reply, never as a prompt', async () => {
    const w = await worker([])
    await w.push({ ...ask, tag: 'bot-x' })
    expect(w.shown[0]!.opts.tag).toBe('bot-helperbot')
  })
})
