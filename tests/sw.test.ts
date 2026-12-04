// The service worker's offline copies (src/ui/sw.js): only the app itself may
// become what an offline '/' opens as. The real file runs against the real
// routes here, with a stand-in for the browser's cache.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'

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
async function worker(network: (req: Request) => Promise<Response>) {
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
  new Function('self', 'caches', 'fetch', src)(self, caches, network)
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
  return { store, go, shell: async () => (await store.get('/')?.clone().text()) ?? null }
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

  test('a page of its own is not the app: /login, /location (when on), and a redirect that ended on one', async () => {
    await writeFile(join(home, 'config'), 'SEEYOURAI_LOCATION=on\n')
    const w = await worker(daemon)
    for (const p of ['/login', '/location']) {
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
    await ok.go('/next.js', 'no-cors')
    expect([...ok.store.keys()]).toEqual(['/next.js'])
    for (const answer of [js(500), js(403), Object.defineProperty(html('sign in'), 'redirected', { value: true })]) {
      const w = await worker(async () => answer)
      await w.go('/next.js', 'no-cors')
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
