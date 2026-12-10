// A request with no peer address is a network request. A header a caller can send never
// makes a request local or https; only a loopback peer (the Tailscale Serve path) may say it.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { mkdtempSync } from './tmp'
import { clientAddress, isDirectLocal } from '../src/lib/access/caller.ts'
import { forwardedHttps, isLoopback, isOwnOrigin } from '../src/lib/access/request-guard.ts'
import { judgePeer } from '../src/lib/access/peer-access.ts'

const req = (h: Record<string, string> = {}) => new Request('http://demo-host:4300/api/x', { headers: h })

describe('no peer address', () => {
  test('is not loopback, not direct-local, and is refused by the peer check', () => {
    for (const p of [undefined, null, '']) {
      expect(isLoopback(p)).toBe(false)
      expect(isDirectLocal(req(), p)).toBe(false)
      expect(judgePeer(p).trusted).toBe(false)
    }
    expect(clientAddress(req({ 'x-forwarded-for': '203.0.113.9' }), undefined)).toBeNull()
  })
  test('x-forwarded-proto is ignored', () => {
    expect(forwardedHttps(req({ 'x-forwarded-proto': 'https' }), undefined)).toBe(false)
    expect(forwardedHttps(req({ 'x-forwarded-proto': 'https' }), null)).toBe(false)
  })
})

describe('forwarded headers', () => {
  const spoof = req({ 'x-forwarded-proto': 'https', 'x-forwarded-for': '127.0.0.1', host: 'localhost' })
  test('from a network peer are ignored', () => {
    expect(forwardedHttps(spoof, '203.0.113.9')).toBe(false)
    expect(forwardedHttps(spoof, '100.101.102.3')).toBe(false)
    expect(isDirectLocal(spoof, '203.0.113.9')).toBe(false)
    expect(clientAddress(spoof, '203.0.113.9')).toBe('203.0.113.9')
  })
  test('a network peer claiming https does not change how an http origin is judged', () => {
    const r = req({ host: 'demo-host', origin: 'http://demo-host', 'x-forwarded-proto': 'https' })
    expect(isOwnOrigin(r, '100.101.102.3')).toBe(true) // the header is ignored: http page, http host
    expect(isOwnOrigin(r, undefined)).toBe(true)
    expect(isOwnOrigin(r, '127.0.0.1')).toBe(false) // serve path: https, so an http origin is wrong
  })
  test('loopback is still local, and the serve path still counts as https', () => {
    expect(isDirectLocal(req({ host: '127.0.0.1:4300' }), '127.0.0.1')).toBe(true)
    expect(isDirectLocal(req({ host: '127.0.0.1:4300' }), '::1')).toBe(true)
    expect(forwardedHttps(req({ 'x-forwarded-proto': 'https' }), '127.0.0.1')).toBe(true)
    expect(forwardedHttps(req({ 'x-forwarded-proto': 'https' }), '::ffff:127.0.0.1')).toBe(true)
    expect(forwardedHttps(req(), '127.0.0.1')).toBe(false)
  })
})

describe('web-routes: session cookie Secure flag follows the real scheme', () => {
  const home = mkdtempSync(join(tmpdir(), 'syai-loopback-'))
  afterAll(() => rmSync(home, { recursive: true, force: true }))
  const route = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [] })
  const logout = async (peerIp?: string) => {
    const res = (await route(new Request('http://demo-host/auth/logout', { method: 'POST', headers: { 'x-forwarded-proto': 'https', host: 'demo-host' } }), peerIp === undefined ? {} : { peerIp }))!
    return res.headers.get('set-cookie') ?? ''
  }
  test('no peer address: x-forwarded-proto is ignored, the cookie is not Secure', async () => {
    expect(await logout()).not.toContain('Secure')
  })
  test('a network peer: ignored too', async () => {
    expect(await logout('100.101.102.3')).not.toContain('Secure')
  })
  test('loopback (the Tailscale Serve path): Secure', async () => {
    expect(await logout('127.0.0.1')).toContain('Secure')
  })
})

describe('mail ingest: who a POST came from', () => {
  const home = mkdtempSync(join(tmpdir(), 'syai-loopback-mail-'))
  afterAll(() => rmSync(home, { recursive: true, force: true }))
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  writeFileSync(join(botsDir, 'helperbot.env'), '')
  const route = webRoute({ port: 0, seeyouraiHome: home, botsDir, hasSession: async () => false, remotePeers: async () => [] })
  const post = async (ctx: Record<string, unknown>, headers: Record<string, string> = {}) => {
    const res = (await route(new Request('http://127.0.0.1/api/mail', {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ from: 'otherbot@demo-peer', to: 'helperbot', body: 'hi', id: `m${Math.random().toString(16).slice(2, 8)}` }),
    }), ctx))!
    expect(res.status).toBe(200)
    const out = (await res.json()) as { delivered: { from: string; unverified?: boolean } }
    return out.delivered
  }
  test('no peer address (sign-in off): stored unverified, the claimed host is not trusted', async () => {
    const m = await post({})
    expect(m.unverified).toBe(true)
    expect(m.from).toBe('otherbot@unverified')
  })
  test('a forwarded loopback caller (Serve path) is unverified, not the daemon itself', async () => {
    const m = await post({ peerIp: '127.0.0.1' }, { 'x-forwarded-for': '203.0.113.9', host: 'demo-host.example' })
    expect(m.unverified).toBe(true)
  })
  test('a tailnet IP that is no known peer: unverified', async () => {
    const m = await post({ peerIp: '100.101.102.3' })
    expect(m.unverified).toBe(true)
  })
  test('a direct loopback call is the daemon\'s own channel: not marked unverified', async () => {
    const m = await post({ peerIp: '127.0.0.1' })
    expect(m.unverified).toBeUndefined()
  })
})
