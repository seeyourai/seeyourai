// How a job reaches its own preview through its own proxy (lib/jobs/preview-route.ts), and nothing else that way: the pure
// decision on a request head. Invented names only; nothing listens here.

import { describe, expect, test } from 'bun:test'
import { freshChecks, PREVIEW_HOST, previewRequest } from '../src/lib/jobs/preview-route.ts'

const head = (d: ReturnType<typeof previewRequest>) => {
  if (d.kind !== 'forward') throw new Error(`expected a forward, got ${d.kind}`)
  return d.head.toString('latin1')
}

describe('previewRequest: only preview.invalid, only port 80, only for a job that has a preview', () => {
  test('CONNECT preview.invalid:80 is a tunnel to the preview (a browser sends WebSockets this way)', () => {
    expect(previewRequest('CONNECT preview.invalid:80 HTTP/1.1', ['Host: preview.invalid:80'], true)).toEqual({ kind: 'tunnel' })
    expect(previewRequest('CONNECT PREVIEW.INVALID.:80 HTTP/1.1', [], true)).toEqual({ kind: 'tunnel' })
  })

  test('another port of the name is refused (it never means another of this computer\'s ports)', () => {
    for (const port of ['443', '4300', '41701', '22', '0']) {
      expect(previewRequest(`CONNECT preview.invalid:${port} HTTP/1.1`, [], true)).toMatchObject({ kind: 'refuse' })
    }
    expect(previewRequest('GET http://preview.invalid:4300/ HTTP/1.1', ['Host: preview.invalid:4300'], true)).toMatchObject({ kind: 'refuse' })
  })

  test('the proxy\'s usual rules keep every other target: loopback names and addresses, other hosts, other ports', () => {
    for (const line of [
      'CONNECT 127.0.0.1:41700 HTTP/1.1', 'CONNECT localhost:4300 HTTP/1.1', 'CONNECT [::1]:80 HTTP/1.1', 'CONNECT example.com:443 HTTP/1.1',
      'GET http://127.0.0.1:4300/api/peers HTTP/1.1', 'GET http://localhost/ HTTP/1.1', 'GET http://preview.invalid.example.com/ HTTP/1.1',
      'GET http://demo-host/ HTTP/1.1', 'GET / HTTP/1.1',
    ]) expect(previewRequest(line, [], true)).toEqual({ kind: 'other' })
  })

  test('a job without a preview is told so by name, never sent anywhere', () => {
    expect(previewRequest('CONNECT preview.invalid:80 HTTP/1.1', [], false)).toMatchObject({ kind: 'refuse', status: '404 Not Found' })
    expect(previewRequest('GET http://preview.invalid/ HTTP/1.1', [], false)).toMatchObject({ kind: 'refuse', status: '404 Not Found' })
  })

  test('https://, and a user part that could hide another host, are refused', () => {
    expect(previewRequest('GET https://preview.invalid/ HTTP/1.1', [], true)).toMatchObject({ kind: 'refuse' })
    expect(previewRequest('GET http://x@preview.invalid/ HTTP/1.1', [], true)).toMatchObject({ kind: 'refuse' })
    // A user part naming the preview but a host elsewhere is the proxy's usual business (refused as plain HTTP).
    expect(previewRequest('GET http://preview.invalid@127.0.0.1:4300/ HTTP/1.1', [], true)).toEqual({ kind: 'other' })
  })

  test('plain HTTP is passed on in origin form, one request per connection, proxy headers dropped', () => {
    const h = head(previewRequest('GET http://preview.invalid/app/index.html?x=1#top HTTP/1.1', ['Host: preview.invalid', 'Proxy-Authorization: Basic eA==', 'Proxy-Connection: keep-alive', 'Connection: keep-alive', 'Accept: */*'], true))
    expect(h.startsWith('GET /app/index.html?x=1 HTTP/1.1\r\n')).toBe(true)
    expect(h).toContain('Host: preview.invalid\r\n')
    expect(h).toContain('Accept: */*\r\n')
    expect(h).toContain('Connection: close\r\n')
    expect(h).not.toMatch(/proxy-/i)
    expect(h).not.toContain('keep-alive')
    expect(h.endsWith('\r\n\r\n')).toBe(true)
    expect(head(previewRequest('GET http://preview.invalid HTTP/1.1', [], true)).startsWith(`GET / HTTP/1.1\r\nHost: ${PREVIEW_HOST}\r\n`)).toBe(true)
    expect(head(previewRequest('POST http://preview.invalid:80/api HTTP/1.1', ['Content-Length: 2'], true)).startsWith('POST /api HTTP/1.1\r\n')).toBe(true)
  })

  test('a WebSocket upgrade keeps its Connection: Upgrade', () => {
    const h = head(previewRequest('GET http://preview.invalid/__hmr HTTP/1.1', ['Host: preview.invalid', 'Connection: Upgrade', 'Upgrade: websocket'], true))
    expect(h).toContain('Connection: Upgrade\r\n')
    expect(h).not.toContain('Connection: close')
  })

  test('a folded header, which could hide a second one from the check, is refused', () => {
    expect(previewRequest('GET http://preview.invalid/ HTTP/1.1', ['Host: preview.invalid', ' Proxy-Authorization: x'], true)).toMatchObject({ kind: 'refuse' })
  })
})

describe('freshChecks: every connection is answered by a check that began after it asked', () => {
  test('callers during a running check share ONE later check, never the running one', async () => {
    let started = 0
    const gates: (() => void)[] = []
    const check = freshChecks(() => new Promise<number>(res => { const n = ++started; gates.push(() => res(n)) }))
    const a = check()
    const b = check()
    const c = check()
    expect(started).toBe(1)
    gates[0]!()
    expect(await a).toBe(1)
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    expect(started).toBe(2)
    gates[1]!()
    expect(await b).toBe(2)
    expect(await c).toBe(2)
    // Idle again: the next caller starts a fresh one at once.
    const d = check()
    expect(started).toBe(3)
    gates[2]!()
    expect(await d).toBe(3)
  })

  test('a check that throws does not stop the next', async () => {
    let n = 0
    const check = freshChecks(async () => { n++; if (n === 1) throw new Error('lsof failed'); return 'ok' })
    const a = check()
    const b = check()
    await expect(a).rejects.toThrow('lsof failed')
    expect(await b).toBe('ok')
  })
})
