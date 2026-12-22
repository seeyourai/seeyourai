// `seeyourai tls` — the on-ramp. These tests exist because the failure modes
// are the point of the command: a person who cannot get a certificate needs to
// be told WHICH of several unrelated reasons applies, one of which can only be
// fixed in a web console. A generic "failed" would send them to the source.

import { describe, expect, test } from 'bun:test'
import { writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type DashboardTls, tlsSetup, tlsStatus } from '../src/access/tls-cli.ts'
import { mkdtemp } from './tmp'

const home = async () => {
  const d = await mkdtemp(join(tmpdir(), 'syai-tlscmd-'))
  await mkdir(join(d, 'tls'), { recursive: true })
  return d
}

describe('tls setup — the reasons it cannot proceed', () => {
  test('each reason it cannot proceed reaches the person, under the command\'s own heading', async () => {
    // The wording of each reason is diagnoseTls's (tls-cert.test.ts); this command must
    // pass it on whole and say plainly that nothing was enabled.
    const reasons = [
      { reason: 'no-tailscale', message: 'Tailscale is not installed' },
      { reason: 'https-disabled', message: 'HTTPS certificates are not enabled on this tailnet.\n  https://login.tailscale.com/admin/dns' },
    ] as const
    for (const d of reasons) {
      const r = await tlsSetup({}, { diagnose: async () => ({ ok: false, ...d }) })
      expect(r).toEqual({ ok: false, text: `Cannot enable HTTPS.\n\n  ${d.message}\n` })
    }
  })

  test('an issuance failure does not claim success', async () => {
    const r = await tlsSetup(
      {},
      {
        seeyouraiHome: await home(),
        diagnose: async () => ({ ok: true, domain: 'host.example.ts.net' }),
        ensure: async () => ({
          renewed: false,
          state: { daysLeft: null, notAfter: null, missing: true },
          note: 'RENEWAL FAILED for host.example.ts.net — unknown of validity left',
        }),
      },
    )
    expect(r.ok).toBe(false)
    expect(r.text).toContain('failed')
  })
})

describe('tls setup — success', () => {
  const ok = {
    diagnose: async () => ({ ok: true as const, domain: 'host.example.ts.net' }),
    ensure: async () => ({
      renewed: true,
      state: { daysLeft: 89, notAfter: new Date('2026-11-01T00:00:00Z'), missing: false },
      note: 'renewed host.example.ts.net, now valid for 89d',
    }),
  }

  test('prints the URL, and that no restart is needed', async () => {
    const r = await tlsSetup({}, { ...ok, seeyouraiHome: await home() })
    expect(r.ok).toBe(true)
    expect(r.text).toContain('https://host.example.ts.net:4301')
    expect(r.text).toContain('No restart needed')
    expect(r.text).not.toContain('daemon restart')
  })

  // What the dashboard says at each look: the first is before the certificate is written.
  const asked = (...says: DashboardTls[]) => {
    const waits: number[] = []
    return { waits, dashboard: async () => (says.length > 1 ? says.shift()! : says[0]!), sleep: async (ms: number) => { waits.push(ms) } }
  }

  test('waits until the running dashboard serves it, then says so', async () => {
    const d = asked('off', 'off', 'off', 'serving')
    const r = await tlsSetup({}, { ...ok, ...d, seeyouraiHome: await home() })
    expect(r.text).toContain('The dashboard is serving it now. No restart needed.')
    expect(d.waits).toEqual([1000, 1000])
  })

  test('a dashboard that never serves it: says so and how to restart it, after a bounded wait', async () => {
    const d = asked('off')
    const r = await tlsSetup({}, { ...ok, ...d, seeyouraiHome: await home() })
    expect(r.text).toContain('does not serve it yet')
    expect(r.text).toContain('seeyourai daemon restart')
    expect(d.waits).toHaveLength(15)
  })

  test('no dashboard running: says how to start it, and does not wait', async () => {
    const d = asked('down')
    const r = await tlsSetup({ selfSigned: true }, { ...d, seeyouraiHome: await home(), lanIps: ['192.0.2.10'], hostname: 'demo-host' })
    expect(r.text).toContain('seeyourai daemon start')
    expect(d.waits).toEqual([])
  })

  test('already serving an older certificate: never claims the new one is up yet', async () => {
    const d = asked('serving')
    const r = await tlsSetup({}, { ...ok, ...d, seeyouraiHome: await home() })
    expect(r.text).toContain('switches to the new certificate by itself')
    expect(r.text).not.toContain('serving it now')
  })

  test('states the tailnet-only reach as intentional, with the reason', async () => {
    const r = await tlsSetup({}, { ...ok, seeyouraiHome: await home() })
    expect(r.text).toContain('tailnet only')
    expect(r.text.toLowerCase()).toContain('agent tokens')
  })

  test('an already-current certificate is not reported as a fresh one', async () => {
    const r = await tlsSetup(
      {},
      {
        seeyouraiHome: await home(),
        diagnose: ok.diagnose,
        ensure: async () => ({
          renewed: false,
          state: { daysLeft: 55, notAfter: new Date('2026-10-04T00:00:00Z'), missing: false },
          note: 'cert valid for 55d',
        }),
      },
    )
    expect(r.ok).toBe(true)
    expect(r.text).toContain('already installed')
    expect(r.text).not.toContain('daemon restart') // nothing changed; nothing to restart for
  })
})

describe('tls status', () => {
  test('OFF, with the command that turns it on', async () => {
    const out = await tlsStatus({ seeyouraiHome: await home() })
    expect(out).toContain('HTTPS: OFF')
    expect(out).toContain('seeyourai tls setup')
  })

  test('a present-but-unparseable certificate reads as BROKEN, not as OFF or healthy', async () => {
    const h = await home()
    await writeFile(join(h, 'tls', 'cert.pem'), 'this is not a certificate')
    const out = await tlsStatus({ seeyouraiHome: h })
    expect(out).toContain('BROKEN')
    expect(out).toContain('--force')
  })

  test('reports the perimeter alongside TLS, so a 403 is not mistaken for a cert problem', async () => {
    const out = await tlsStatus({ seeyouraiHome: await home() })
    expect(out).toContain('perimeter')
  })
})

describe('tls setup --self-signed', () => {
  test('prints URLs, browser warning, passkey caveat, and that no restart is needed', async () => {
    const h = await home()
    const now = new Date('2026-12-08T00:00:00Z')
    const r = await tlsSetup(
      { selfSigned: true },
      { seeyouraiHome: h, now, lanIps: ['192.0.2.10'], hostname: 'demo-host' },
    )
    expect(r.ok).toBe(true)
    expect(r.text).toContain('https://192.0.2.10:4301')
    expect(r.text).toContain('https://demo-host.local:4301')
    expect(r.text).toContain('not private')
    expect(r.text).toContain('Passkeys')
    expect(r.text).toContain('No restart needed')
  })

  test('tlsStatus reports self-signed expiry and warns when LAN IP changes', async () => {
    const h = await home()
    const now = new Date('2026-12-08T00:00:00Z')
    await tlsSetup({ selfSigned: true }, { seeyouraiHome: h, now, lanIps: ['192.0.2.10'], hostname: 'demo-host' })

    const statusOk = await tlsStatus({ seeyouraiHome: h, now, lanIps: ['192.0.2.10'], hostname: 'demo-host' })
    expect(statusOk).toContain('self-signed')
    expect(statusOk).toContain('2027-12-08')
    expect(statusOk).not.toContain('LAN IP changed')

    const statusMoved = await tlsStatus({ seeyouraiHome: h, now, lanIps: ['192.0.2.99'], hostname: 'demo-host' })
    expect(statusMoved).toContain('LAN IP changed')
    expect(statusMoved).toContain('192.0.2.99')
  })
})
