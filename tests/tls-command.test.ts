// `seeyourai tls` — the on-ramp. These tests exist because the failure modes
// are the point of the command: a person who cannot get a certificate needs to
// be told WHICH of several unrelated reasons applies, one of which can only be
// fixed in a web console. A generic "failed" would send them to the source.

import { describe, expect, test } from 'bun:test'
import { writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tlsSetup, tlsStatus } from '../src/commands/tls.ts'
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

  test('prints the URL, and says a restart is what makes it real', async () => {
    // The running listener holds the cert it started with, so omitting this
    // would be a success message the browser contradicts.
    const r = await tlsSetup({}, { ...ok, seeyouraiHome: await home() })
    expect(r.ok).toBe(true)
    expect(r.text).toContain('https://host.example.ts.net:4301')
    expect(r.text).toContain('daemon restart')
  })

  test('states the tailnet-only reach as intentional, with the reason', async () => {
    const r = await tlsSetup({}, { ...ok, seeyouraiHome: await home() })
    expect(r.text).toContain('tailnet only')
    expect(r.text.toLowerCase()).toContain('bot tokens')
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
