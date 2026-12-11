// Gzip for the dashboard's text answers, and the bundle's cache headers (commands/compress.ts,
// commands/static-routes.ts bundleResponse).

import { describe, expect, test } from 'bun:test'
import { acceptsGzip, maybeGzip, MIN_GZIP_BYTES } from '../src/commands/compress.ts'
import { bundleResponse, bundleTag } from '../src/commands/static-routes.ts'

const req = (ae: string | null, method = 'GET', extra: Record<string, string> = {}) =>
  new Request('http://x/api/thing', { method, headers: { ...(ae === null ? {} : { 'accept-encoding': ae }), ...extra } })
const big = JSON.stringify({ items: Array.from({ length: 200 }, (_, i) => ({ id: i, text: 'helperbot said hello' })) })
const json = (body: string, init: ResponseInit = {}) => new Response(body, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } })

describe('acceptsGzip', () => {
  test('reads the header, q=0 included', () => {
    expect(acceptsGzip(req('gzip, deflate, br'))).toBe(true)
    expect(acceptsGzip(req('br;q=1.0, GZIP;q=0.5'))).toBe(true)
    expect(acceptsGzip(req('*'))).toBe(true)
    expect(acceptsGzip(req('gzip;q=0'))).toBe(false)
    expect(acceptsGzip(req('br, deflate'))).toBe(false)
    expect(acceptsGzip(req(null))).toBe(false)
  })
})

describe('maybeGzip', () => {
  test('gzips a large JSON answer, and it reads back the same', async () => {
    const res = await maybeGzip(req('gzip'), json(big, { headers: { vary: 'Cookie' } }))
    expect(res.headers.get('content-encoding')).toBe('gzip')
    expect(res.headers.get('vary')).toBe('Cookie, Accept-Encoding')
    expect(res.headers.has('content-length')).toBe(false)
    const raw = new Uint8Array(await res.arrayBuffer())
    expect(raw.byteLength).toBeLessThan(big.length / 4)
    expect(new TextDecoder().decode(Bun.gunzipSync(raw))).toBe(big)
  })

  test('leaves alone what it should', async () => {
    const plain = async (r: Request, res: Response) => (await maybeGzip(r, res)).headers.get('content-encoding')
    expect(await plain(req(null), json(big))).toBeNull() // the browser does not take it
    expect(await plain(req('gzip', 'POST', { 'content-type': 'application/json' }), json(big))).toBeNull()
    expect(await plain(req('gzip'), json('{"ok":true}'))).toBeNull() // too small to be worth it
    expect(await plain(req('gzip'), json('x'.repeat(MIN_GZIP_BYTES - 1)))).toBeNull()
    expect(await plain(req('gzip'), new Response(big, { headers: { 'content-type': 'image/png' } }))).toBeNull()
    expect(await plain(req('gzip'), json(big, { status: 206, headers: { 'content-range': 'bytes 0-1/2' } }))).toBeNull()
    expect(await plain(req('gzip'), json(big, { headers: { 'content-encoding': 'br' } }))).toBe('br')
    const small = await maybeGzip(req('gzip'), json('{"a":1}', { status: 201 }))
    expect(small.status).toBe(201)
    expect(await small.text()).toBe('{"a":1}')
  })

  test('keeps the status and the other headers', async () => {
    const res = await maybeGzip(req('gzip'), json(big, { status: 404, headers: { 'x-thing': 'kept' } }))
    expect(res.status).toBe(404)
    expect(res.headers.get('x-thing')).toBe('kept')
    expect(res.headers.get('content-type')).toBe('application/json')
  })
})

describe('bundleResponse', () => {
  const js = new TextEncoder().encode(`console.log(${JSON.stringify('demo '.repeat(2000))})`)
  const get = (headers: Record<string, string> = {}) => bundleResponse(new Request('http://x/next.js', { headers }), js)

  test('asks again every time, and answers 304 while the build is the same', async () => {
    const first = get()
    expect(first.headers.get('cache-control')).toBe('no-cache')
    const etag = first.headers.get('etag')!
    expect(etag).toMatch(/^".+"$/)
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(js)
    const again = get({ 'if-none-match': etag })
    expect(again.status).toBe(304)
    expect(again.body).toBeNull()
    expect(get({ 'if-none-match': `W/${etag}` }).status).toBe(304)
    expect(get({ 'if-none-match': '"old-build"' }).status).toBe(200)
  })

  test('asked for by its own tagged address, it is kept for a year; any other tag is asked again', () => {
    const tag = bundleTag(js)
    const pinned = bundleResponse(new Request(`http://x/next.js?v=${tag}`), js)
    expect(pinned.headers.get('cache-control')).toContain('immutable')
    expect(bundleResponse(new Request('http://x/next.js?v=old'), js).headers.get('cache-control')).toBe('no-cache')
    expect(tag).toMatch(/^[\w-]+$/)
    expect(bundleTag(new TextEncoder().encode('other'))).not.toBe(tag)
  })

  test('a different build has a different tag at once', () => {
    const other = new TextEncoder().encode('console.log("a new build")')
    const a = get().headers.get('etag')
    const b = bundleResponse(new Request('http://x/next.js', { headers: { 'if-none-match': a! } }), other)
    expect(b.status).toBe(200)
    expect(b.headers.get('etag')).not.toBe(a)
  })

  test('gzipped for a browser that takes it', async () => {
    const res = get({ 'accept-encoding': 'gzip, br' })
    expect(res.headers.get('content-encoding')).toBe('gzip')
    expect(res.headers.get('vary')).toBe('Accept-Encoding')
    expect(new Uint8Array(Bun.gunzipSync(new Uint8Array(await res.arrayBuffer())))).toEqual(js)
  })
})
