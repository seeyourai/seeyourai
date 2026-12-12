// A per-job filtering proxy for a job's setup step (lib/jobs/setup-phase.ts). It runs in the worker, OUTSIDE the
// sandbox, on loopback only; the setup sandbox may open a connection to this one port and nothing else (job-sandbox.ts),
// and its HTTPS_PROXY points here.
//
// It speaks HTTP CONNECT and nothing else (so HTTPS only, to port 443). For each tunnel it asks:
//   - is the name exactly one of the job's hosts? (no addresses, no other names, no other ports)
//   - does every address the name resolves to lie outside this computer and its private network (allow-hosts.ts)?
// and then connects to the address it checked (never resolving the name a second time), so a name that changes its answer
// between the check and the connection cannot lead the job inside. Every refusal is recorded: the caller fails the setup.

import { createServer, connect, type Server, type Socket } from 'node:net'
import { isInternalAddress, type HostResolver } from './allow-hosts.ts'
import { lookup } from 'node:dns/promises'
import { randomBytes, timingSafeEqual } from 'node:crypto'

/** How the proxy opens a connection to an address it has checked (tests give their own). */
export type Dial = (address: string, port: number) => Socket

export interface EgressProxy {
  port: number
  /** The proxy URL for HTTPS_PROXY, with this job's own credentials in it (a request without them is turned away, uncounted). */
  url: string
  /** Every tunnel refused so far: the host (or what was asked for) and why. */
  refused: { host: string; why: string }[]
  /** Every host a tunnel was opened to, in order. */
  reached: string[]
  close(): Promise<void>
}

const MAX_HEAD = 8 * 1024
const MAX_OPEN = 64
const IDLE_MS = 5 * 60_000
const CONNECT_MS = 10_000
const systemResolver: HostResolver = async host => (await lookup(host, { all: true })).map(a => a.address)

/**
 * Start the proxy for these hosts (already checked by validateAllowHosts), on a free port of 127.0.0.1 and the same port of ::1
 * (so no other program can take the IPv6 side of a port the sandbox lets the job reach). Only requests carrying this job's
 * token are served, and only their refusals count: another local program poking the port cannot fail or steer the job.
 */
export async function startEgressProxy(o: { hosts: readonly string[]; resolve?: HostResolver; dial?: Dial; onEvent?: (line: string) => void }): Promise<EgressProxy> {
  const allowed = new Set(o.hosts.map(h => h.toLowerCase()))
  const resolve = o.resolve ?? systemResolver
  const dial: Dial = o.dial ?? ((address, port) => connect({ host: address, port }))
  const refused: EgressProxy['refused'] = []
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
    refused.push({ host: host.slice(0, 120), why })
    o.onEvent?.(`refused ${host.slice(0, 120)}: ${why}`)
    sock.end(`HTTP/1.1 ${status}\r\ncontent-type: text/plain\r\nconnection: close\r\n\r\nrefused by the job's setup proxy: ${why}\n`)
  }

  const handle = (sock: Socket) => {
    if (open.size >= MAX_OPEN) { sock.destroy(); return }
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
      if (!authed(lines.slice(1))) {
        sock.end('HTTP/1.1 407 Proxy Authentication Required\r\nproxy-authenticate: Basic realm="seeyourai setup"\r\nconnection: close\r\n\r\n')
        return
      }
      void tunnel(sock, lines[0] ?? '', rest)
    }
    sock.on('data', onData)
  }
  const server: Server = createServer(handle)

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
    if (!allowed.has(host)) { refuse(sock, host, 'not one of the hosts this setup may reach'); return }
    if (port !== 443) { refuse(sock, `${host}:${port}`, 'only port 443 is allowed'); return }
    let addrs: string[]
    try { addrs = await resolve(host) } catch { refuse(sock, host, 'does not resolve', '502 Bad Gateway'); return }
    const bad = addrs.find(isInternalAddress)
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
        reached.push(host)
        o.onEvent?.(`connected to ${host}`)
        up.on('close', () => { open.delete(up); sock.destroy() })
        sock.on('close', () => up.destroy())
        up.setTimeout(IDLE_MS, () => up.destroy())
        sock.write('HTTP/1.1 200 Connection established\r\n\r\n')
        if (rest.length) up.write(rest)
        sock.pipe(up)
        up.pipe(sock)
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
    port, refused, reached, url: `http://job:${token}@127.0.0.1:${port}`,
    close: async () => {
      for (const s of open) s.destroy()
      await Promise.all([close(server), ...(v6 ? [close(v6)] : [])])
    },
  }
}
