// A per-job filtering proxy for a job's setup step (lib/jobs/setup-phase.ts). It runs in the worker, OUTSIDE the
// sandbox, on loopback only; the setup sandbox may open a connection to this one port and nothing else (job-sandbox.ts),
// and its HTTPS_PROXY points here.
//
// It speaks HTTP CONNECT and nothing else (so HTTPS only, to port 443). For each tunnel it asks:
//   - is the name exactly one of the job's hosts? (no addresses, no other names, no other ports)
//   - does every address the name resolves to lie outside this computer and its private network (allow-hosts.ts)?
// and then connects to the address it checked (never resolving the name a second time), so a name that changes its answer
// between the check and the connection cannot lead the job inside. Once the tunnel is open it reads the client's first TLS
// message (the ClientHello) before passing a byte on, and requires its server name to be the host it was asked for, so a
// tunnel to a listed host cannot carry a TLS session for another site behind the same address (domain fronting), and a
// hidden (encrypted) name is refused. Every refusal is recorded: the caller fails the setup.
//
// `anyHost` (a job on a computer the owner marked trusted, trusted-computers.ts) skips the first question: any host name on
// port 443 is served, but still never one that resolves inside this computer or its network, nor to any of this computer's own
// interface addresses (a public IPv6 address of its own, say), and never an address. The agent's Claude Code sandbox is pointed
// at it (sandbox.network.httpProxyPort) and sends no credentials, so for the agent it asks for none: the port is on loopback
// only and lives as long as the job. The setup step's any-host proxy does ask for its job's credentials (`auth`).
//
// `preview` (a repo job on a trusted Mac with a preview server, preview-sidecar.ts): the made-up name `preview.invalid` is sent to
// that job's own preview sidecar and nowhere else, as plain HTTP forwarded one request per connection or a CONNECT to port 80
// (preview-route.ts), over the sidecar's one Unix socket (never a TCP port). Before every such connection, and again once it is
// connected, the proxy checks that the socket is there and is the same file both times; if not, the connection is refused. Every
// other request is decided as before: the preview opens no other name, port or address, on loopback or anywhere.
//
// The record of refusals and of hosts reached keeps the first MAX_LOG entries of each (a job that loops cannot grow it without
// bound); `refusedCount` still counts them all.

import { createServer, connect, type Server, type Socket } from 'node:net'
import { isInternalAddress, type HostResolver } from './allow-hosts.ts'
import { isOwnAddress } from './job-caller.ts'
import { lookup } from 'node:dns/promises'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { PREVIEW_HOST, previewRequest, type PreviewRoute } from './preview-route.ts'

/** How the proxy opens a connection to an address it has checked (tests give their own). */
export type Dial = (address: string, port: number) => Socket

export interface EgressProxy {
  port: number
  /** The proxy URL for HTTPS_PROXY, with this job's own credentials in it (a request without them is turned away, uncounted). */
  url: string
  /** The tunnels refused so far (the first MAX_LOG): the host (or what was asked for) and why. */
  refused: { host: string; why: string }[]
  /** How many tunnels were refused in all (refused keeps only the first MAX_LOG). */
  readonly refusedCount: number
  /** The hosts tunnels were opened to, in order (the first MAX_LOG). */
  reached: string[]
  close(): Promise<void>
}

/** The most entries `refused` and `reached` keep each. */
export const MAX_LOG = 200
const MAX_HEAD = 8 * 1024
/** The most connections held at once, both sides counted (a tunnel is two). An install keeps dozens open to its registry
 *  while it fetches from another computer, so this is well above that; it only bounds a job that loops. */
export const MAX_OPEN = 512
const IDLE_MS = 5 * 60_000
const CONNECT_MS = 10_000
/** The most of a ClientHello the proxy holds before deciding (a real one is well under this). */
export const MAX_HELLO = 16 * 1024
/** How long a client has, after the tunnel opens, to send its ClientHello. */
const HELLO_MS = 10_000
/** encrypted_client_hello (RFC 9849), and the older encrypted_server_name draft: both hide the name the proxy must check. */
const ECH_EXTENSIONS = new Set([0xfe0d, 0xffce])

export type ClientHello =
  | { kind: 'more' } // not all of it yet: read on
  | { kind: 'hello'; sni: string | null; ech: boolean }
  | { kind: 'bad'; why: string }

/**
 * Read the start of a TLS stream: the ClientHello, which may be split over several handshake records, and from it the
 * server_name (host_name) and whether it carries encrypted_client_hello. Pure; anything malformed is 'bad', and anything
 * bigger than MAX_HELLO is 'bad' too (the caller then refuses, it never waits on).
 */
export function readClientHello(buf: Uint8Array): ClientHello {
  // Join the handshake fragments of the leading records.
  const parts: Uint8Array[] = []
  let have = 0
  let need = -1 // the whole handshake message, header included, once known
  let at = 0
  while (need < 0 || have < need) {
    if (buf.length - at < 5) return buf.length > MAX_HELLO ? { kind: 'bad', why: 'ClientHello too large' } : { kind: 'more' }
    if (buf[at] !== 22) return { kind: 'bad', why: at === 0 ? 'not a TLS handshake' : 'record other than a handshake inside the ClientHello' }
    if (buf[at + 1] !== 3) return { kind: 'bad', why: 'not a TLS record' }
    const len = (buf[at + 3]! << 8) | buf[at + 4]!
    if (len === 0 || len > 16384) return { kind: 'bad', why: 'bad TLS record length' }
    if (at + 5 + len > MAX_HELLO) return { kind: 'bad', why: 'ClientHello too large' }
    if (buf.length < at + 5 + len) return { kind: 'more' }
    parts.push(buf.subarray(at + 5, at + 5 + len))
    have += len
    at += 5 + len
    if (need < 0 && have >= 4) {
      const head = joined(parts, 4)
      if (head[0] !== 1) return { kind: 'bad', why: 'first handshake message is not a ClientHello' }
      need = 4 + ((head[1]! << 16) | (head[2]! << 8) | head[3]!)
      if (need > MAX_HELLO) return { kind: 'bad', why: 'ClientHello too large' }
    }
  }
  if (have > need) return { kind: 'bad', why: 'more than the ClientHello in its records' }
  return parseHelloBody(joined(parts, need).subarray(4))
}

function joined(parts: Uint8Array[], n: number): Uint8Array {
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) { if (o >= n) break; const take = p.subarray(0, n - o); out.set(take, o); o += take.length }
  return out
}

function parseHelloBody(b: Uint8Array): ClientHello {
  const bad = (why: string): ClientHello => ({ kind: 'bad', why })
  let i = 2 + 32 // legacy_version, random
  if (b.length < i + 1) return bad('ClientHello cut short')
  i += 1 + b[i]! // session id
  if (b.length < i + 2) return bad('ClientHello cut short')
  i += 2 + ((b[i]! << 8) | b[i + 1]!) // cipher suites
  if (b.length < i + 1) return bad('ClientHello cut short')
  i += 1 + b[i]! // compression methods
  if (i > b.length) return bad('ClientHello cut short')
  if (i === b.length) return { kind: 'hello', sni: null, ech: false } // no extensions at all
  if (b.length < i + 2) return bad('ClientHello cut short')
  const extEnd = i + 2 + ((b[i]! << 8) | b[i + 1]!)
  if (extEnd !== b.length) return bad('ClientHello extensions do not fill it')
  i += 2
  const seen = new Set<number>()
  let sni: string | null = null
  let ech = false
  while (i < extEnd) {
    if (extEnd - i < 4) return bad('ClientHello extension cut short')
    const type = (b[i]! << 8) | b[i + 1]!
    const len = (b[i + 2]! << 8) | b[i + 3]!
    const body = b.subarray(i + 4, i + 4 + len)
    if (i + 4 + len > extEnd) return bad('ClientHello extension cut short')
    if (seen.has(type)) return bad('a ClientHello extension appears twice')
    seen.add(type)
    if (ECH_EXTENSIONS.has(type)) ech = true
    if (type === 0) {
      const got = serverName(body)
      if (typeof got !== 'string') return bad(got.why)
      sni = got
    }
    i += 4 + len
  }
  return { kind: 'hello', sni, ech }
}

/** The one host_name of a server_name extension. */
function serverName(b: Uint8Array): string | { why: string } {
  if (b.length < 2 || ((b[0]! << 8) | b[1]!) !== b.length - 2) return { why: 'malformed server_name' }
  let name: string | null = null
  for (let i = 2; i < b.length;) {
    if (b.length - i < 3) return { why: 'malformed server_name' }
    const type = b[i]!
    const len = (b[i + 1]! << 8) | b[i + 2]!
    if (i + 3 + len > b.length) return { why: 'malformed server_name' }
    if (type === 0) {
      if (name !== null) return { why: 'more than one server name' }
      const raw = b.subarray(i + 3, i + 3 + len)
      if (!len || raw.some(c => c <= 0x20 || c >= 0x7f)) return { why: 'server name is not a plain host name' }
      name = Buffer.from(raw).toString('latin1')
    }
    i += 3 + len
  }
  return name ?? { why: 'no host name in server_name' }
}

/** Why this ClientHello may not go to `host`, or null when its server name is that host. */
export function helloRefusal(hello: { sni: string | null; ech: boolean }, host: string): string | null {
  if (hello.ech) return 'the TLS ClientHello hides its server name (encrypted_client_hello)'
  if (hello.sni === null) return 'the TLS ClientHello names no server'
  const norm = (h: string) => h.toLowerCase().replace(/\.$/, '')
  if (norm(hello.sni) !== norm(host)) return `the TLS ClientHello names ${hello.sni.slice(0, 120)}, not ${host}`
  return null
}
const systemResolver: HostResolver = async host => (await lookup(host, { all: true })).map(a => a.address)

/**
 * Start the proxy for these hosts (already checked by validateAllowHosts), on a free port of 127.0.0.1 and the same port of ::1
 * (so no other program can take the IPv6 side of a port the sandbox lets the job reach). Only requests carrying this job's
 * token are served, and only their refusals count: another local program poking the port cannot fail or steer the job.
 */
export async function startEgressProxy(o: {
  hosts: readonly string[]
  /** Any public host name (a trusted computer's job): no list. */
  anyHost?: boolean
  /** Ask for this job's credentials. Default: yes, but not for an any-host proxy (Claude Code's sandbox sends none). */
  auth?: boolean
  resolve?: HostResolver
  dial?: Dial
  /** Is this address one of this computer's own (its interfaces)? Default: job-caller.ts isOwnAddress. Tests give their own. */
  ownAddress?: (address: string) => boolean
  /** Connections held at once (default MAX_OPEN). Tests give a small one. */
  maxOpen?: number
  /** This job's preview sidecar: `preview.invalid` goes there and nowhere else (preview-route.ts). */
  preview?: PreviewRoute
  /** How the proxy connects to the preview (tests give their own). Default: the socket path. */
  dialPreview?: (target: { socket: string }) => Socket
  onEvent?: (line: string) => void
}): Promise<EgressProxy> {
  if (o.anyHost && o.hosts.length) throw new Error('an any-host proxy takes no host list')
  const needAuth = o.auth ?? !o.anyHost
  const allowed = new Set(o.hosts.map(h => h.toLowerCase()))
  const resolve = o.resolve ?? systemResolver
  const own = o.ownAddress ?? isOwnAddress
  const dial: Dial = o.dial ?? ((address, port) => connect({ host: address, port }))
  const refused: EgressProxy['refused'] = []
  let refusedCount = 0
  const noteRefused = (host: string, why: string) => { refusedCount++; if (refused.length < MAX_LOG) refused.push({ host: host.slice(0, 120), why }) }
  const reached: string[] = []
  const open = new Set<Socket>()
  const token = randomBytes(18).toString('hex')
  const expected = Buffer.from(`Basic ${Buffer.from(`job:${token}`).toString('base64')}`)
  const authed = (headers: string[]): boolean => {
    const h = headers.find(l => /^proxy-authorization:/i.test(l))
    const got = Buffer.from(h ? h.slice(h.indexOf(':') + 1).trim() : '')
    return got.length === expected.length && timingSafeEqual(got, expected)
  }
  const refuse = (sock: Socket, host: string, why: string, status = '403 Forbidden') => {
    noteRefused(host, why)
    if (refusedCount <= MAX_LOG) o.onEvent?.(`refused ${host.slice(0, 120)}: ${why}`)
    sock.end(`HTTP/1.1 ${status}\r\ncontent-type: text/plain\r\nconnection: close\r\n\r\nrefused by the job's proxy: ${why}\n`)
  }

  let toldFull = false
  const handle = (sock: Socket) => {
    if (open.size >= (o.maxOpen ?? MAX_OPEN)) {
      // Said, not silent: the install only sees a closed connection. Not a refusal: nothing was asked for yet.
      if (!toldFull) { toldFull = true; o.onEvent?.(`too many connections at once (over ${o.maxOpen ?? MAX_OPEN}): some were closed`) }
      sock.on('error', () => {})
      sock.end('HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\n\r\n', () => sock.destroy())
      return
    }
    open.add(sock)
    sock.on('close', () => open.delete(sock))
    sock.on('error', () => {})
    sock.setTimeout(IDLE_MS, () => sock.destroy())
    let head = Buffer.alloc(0)
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk])
      const end = head.indexOf('\r\n\r\n')
      if (end < 0) {
        if (head.length > MAX_HEAD) { sock.removeListener('data', onData); sock.destroy() } // never counted: it may not be the job's
        return
      }
      sock.removeListener('data', onData)
      sock.pause()
      const rest = head.subarray(end + 4)
      const lines = head.subarray(0, end).toString('latin1').split('\r\n')
      if (needAuth && !authed(lines.slice(1))) {
        sock.end('HTTP/1.1 407 Proxy Authentication Required\r\nproxy-authenticate: Basic realm="seeyourai setup"\r\nconnection: close\r\n\r\n')
        return
      }
      if (o.preview) {
        const p = previewRequest(lines[0] ?? '', lines.slice(1), true)
        if (p.kind === 'refuse') { refuse(sock, PREVIEW_HOST, p.why, p.status); return }
        if (p.kind !== 'other') { void toPreview(sock, p, rest); return }
      }
      void tunnel(sock, lines[0] ?? '', rest)
    }
    sock.on('data', onData)
  }
  const server: Server = createServer(handle)

  const dialPreview = o.dialPreview ?? ((t: { socket: string }) => connect({ path: t.socket }))
  const checkPreview = () => o.preview!.check().catch((e: unknown) => ({ ok: false as const, why: `could not check the preview's socket (${e instanceof Error ? e.message : String(e)})` }))
  /**
   * A request for the job's own preview: its socket checked to be the sidecar's now, connected, and checked AGAIN to be that same
   * socket (the same file, never replaced in between) before any byte goes either way; then passed on to it and nowhere else.
   */
  const toPreview = async (sock: Socket, p: { kind: 'tunnel' } | { kind: 'forward'; head: Buffer }, rest: Buffer) => {
    const before = await checkPreview()
    if (sock.destroyed) return
    if (!before.ok) { refuse(sock, PREVIEW_HOST, before.why, '502 Bad Gateway'); return }
    const up = dialPreview(o.preview!.target())
    open.add(up)
    let connected = false
    const slow = setTimeout(() => up.destroy(new Error('connect timed out')), CONNECT_MS)
    up.on('error', () => {
      clearTimeout(slow)
      open.delete(up)
      if (connected) sock.destroy()
      else sock.end('HTTP/1.1 502 Bad Gateway\r\ncontent-type: text/plain\r\nconnection: close\r\n\r\nthe preview server is not answering (see .seeyourai-preview/preview.log)\n')
    })
    up.once('connect', () => {
      clearTimeout(slow)
      void (async () => {
        // What was connected to must be the socket that was checked: had it been swapped (for a link to another program's
        // socket) and back, it would be another file now. Nothing is read from or written to it until then.
        const after = await checkPreview()
        if (sock.destroyed || up.destroyed) { up.destroy(); open.delete(up); return }
        if (!after.ok || after.id !== before.id) {
          up.destroy()
          open.delete(up)
          refuse(sock, PREVIEW_HOST, after.ok ? 'the preview\'s socket changed while it was being reached' : after.why, '502 Bad Gateway')
          return
        }
        connected = true
        up.on('close', () => { open.delete(up); sock.destroy() })
        sock.on('close', () => up.destroy())
        up.setTimeout(IDLE_MS, () => up.destroy())
        if (p.kind === 'tunnel') sock.write('HTTP/1.1 200 Connection established\r\n\r\n')
        else up.write(p.head)
        if (rest.length) up.write(rest)
        sock.pipe(up)
        up.pipe(sock)
        sock.resume()
      })()
    })
  }

  const tunnel = async (sock: Socket, line: string, rest: Buffer) => {
    const m = /^CONNECT ([^\s:]+|\[[0-9a-fA-F:.]+\]):(\d{1,5}) HTTP\/1\.[01]$/.exec(line)
    if (!m) {
      const target = /^[A-Z]+ (\S{0,120})/.exec(line)?.[1] ?? '(request)'
      refuse(sock, target, 'only HTTPS through CONNECT is allowed (plain HTTP is not)', '405 Method Not Allowed')
      return
    }
    const host = m[1]!.toLowerCase().replace(/\.$/, '')
    const port = Number(m[2])
    if (/^\[|^\d+\.\d+\.\d+\.\d+$/.test(host)) { refuse(sock, host, 'an address, not a host name on the list'); return }
    if (!o.anyHost && !allowed.has(host)) { refuse(sock, host, 'not one of the hosts this setup may reach'); return }
    if (port !== 443) { refuse(sock, `${host}:${port}`, 'only port 443 is allowed'); return }
    let addrs: string[]
    try { addrs = await resolve(host) } catch { refuse(sock, host, 'does not resolve', '502 Bad Gateway'); return }
    const bad = addrs.find(a => isInternalAddress(a) || own(a))
    if (!addrs.length) { refuse(sock, host, 'resolves to nothing', '502 Bad Gateway'); return }
    if (bad) { refuse(sock, host, `resolves to ${bad}, an address on this computer or its private network`); return }
    // Each checked address in turn (a name often has IPv6 addresses this computer has no route to), never a fresh lookup.
    const attempt = (i: number) => {
      if (sock.destroyed) return
      if (i >= addrs.length) { sock.end('HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n'); return }
      const up = dial(addrs[i]!, port)
      open.add(up)
      let connected = false
      const slow = setTimeout(() => up.destroy(new Error('connect timed out')), CONNECT_MS)
      up.once('error', () => { clearTimeout(slow); open.delete(up); if (connected) sock.destroy(); else attempt(i + 1) })
      up.once('connect', () => {
        connected = true
        clearTimeout(slow)
        if (reached.length < MAX_LOG) { reached.push(host); o.onEvent?.(`connected to ${host}`) }
        up.on('close', () => { open.delete(up); sock.destroy() })
        sock.on('close', () => up.destroy())
        up.setTimeout(IDLE_MS, () => up.destroy())
        sock.write('HTTP/1.1 200 Connection established\r\n\r\n')
        // Nothing goes on until the ClientHello is read and names this computer.
        let hello = Buffer.from(rest)
        const shut = (why: string) => {
          sock.removeListener('data', onHello)
          clearTimeout(late)
          noteRefused(host, why)
          if (refusedCount <= MAX_LOG) o.onEvent?.(`refused ${host}: ${why}`)
          sock.destroy()
          up.destroy()
        }
        const check = () => {
          const r = readClientHello(hello)
          if (r.kind === 'more') { if (hello.length > MAX_HELLO) shut('not a TLS ClientHello it can check (ClientHello too large)'); return }
          if (r.kind === 'bad') { shut(`not a TLS ClientHello it can check (${r.why})`); return }
          const no = helloRefusal(r, host)
          if (no) { shut(no); return }
          sock.removeListener('data', onHello)
          clearTimeout(late)
          sock.pause()
          up.write(hello)
          sock.pipe(up)
          up.pipe(sock)
          sock.resume()
        }
        const onHello = (chunk: Buffer) => { hello = Buffer.concat([hello, chunk]); check() }
        const late = setTimeout(() => shut('no TLS ClientHello in time'), HELLO_MS)
        sock.once('close', () => clearTimeout(late))
        sock.on('data', onHello)
        if (hello.length) check()
        sock.resume()
      })
    }
    attempt(0)
  }

  const listen = (srv: Server, host: string, port: number) => new Promise<number>((res, rej) => {
    srv.once('error', rej)
    srv.listen(port, host, () => { srv.removeListener('error', rej); const a = srv.address(); res(typeof a === 'object' && a ? a.port : 0) })
  })
  const close = (srv: Server) => new Promise<void>(res => srv.close(() => res()))
  let port = 0
  let v6: Server | null = null
  for (let tries = 0; ; tries++) {
    port = await listen(server, '127.0.0.1', 0)
    const six = createServer(handle)
    try { await listen(six, '::1', port); v6 = six; break } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT') break // no IPv6 loopback here: nobody can take it either
      await close(server)
      if (tries >= 10) throw new Error(`could not hold one port on both 127.0.0.1 and ::1 (${code ?? 'error'})`)
    }
  }
  return {
    port, refused, reached, get refusedCount() { return refusedCount }, url: needAuth ? `http://job:${token}@127.0.0.1:${port}` : `http://127.0.0.1:${port}`,
    close: async () => {
      for (const s of open) s.destroy()
      await Promise.all([close(server), ...(v6 ? [close(v6)] : [])])
    },
  }
}
