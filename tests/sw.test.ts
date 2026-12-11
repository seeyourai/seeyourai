// The service worker's offline copies (src/ui/sw.js): only the app itself may
// become what an offline '/' opens as. The real file runs against the real
// routes here, with a stand-in for the browser's cache.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { mkdtemp } from './tmp'

const ORIGIN = 'http://127.0.0.1'
let home = ''
let route: ReturnType<typeof webRoute>
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'sw-'))
  route = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
})
afterAll(() => rm(home, { recursive: true, force: true }))

type FetchEvent = { request: Request; respondWith(p: Promise<Response>): void; waitUntil(p: Promise<unknown>): void }

/** The worker, with `network` answering its fetches. `go` is one request through it. */
async function worker(network: (req: Request) => Promise<Response>, timers?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout }) {
  const store = new Map<string, Response>()
  const keyOf = (k: string | Request) => (typeof k === 'string' ? k : new URL(k.url).pathname)
  const cache = { put: async (k: string | Request, r: Response) => void store.set(keyOf(k), r), addAll: async () => {} }
  const caches = {
    open: async () => cache, keys: async () => [], delete: async () => true,
    match: async (k: string | Request) => store.get(keyOf(k))?.clone(),
  }
  const on: Record<string, (e: FetchEvent) => void> = {}
  const self = { addEventListener: (t: string, f: (e: FetchEvent) => void) => { on[t] = f }, skipWaiting() {}, clients: { claim() {} } }
  const src = await readFile(join(import.meta.dir, '..', 'src', 'ui', 'sw.js'), 'utf8')
  new Function('self', 'caches', 'fetch', 'setTimeout', 'clearTimeout', src)(self, caches, network, timers?.setTimeout ?? setTimeout, timers?.clearTimeout ?? clearTimeout)
  const go = async (path: string, mode: 'navigate' | 'no-cors' = 'navigate') => {
    const request = new Proxy(new Request(ORIGIN + path), {
      get: (t, k) => (k === 'mode' ? mode : Reflect.get(t, k, t)),
    })
    const late: Promise<unknown>[] = []
    let answer: Promise<Response> | undefined
    on.fetch!({ request, respondWith: p => { answer = p }, waitUntil: p => { late.push(p) } })
    const res = await answer
    await Promise.all(late)
    return res
  }
  /** A request left open: its answer, and the background work after it, are read separately. */
  const start = (path: string) => {
    const request = new Proxy(new Request(ORIGIN + path), { get: (t, k) => (k === 'mode' ? 'navigate' : Reflect.get(t, k, t)) })
    const late: Promise<unknown>[] = []
    let answer!: Promise<Response>
    on.fetch!({ request, respondWith: p => { answer = p }, waitUntil: p => { late.push(p) } })
    return { answer, settled: () => Promise.all(late) }
  }
  return { store, go, start, on, shell: async () => (await store.get('/')?.clone().text()) ?? null }
}

const daemon = async (req: Request) => (await route(new Request(req.url, { headers: { accept: 'text/html' } })))!
const offline = async (): Promise<Response> => { throw new TypeError('offline') }
const html = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })

describe('the offline shell', () => {
  test('any page of the app becomes it, and it opens when the network is gone', async () => {
    for (const p of ['/', '/fleet', '/talk/alphabot']) {
      let net = daemon
      const w = await worker(r => net(r))
      expect((await w.go(p))!.status).toBe(200)
      expect(await w.shell()).toContain('<div id="root">')
      net = offline
      expect(await (await w.go('/mail'))!.text()).toContain('<div id="root">')
    }
  }, 30_000)

  test('a page that is gone, refused, failed or not HTML is shown, and the shell stays as it was', async () => {
    const notFound = async () => new Response('not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    let net: (r: Request) => Promise<Response> = daemon
    const w = await worker(r => net(r))
    await w.go('/')
    const good = await w.shell()
    const app = `${good!}<!-- not the one kept -->`
    for (const [path, answer, status] of [
      ['/gone', notFound, 404],
      // Whatever the body looks like, the status decides.
      ['/gone-html', async () => html(app, 404), 404], ['/no', async () => html(app, 403), 403], ['/broken', async () => html(app, 500), 500],
      ['/data', async () => new Response(app, { headers: { 'content-type': 'application/json' } }), 200],
      ['/bare', async () => new Response(new TextEncoder().encode(app)), 200],
    ] as const) {
      net = answer
      const r = (await w.go(path))!
      expect([path, r.status]).toEqual([path, status])
      expect([path, (await w.shell()) === good]).toEqual([path, true])
    }
    // With nothing kept yet, it keeps nothing either.
    const empty = await worker(notFound)
    await empty.go('/gone')
    expect([...empty.store.keys()]).toEqual([])
  })

  test('a page of its own is not the app: /login, and a redirect that ended on one', async () => {
    const w = await worker(daemon)
    for (const p of ['/login']) {
      const r = (await w.go(p))!
      expect([p, r.status, r.headers.get('content-type')]).toEqual([p, 200, 'text/html; charset=utf-8'])
    }
    const redirected = (body: string) => Object.defineProperty(html(body), 'redirected', { value: true })
    const v = await worker(async () => redirected('<script src="/next.js"></script>'))
    await v.go('/')
    expect([[...w.store.keys()], [...v.store.keys()]]).toEqual([[], []])
  })
})

describe('the other shell files', () => {
  test('a good one is kept; an error, or the sign-in page in its place, is not', async () => {
    const js = (status: number) => new Response('x', { status, headers: { 'content-type': 'application/javascript' } })
    const ok = await worker(async () => js(200))
    await ok.go('/icon.svg', 'no-cors')
    expect([...ok.store.keys()]).toEqual(['/icon.svg'])
    for (const answer of [js(500), js(403), Object.defineProperty(html('sign in'), 'redirected', { value: true })]) {
      const w = await worker(async () => answer)
      await w.go('/icon.svg', 'no-cors')
      expect([...w.store.keys()]).toEqual([])
    }
  })

  test('live data is left to the network', async () => {
    const w = await worker(daemon)
    expect(await w.go('/api/fleet', 'no-cors')).toBeUndefined()
    expect(await w.go('/api/fleet')).toBeUndefined()
    expect([...w.store.keys()]).toEqual([])
  })
})

/** A clock the tests turn by hand: timers fire when `tick` passes them. */
function fakeClock() {
  let now = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  let next = 1
  return {
    timers: {
      setTimeout: ((fn: () => void, ms: number) => { timers.set(next, { at: now + ms, fn }); return next++ }) as unknown as typeof setTimeout,
      clearTimeout: ((h: number) => { timers.delete(h) }) as unknown as typeof clearTimeout,
    },
    tick(ms: number) {
      now += ms
      for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn() }
    },
  }
}
const flush = () => new Promise<void>(r => setTimeout(r, 0))

describe('a slow dashboard', () => {
  test('a page open past the wait shows the kept shell, and the late answer is kept for next time', async () => {
    const clock = fakeClock()
    let slow = false
    let release: (r: Response) => void = () => {}
    const w = await worker(r => (slow ? new Promise<Response>(res => { release = res }) : daemon(r)), clock.timers)
    await w.go('/') // a good open: the shell is kept
    slow = true
    const open = w.start('/')
    let got: Response | undefined
    void open.answer.then(r => { got = r })
    await flush()
    expect(got).toBeUndefined() // not yet: the network may still answer in time
    clock.tick(3999)
    await flush()
    expect(got).toBeUndefined()
    clock.tick(1)
    await flush()
    expect(got).toBeDefined()
    expect(await got!.text()).toContain('<div id="root">')
    release(html('<div id="root"></div><script src="/next.js?v=new"></script>'))
    await open.settled()
    expect(await w.shell()).toContain('?v=new') // kept, so the next open has it
  })

  test('a quick dashboard is shown as it is (the timer never wins)', async () => {
    const clock = fakeClock()
    const w = await worker(daemon, clock.timers)
    const res = await w.go('/')
    expect(res!.status).toBe(200)
    clock.tick(60_000)
    await flush()
  })

  test('with no kept shell yet, the page waits on the network however long it takes', async () => {
    const clock = fakeClock()
    let release: (r: Response) => void = () => {}
    const w = await worker(() => new Promise<Response>(res => { release = res }), clock.timers)
    const open = w.start('/')
    let got: Response | undefined
    void open.answer.then(r => { got = r })
    clock.tick(60_000)
    await flush()
    expect(got).toBeUndefined()
    release(html('<div id="root"></div><script src="/next.js?v=a"></script>'))
    await flush()
    expect(got!.status).toBe(200)
  })
})

describe('the versioned bundle', () => {
  const bundle = (v: string) => new Request(`${ORIGIN}/next.js?v=${v}`)
  const asset = async (w: Awaited<ReturnType<typeof worker>>, v: string) => {
    const request = new Proxy(bundle(v), { get: (t, k) => (k === 'mode' ? 'no-cors' : Reflect.get(t, k, t)) })
    const late: Promise<unknown>[] = []
    let answer!: Promise<Response>
    ;(w as unknown as { on: Record<string, (e: FetchEvent) => void> }).on.fetch!({ request, respondWith: p => { answer = p }, waitUntil: p => { late.push(p) } })
    const res = await answer
    await Promise.all(late)
    return res
  }
  test('once kept, it is served without asking the network', async () => {
    let asked = 0
    const w = await worker(async () => { asked++; return new Response('js', { headers: { 'content-type': 'application/javascript' } }) })
    expect(await (await asset(w, 'a')).text()).toBe('js')
    expect(asked).toBe(1)
    expect(await (await asset(w, 'a')).text()).toBe('js')
    expect(asked).toBe(1)
  })
})
