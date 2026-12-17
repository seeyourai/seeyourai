// The setup proxy's TLS server-name check (lib/jobs/egress-proxy.ts): the ClientHello parser on hand-built bytes, and the
// proxy itself with a stand-in upstream that records every byte it is sent. Invented names, loopback only, no real network.

import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { helloRefusal, MAX_HELLO, readClientHello, startEgressProxy, type Dial } from '../src/lib/jobs/egress-proxy.ts'

// ------------------------------------------------------------------ building a ClientHello by hand

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff]
const u24 = (n: number) => [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
const ascii = (s: string) => [...Buffer.from(s, 'latin1')]
const ext = (type: number, body: number[]) => [...u16(type), ...u16(body.length), ...body]
const sniEntry = (name: string, type = 0) => [type, ...u16(name.length), ...ascii(name)]
const sniExt = (...entries: number[][]) => { const list = entries.flat(); return ext(0, [...u16(list.length), ...list]) }
const ECH = ext(0xfe0d, [0, 0, 1, 0, 1, 7, 0, 0, 0, 0])
const ALPN = ext(16, [0, 3, 2, ...ascii('h2')])

/** A ClientHello handshake message (header included) with these extensions; null = no extensions block at all. */
function handshake(exts: number[][] | null): number[] {
  const body = [
    3, 3, ...new Array(32).fill(7), // legacy_version, random
    32, ...new Array(32).fill(9), // session id
    ...u16(4), 0x13, 0x01, 0x13, 0x02, // cipher suites
    1, 0, // compression: null
    ...(exts === null ? [] : [...u16(exts.flat().length), ...exts.flat()]),
  ]
  return [1, ...u24(body.length), ...body]
}

/** Wrap handshake bytes in TLS records, cut at `cuts` (offsets into the handshake bytes). */
function records(hs: number[], cuts: number[] = []): Buffer {
  const out: number[] = []
  let from = 0
  for (const to of [...cuts, hs.length]) { const frag = hs.slice(from, to); out.push(22, 3, 1, ...u16(frag.length), ...frag); from = to }
  return Buffer.from(out)
}

const hello = (exts: number[][] | null, cuts?: number[]) => records(handshake(exts), cuts)

// ------------------------------------------------------------------ the parser

describe('readClientHello', () => {
  test('a good ClientHello: its server name, no ECH', () => {
    expect(readClientHello(hello([ALPN, sniExt(sniEntry('registry.example.org'))]))).toEqual({ kind: 'hello', sni: 'registry.example.org', ech: false })
  })

  test('another server name is read as it is (the check is helloRefusal)', () => {
    const r = readClientHello(hello([sniExt(sniEntry('other.example.net'))]))
    expect(r).toEqual({ kind: 'hello', sni: 'other.example.net', ech: false })
  })

  test('no server_name extension, or no extensions at all: sni is null', () => {
    expect(readClientHello(hello([ALPN]))).toEqual({ kind: 'hello', sni: null, ech: false })
    expect(readClientHello(hello(null))).toEqual({ kind: 'hello', sni: null, ech: false })
  })

  test('encrypted_client_hello (and the older encrypted server name) is seen', () => {
    expect(readClientHello(hello([sniExt(sniEntry('registry.example.org')), ECH]))).toEqual({ kind: 'hello', sni: 'registry.example.org', ech: true })
    expect(readClientHello(hello([ext(0xffce, [1, 2, 3])]))).toMatchObject({ kind: 'hello', ech: true })
  })

  test('truncated: asks for more at every cut, never guesses', () => {
    const full = hello([ALPN, sniExt(sniEntry('registry.example.org'))])
    for (let n = 0; n < full.length; n++) expect(readClientHello(full.subarray(0, n))).toEqual({ kind: 'more' })
  })

  test('one ClientHello over several records is put back together, at any cut', () => {
    const hs = handshake([ALPN, sniExt(sniEntry('registry.example.org'))])
    for (const cuts of [[1], [3], [4], [40], [hs.length - 1], [2, 50, 60]]) {
      const buf = records(hs, cuts)
      expect(readClientHello(buf)).toEqual({ kind: 'hello', sni: 'registry.example.org', ech: false })
      for (let n = 0; n < buf.length; n++) expect(readClientHello(buf.subarray(0, n)).kind).toBe('more')
    }
  })

  test('bytes after the ClientHello records (the rest of the stream) do not matter', () => {
    const buf = Buffer.concat([hello([sniExt(sniEntry('registry.example.org'))]), Buffer.from([20, 3, 3, 0, 1, 1, 23, 3, 3, 0, 2, 9, 9])])
    expect(readClientHello(buf)).toEqual({ kind: 'hello', sni: 'registry.example.org', ech: false })
  })

  test('oversized: a declared handshake or record past the cap is refused before it is all there', () => {
    const big = [1, ...u24(MAX_HELLO), 3, 3]
    expect(readClientHello(Buffer.from([22, 3, 1, ...u16(big.length), ...big]))).toMatchObject({ kind: 'bad', why: 'ClientHello too large' })
    // Many records whose total passes the cap.
    const padded = handshake([sniExt(sniEntry('registry.example.org')), ext(21, new Array(MAX_HELLO).fill(0))])
    const cuts = Array.from({ length: Math.floor(padded.length / 4000) }, (_, i) => (i + 1) * 4000)
    expect(readClientHello(records(padded, cuts))).toMatchObject({ kind: 'bad', why: 'ClientHello too large' })
    expect(readClientHello(Buffer.from([22, 3, 1, ...u16(16385)]))).toMatchObject({ kind: 'bad' })
  })

  test('not TLS, not a ClientHello, or malformed: bad', () => {
    expect(readClientHello(Buffer.from('GET / HTTP/1.1\r\nhost: x\r\n\r\n'))).toMatchObject({ kind: 'bad', why: 'not a TLS handshake' })
    expect(readClientHello(Buffer.from([22, 3, 1, 0, 4, 2, 0, 0, 0]))).toMatchObject({ kind: 'bad', why: 'first handshake message is not a ClientHello' })
    const hs = handshake([sniExt(sniEntry('registry.example.org'))])
    // An alert record in the middle of a split ClientHello.
    expect(readClientHello(Buffer.concat([records(hs.slice(0, 10)), Buffer.from([21, 3, 1, 0, 2, 2, 40])]))).toMatchObject({ kind: 'bad' })
    // Two host names, a duplicated extension, a name with a space, an extension running off the end.
    expect(readClientHello(hello([sniExt(sniEntry('registry.example.org'), sniEntry('other.example.net'))]))).toMatchObject({ kind: 'bad', why: 'more than one server name' })
    expect(readClientHello(hello([sniExt(sniEntry('registry.example.org')), sniExt(sniEntry('other.example.net'))]))).toMatchObject({ kind: 'bad' })
    expect(readClientHello(hello([sniExt(sniEntry('registry.example.org '))]))).toMatchObject({ kind: 'bad' })
    expect(readClientHello(hello([[0, 0, 0, 40, 0, 1]]))).toMatchObject({ kind: 'bad' })
    // A handshake length shorter than its fields.
    expect(readClientHello(Buffer.from([22, 3, 1, 0, 8, 1, 0, 0, 4, 3, 3, 0, 0]))).toMatchObject({ kind: 'bad' })
  })
})

describe('helloRefusal', () => {
  test('the same host passes: any case, a trailing dot on either side', () => {
    expect(helloRefusal({ sni: 'registry.example.org', ech: false }, 'registry.example.org')).toBeNull()
    expect(helloRefusal({ sni: 'Registry.Example.ORG.', ech: false }, 'registry.example.org')).toBeNull()
  })
  test('another name, no name, or ECH: refused, with the reason', () => {
    expect(helloRefusal({ sni: 'other.example.net', ech: false }, 'registry.example.org')).toContain('names other.example.net')
    expect(helloRefusal({ sni: 'sub.registry.example.org', ech: false }, 'registry.example.org')).toContain('names sub.registry.example.org')
    expect(helloRefusal({ sni: null, ech: false }, 'registry.example.org')).toContain('names no server')
    expect(helloRefusal({ sni: 'registry.example.org', ech: true }, 'registry.example.org')).toContain('encrypted_client_hello')
  })
})

// ------------------------------------------------------------------ the proxy, with a recording upstream

/** A stand-in upstream that keeps every byte it is sent and answers "ok" to the first. */
async function recorder() {
  const got: Buffer[] = []
  const conns: Socket[] = []
  const server: Server = createServer(s => { conns.push(s); s.on('error', () => {}); s.once('data', () => s.write('ok')); s.on('data', (c: Buffer) => got.push(c)) })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as { port: number }).port
  const dial: Dial = () => connect({ host: '127.0.0.1', port })
  return { got: () => Buffer.concat(got), conns, dial, stop: () => new Promise<void>(r => { for (const c of conns) c.destroy(); server.close(() => r()) }) }
}

const resolve = async () => ['203.0.113.10'] // a documentation address; the stand-in dial ignores it

/** Open a tunnel to `host`, send `bytes` once it is open (in pieces, `pieces` apart), and return what came back. */
async function through(p: { port: number; url: string }, host: string, bytes: Buffer, pieces = 1): Promise<string> {
  const u = new URL(p.url)
  const auth = `proxy-authorization: Basic ${Buffer.from(`${u.username}:${u.password}`).toString('base64')}`
  return await new Promise<string>(res => {
    const s = connect({ host: '127.0.0.1', port: p.port }, () => s.write(`CONNECT ${host}:443 HTTP/1.1\r\n${auth}\r\n\r\n`))
    let got = ''
    let sent = false
    s.on('data', async c => {
      got += c.toString('latin1')
      if (sent || !got.includes('\r\n\r\n')) return
      sent = true
      const step = Math.ceil(bytes.length / pieces)
      for (let i = 0; i < bytes.length; i += step) { s.write(bytes.subarray(i, i + step)); await Bun.sleep(5) }
    })
    s.on('close', () => res(got))
    s.on('error', () => res(got)) // a refused tunnel may close while the rest is still being written
  })
}

needs('listen').describe('the setup proxy checks the TLS server name', () => {
  test('the right name: the ClientHello and what follows reach the upstream exactly, in pieces or whole', async () => {
    const up = await recorder()
    const p = await startEgressProxy({ hosts: ['registry.example.org'], resolve, dial: up.dial })
    try {
      const ch = hello([ALPN, sniExt(sniEntry('Registry.example.org.'))], [30])
      const tail = Buffer.from([23, 3, 3, 0, 3, 1, 2, 3])
      const send = Buffer.concat([ch, tail])
      const pending = through(p, 'registry.example.org', send, 7)
      // The upstream answers "ok" to its first bytes; close once everything is in.
      while (up.got().length < send.length) await Bun.sleep(5)
      expect(up.got().equals(send)).toBe(true)
      for (const c of up.conns) c.end()
      expect(await pending).toContain('ok')
      expect(p.refused).toEqual([])
    } finally { await p.close(); await up.stop() }
  })

  test('the ClientHello sent in the same packet as the CONNECT is checked too', async () => {
    const up = await recorder()
    const p = await startEgressProxy({ hosts: ['registry.example.org'], resolve, dial: up.dial })
    try {
      const u = new URL(p.url)
      const auth = `proxy-authorization: Basic ${Buffer.from(`${u.username}:${u.password}`).toString('base64')}`
      const ask = (sni: string) => new Promise<void>(res => {
        const s = connect({ host: '127.0.0.1', port: p.port }, () => s.write(Buffer.concat([Buffer.from(`CONNECT registry.example.org:443 HTTP/1.1\r\n${auth}\r\n\r\n`), hello([sniExt(sniEntry(sni))])])))
        s.on('data', () => {})
        s.on('close', () => res())
        s.on('error', () => res())
      })
      await ask('other.example.net')
      expect(p.refused.map(r => r.why)).toEqual(['the TLS ClientHello names other.example.net, not registry.example.org'])
      expect(up.got().length).toBe(0)
    } finally { await p.close(); await up.stop() }
  })

  test('refused and closed, nothing passed on: another name, no name, ECH, not TLS, oversized', async () => {
    const up = await recorder()
    const p = await startEgressProxy({ hosts: ['registry.example.org'], resolve, dial: up.dial })
    try {
      const cases: [Buffer, string][] = [
        [hello([sniExt(sniEntry('other.example.net'))]), 'names other.example.net'],
        [hello([ALPN]), 'names no server'],
        [hello([sniExt(sniEntry('registry.example.org')), ECH]), 'encrypted_client_hello'],
        [Buffer.from('GET /pkg HTTP/1.1\r\nhost: registry.example.org\r\n\r\n'), 'not a TLS handshake'],
        [records(handshake([sniExt(sniEntry('registry.example.org')), ext(21, new Array(MAX_HELLO).fill(0))]), [4000, 8000, 12000, 16000]), 'too large'],
      ]
      for (const [bytes, why] of cases) {
        const got = await through(p, 'registry.example.org', bytes, 3)
        expect(got).toStartWith('HTTP/1.1 200 Connection established\r\n\r\n')
        expect(got).not.toContain('ok')
        expect(p.refused.at(-1)).toMatchObject({ host: 'registry.example.org' })
        expect(p.refused.at(-1)!.why).toContain(why)
      }
      expect(p.refused).toHaveLength(cases.length)
      expect(up.got().length).toBe(0)
    } finally { await p.close(); await up.stop() }
  })

  test('a real TLS client naming the host gets its ClientHello parsed (bytes from node:tls, not hand-built)', async () => {
    const up = await recorder()
    const p = await startEgressProxy({ hosts: ['registry.example.org'], resolve, dial: up.dial })
    try {
      const u = new URL(p.url)
      const auth = `proxy-authorization: Basic ${Buffer.from(`${u.username}:${u.password}`).toString('base64')}`
      for (const sni of ['registry.example.org', 'other.example.net']) {
        await new Promise<void>(res => {
          const s = connect({ host: '127.0.0.1', port: p.port }, () => s.write(`CONNECT registry.example.org:443 HTTP/1.1\r\n${auth}\r\n\r\n`))
          s.once('data', () => {
            const t = tlsConnect({ socket: s, servername: sni, rejectUnauthorized: false })
            t.on('error', () => res())
            t.on('close', () => res())
          })
          s.on('error', () => res())
          // The recorder never answers TLS: once it has the hello, end it. The refused one is ended by the proxy
          // itself; the recorder still holds the first hello then, and ending it here would beat the refusal.
          const wait = setInterval(() => { if (sni === 'registry.example.org' && up.got().length) { clearInterval(wait); for (const c of up.conns) c.destroy() } }, 5)
          s.on('close', () => { clearInterval(wait); res() })
        })
      }
      expect(readClientHello(up.got())).toMatchObject({ kind: 'hello', sni: 'registry.example.org', ech: false })
      expect(p.refused.map(r => r.why)).toEqual(['the TLS ClientHello names other.example.net, not registry.example.org'])
    } finally { await p.close(); await up.stop() }
  })
})
