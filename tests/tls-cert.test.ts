// Certificate lifetime handling. The stakes: if the daemon's Let's Encrypt cert
// lapses, the HTTPS dashboard, the installable app, and passkey login all stop
// at the same moment, for a reason nothing on screen explains. So the expiry
// parse and the renew-window arithmetic get tested directly.

import { describe, expect, test } from 'bun:test'
import { X509Certificate } from 'node:crypto'
import { readFile, writeFile, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ALARM_WHEN_DAYS_LEFT,
  RENEW_WHEN_DAYS_LEFT,
  certNotAfter,
  ensureCert,
  inspectCert,
  inspectTlsSummary,
  provisionSelfSigned,
  readTlsSource,
  renewalLogLine,
} from '../src/lib/access/tls-cert.ts'
import { mkdtemp } from './tmp'

// A self-signed throwaway EC certificate for host.example.ts.net, made with
// openssl (90 days; the key was discarded). notAfter is 2026-10-04T10:49:38Z. It
// is a full openssl-encoded certificate on purpose: a hand-built DER blob would
// not catch a wrong field offset.
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIBkDCCATagAwIBAgIUE0z68Asbo76cftWsiFdzq4et7L0wCgYIKoZIzj0EAwIw
HjEcMBoGA1UEAwwTaG9zdC5leGFtcGxlLnRzLm5ldDAeFw0yNjA3MDYxMDQ5Mzla
Fw0yNjEwMDQxMDQ5MzhaMB4xHDAaBgNVBAMME2hvc3QuZXhhbXBsZS50cy5uZXQw
WTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAS+iDPjSkw9eNW+qTiiL9/5bDQNOgoY
ESxPJmm5slsGgQwnyPcfoB5Bk956GKmMD4+ukkIeZDhgdxDfZU8hptI/o1IwUDAd
BgNVHQ4EFgQUnfMpfmhcvEqdvgnmPGVuBMwVPuowDwYDVR0TAQH/BAUwAwEB/zAe
BgNVHREEFzAVghNob3N0LmV4YW1wbGUudHMubmV0MAoGCCqGSM49BAMCA0gAMEUC
IQCM7mDVxURunpXIYpv19XHIfaAQrX9Em7BLjVquaJhWGAIgRozLaP4SYFpshuKs
0YP6rWXDiucoraMiuAx18e0bMuE=
-----END CERTIFICATE-----`

describe('certNotAfter', () => {
  test('reads notAfter out of an openssl-issued certificate', () => {
    // openssl reports notAfter=Oct 4 10:49:38 2026 GMT for this exact cert.
    // notBefore is Jul 6 10:49:39, so picking the wrong one of the pair is
    // detectable here.
    const d = certNotAfter(TEST_CERT)
    expect(d?.toISOString()).toBe('2026-10-04T10:49:38.000Z')
  })

  test('returns null rather than throwing on anything that is not a certificate', () => {
    expect(certNotAfter('')).toBeNull()
    expect(certNotAfter('hello')).toBeNull()
    expect(certNotAfter('-----BEGIN CERTIFICATE-----\nnot base64!!\n-----END CERTIFICATE-----')).toBeNull()
  })
})

describe('the renewal decision, using the test certificate as the clock', () => {
  test('quiet in the steady state, renews inside the window, urgent when nearly expired', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-'))
    await writeFile(join(dir, 'cert.pem'), TEST_CERT)
    // The fixture is an openssl self-signed cert; mark it as a Tailscale cert so the renewal path runs
    // (a real Tailscale cert is issued by a CA, so issuer != subject and needs no marker).
    await writeFile(join(dir, 'source.json'), JSON.stringify({ kind: 'tailscale', createdAt: '2026-07-06T00:00:00Z' }))
    const at = (iso: string) => new Date(iso)

    // 90 days out: nothing to do, and it must not call the issuer.
    let issued = false
    const spy = async () => {
      issued = true
      return { cert: 'NEW', key: 'K' }
    }
    const calm = await ensureCert({ tlsDir: dir, now: at('2026-07-10T00:00:00Z'), domain: 'x.ts.net', issue: spy })
    expect(calm.renewed).toBe(false)
    expect(issued).toBe(false)
    expect(renewalLogLine(calm)).not.toContain('🔴')

    // Inside the 30-day window: renew.
    await writeFile(join(dir, 'cert.pem'), TEST_CERT)
    const due = await ensureCert({ tlsDir: dir, now: at('2026-09-20T00:00:00Z'), domain: 'x.ts.net', issue: spy })
    expect(due.renewed).toBe(true)

    // Already expired: still renews rather than giving up.
    await writeFile(join(dir, 'cert.pem'), TEST_CERT)
    const dead = await ensureCert({ tlsDir: dir, now: at('2026-11-01T00:00:00Z'), domain: 'x.ts.net', issue: spy })
    expect(dead.renewed).toBe(true)
  })
})

describe('inspectCert', () => {
  test('reports a missing file distinctly from an unparseable one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-'))
    const missing = await inspectCert(join(dir, 'nope.pem'))
    expect(missing.missing).toBe(true)
    expect(missing.daysLeft).toBeNull()

    const junk = join(dir, 'junk.pem')
    await writeFile(junk, 'not a cert')
    const bad = await inspectCert(junk)
    // Present but unreadable must NOT look like "fine" — it drives renewal.
    expect(bad.missing).toBe(false)
    expect(bad.daysLeft).toBeNull()
  })
})

describe('ensureCert', () => {
  const issue = (cert: string, key = 'KEYDATA') => async () => ({ cert, key })

  // A certificate factory would need real DER; instead drive the decision path
  // through inspectCert's observable outputs by using files it can/can't parse.
  test('renews when the certificate is missing, and writes both files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-'))
    const r = await ensureCert({ tlsDir: dir, domain: 'host.example.ts.net', issue: issue('CERTDATA') })
    expect(r.renewed).toBe(true)
    expect(await readFile(join(dir, 'cert.pem'), 'utf8')).toBe('CERTDATA')
    expect(await readFile(join(dir, 'key.pem'), 'utf8')).toBe('KEYDATA')
  })

  test('the private key is written 0600 — it must not be world-readable', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-'))
    await ensureCert({ tlsDir: dir, domain: 'host.example.ts.net', issue: issue('CERTDATA') })
    const mode = (await stat(join(dir, 'key.pem'))).mode & 0o777
    expect(mode).toBe(0o600)
  })

  test('renews an unparseable certificate instead of trusting it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-'))
    await writeFile(join(dir, 'cert.pem'), 'garbage')
    const r = await ensureCert({ tlsDir: dir, domain: 'host.example.ts.net', issue: issue('FRESH') })
    expect(r.renewed).toBe(true)
    expect(await readFile(join(dir, 'cert.pem'), 'utf8')).toBe('FRESH')
  })

  test('an identical certificate is not a renewal — no rewrite, no rebind', async () => {
    // `tailscale cert` returns its cached material until Tailscale itself
    // reissues, so inside our renewal window most calls hand back exactly what
    // is already on disk. Treating those as renewals would rebind the live
    // HTTPS listener — dropping connections — once a day, forever.
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-'))
    await writeFile(join(dir, 'cert.pem'), 'SAME')
    await writeFile(join(dir, 'key.pem'), 'OLDKEY')
    const r = await ensureCert({ tlsDir: dir, domain: 'host.example.ts.net', issue: issue('SAME', 'NEWKEY') })
    expect(r.renewed).toBe(false)
    expect(r.note).toContain('unchanged')
    // And the on-disk key must not have been churned either.
    expect(await readFile(join(dir, 'key.pem'), 'utf8')).toBe('OLDKEY')
  })

  test('a failed issue leaves the existing certificate untouched', async () => {
    // Losing a still-valid certificate because renewal failed would turn a
    // recoverable problem into an outage.
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-'))
    await writeFile(join(dir, 'cert.pem'), 'EXISTING')
    await writeFile(join(dir, 'key.pem'), 'EXISTINGKEY')
    const r = await ensureCert({ tlsDir: dir, domain: 'host.example.ts.net', issue: async () => null })
    expect(r.renewed).toBe(false)
    expect(r.note).toContain('RENEWAL FAILED')
    expect(await readFile(join(dir, 'cert.pem'), 'utf8')).toBe('EXISTING')
    expect(await readFile(join(dir, 'key.pem'), 'utf8')).toBe('EXISTINGKEY')
  })

  test('no tailnet cert domain is a no-op, not a failure, and keeps the old cert', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-'))
    await writeFile(join(dir, 'cert.pem'), 'SELFSIGNED')
    const r = await ensureCert({ tlsDir: dir, domain: null, issue: issue('SHOULD-NOT-BE-USED') })
    expect(r.renewed).toBe(false)
    expect(r.note).toContain('Tailscale HTTPS not enabled')
    expect(await readFile(join(dir, 'cert.pem'), 'utf8')).toBe('SELFSIGNED')
  })
})

describe('renewalLogLine', () => {
  test('shouts on failure and when validity is nearly gone, stays calm otherwise', () => {
    const state = (daysLeft: number | null) => ({ daysLeft, notAfter: null, missing: false })
    expect(renewalLogLine({ renewed: false, state: state(60), note: 'cert valid for 60d' })).not.toContain('🔴')
    expect(renewalLogLine({ renewed: false, state: state(3), note: 'cert valid for 3d' })).toContain('🔴')
    expect(renewalLogLine({ renewed: false, state: state(45), note: 'RENEWAL FAILED for x' })).toContain('🔴')
  })

  test('the alarm threshold sits inside the renewal window, leaving room to recover', () => {
    // If the alarm only fired after renewal was already due, there would be no
    // period where the daemon is retrying quietly before anything is at risk.
    expect(ALARM_WHEN_DAYS_LEFT).toBeLessThan(RENEW_WHEN_DAYS_LEFT)
  })
})

describe('provisionSelfSigned', () => {
  test('generates a ~1y self-signed cert whose SANs cover LAN IPs, hostname, .local, localhost, and 127.0.0.1, with 0600 key', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-self-'))
    const now = new Date('2026-12-08T00:00:00Z')
    const r = await provisionSelfSigned({
      tlsDir: dir,
      now,
      lanIps: ['192.0.2.10', '10.0.0.5'],
      hostname: 'demo-host',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    const mode = (await stat(join(dir, 'key.pem'))).mode & 0o777
    expect(mode).toBe(0o600)

    const pem = await readFile(join(dir, 'cert.pem'), 'utf8')
    const x = new X509Certificate(pem)
    expect(x.issuer).toBe(x.subject)
    expect(x.checkIP('192.0.2.10')).toBe('192.0.2.10')
    expect(x.checkIP('10.0.0.5')).toBe('10.0.0.5')
    expect(x.checkIP('127.0.0.1')).toBe('127.0.0.1')
    expect(x.checkHost('demo-host')).toBe('demo-host')
    expect(x.checkHost('demo-host.local')).toBe('demo-host.local')
    expect(x.checkHost('localhost')).toBe('localhost')

    const state = await inspectCert(join(dir, 'cert.pem'), now)
    expect(Math.round(state.daysLeft!)).toBe(365)

    const src = await readTlsSource(dir)
    expect(src?.kind).toBe('self-signed')
  })

  test('refuses to overwrite an existing Tailscale/real cert without --force, and replaces it with --force', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-self-'))
    // Simulate a Tailscale-issued cert on disk (source.json = tailscale).
    await writeFile(join(dir, 'cert.pem'), TEST_CERT)
    await writeFile(join(dir, 'key.pem'), 'REALKEY')
    await writeFile(join(dir, 'source.json'), JSON.stringify({ kind: 'tailscale' }))

    const refused = await provisionSelfSigned({ tlsDir: dir, lanIps: ['192.0.2.10'], hostname: 'demo-host' })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.reason).toBe('existing-cert')
      expect(refused.existingDescription).toContain('2026-10-04')
    }
    expect(await readFile(join(dir, 'cert.pem'), 'utf8')).toBe(TEST_CERT)

    const forced = await provisionSelfSigned({ tlsDir: dir, force: true, lanIps: ['192.0.2.10'], hostname: 'demo-host' })
    expect(forced.ok).toBe(true)
    if (forced.ok) expect(forced.replaced).toContain('2026-10-04')
    expect((await readTlsSource(dir))?.kind).toBe('self-signed')
  })

  test('ensureCert never calls tailscale cert for a self-signed cert, even near expiry', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-self-'))
    const created = new Date('2026-01-01T00:00:00Z')
    await provisionSelfSigned({ tlsDir: dir, now: created, lanIps: ['192.0.2.10'], hostname: 'demo-host' })

    let called = false
    const spy = async () => {
      called = true
      return { cert: 'TAILSCALE', key: 'K' }
    }
    // 10 days before expiry (inside the 30-day renewal window).
    const near = new Date('2026-12-22T00:00:00Z')
    const r = await ensureCert({ tlsDir: dir, now: near, domain: 'demo-host.ts.net', issue: spy })
    expect(called).toBe(false)
    expect(r.renewed).toBe(false)
    expect(r.note).toContain('self-signed cert expires 2027-01-01')
    expect(r.note).toContain('seeyourai tls setup --self-signed again')
  })

  test('ensureCert treats a hand-made self-signed cert (no source.json) as self-signed and never calls tailscale', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-self-'))
    const created = new Date('2026-01-01T00:00:00Z')
    await provisionSelfSigned({ tlsDir: dir, now: created, lanIps: ['192.0.2.10'], hostname: 'demo-host' })
    await rm(join(dir, 'source.json'))

    let called = false
    const spy = async () => {
      called = true
      return { cert: 'TAILSCALE', key: 'K' }
    }
    const r = await ensureCert({ tlsDir: dir, now: new Date('2026-12-22T00:00:00Z'), domain: 'demo-host.ts.net', issue: spy })
    expect(called).toBe(false)
    expect(r.renewed).toBe(false)
    expect(r.note).toContain('self-signed')
  })

  test('inspectTlsSummary flags when the LAN IP changes away from what the cert covers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-tls-self-'))
    const now = new Date('2026-12-08T00:00:00Z')
    await provisionSelfSigned({ tlsDir: dir, now, lanIps: ['192.0.2.10'], hostname: 'demo-host' })

    const ok = await inspectTlsSummary(dir, { now, lanIps: ['192.0.2.10'] })
    expect(ok.kind).toBe('self-signed')
    expect(ok.missingIps).toBeUndefined()

    const moved = await inspectTlsSummary(dir, { now, lanIps: ['192.0.2.42'] })
    expect(moved.kind).toBe('self-signed')
    expect(moved.missingIps).toEqual(['192.0.2.42'])
  })
})
