// `seeyourai tls`: turn HTTPS on, and see whether it is healthy. The daemon renews a
// certificate but never issues the FIRST: that publishes the hostname to Certificate
// Transparency logs, so an operator has to ask for it.

import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import { diagnoseTls, ensureCert, inspectCert, RENEW_WHEN_DAYS_LEFT, tailnetCertDomain } from '../lib/access/tls-cert.ts'
import { peerAccessFromEnv } from '../lib/access/peer-access.ts'

export type TlsCommandDeps = {
  seeyouraiHome?: string
  tlsPort?: number
  /** Injected in tests so nothing shells out or touches a real tailnet. */
  diagnose?: typeof diagnoseTls
  ensure?: typeof ensureCert
  now?: Date
}

function tlsDir(home?: string): string {
  return join(home ?? defaultHarnessHome(), 'tls')
}

/** `seeyourai tls status` — is HTTPS on, valid, and for how much longer? */
export async function tlsStatus(deps: TlsCommandDeps = {}): Promise<string> {
  const dir = tlsDir(deps.seeyouraiHome)
  const state = await inspectCert(join(dir, 'cert.pem'), deps.now)
  const port = deps.tlsPort ?? 4301
  const out: string[] = []

  if (state.missing) {
    out.push('HTTPS: OFF — no certificate installed')
    out.push(`  turn it on:  seeyourai tls setup`)
  } else if (state.daysLeft === null) {
    out.push(`HTTPS: BROKEN — ${join(dir, 'cert.pem')} is present but unreadable as a certificate`)
    out.push(`  fix:  seeyourai tls setup --force`)
  } else {
    const days = Math.floor(state.daysLeft)
    const verdict = days < 0 ? 'EXPIRED' : days <= RENEW_WHEN_DAYS_LEFT ? 'renewing soon' : 'healthy'
    out.push(`HTTPS: ON — certificate ${verdict}, ${days}d left (expires ${state.notAfter?.toISOString().slice(0, 10)})`)
    const domain = await (deps.diagnose ? undefined : tailnetCertDomain())
    if (domain) out.push(`  url:  https://${domain}:${port}`)
    // Renewal is the daemon's job, but only for hosts that already have a cert
    // — which, if we got here, is this one. Say so, because an invisible
    // guarantee is one nobody trusts.
    out.push('  renewal: automatic (daemon checks at startup and daily)')
  }

  // The perimeter is the other half of "can I reach this", so report it together
  // — otherwise a working certificate plus a 403 looks like a TLS problem.
  const access = peerAccessFromEnv()
  const extra = access.extraCidrs ? `, plus ${access.extraCidrs}` : ''
  out.push(
    access.allowAny
      ? '  perimeter: OPEN TO EVERYONE (SEEYOURAI_ALLOW_ANY_PEER=1) — anyone who can reach the port can read bot tokens'
      : `  perimeter: loopback + tailnet only${extra}`,
  )
  return out.join('\n') + '\n'
}

/** `seeyourai tls setup` — provision the first certificate. */
export async function tlsSetup(opts: { force?: boolean } = {}, deps: TlsCommandDeps = {}): Promise<{ text: string; ok: boolean }> {
  const diag = await (deps.diagnose ?? diagnoseTls)()
  if (!diag.ok) {
    return { ok: false, text: `Cannot enable HTTPS.\n\n  ${diag.message}\n` }
  }

  const dir = tlsDir(deps.seeyouraiHome)
  const port = deps.tlsPort ?? 4301
  const r = await (deps.ensure ?? ensureCert)({ tlsDir: dir, domain: diag.domain, force: opts.force, now: deps.now })

  if (!r.renewed && r.note.includes('FAILED')) {
    return {
      ok: false,
      text:
        `Certificate request for ${diag.domain} failed.\n\n` +
        `  Tailscale accepted the name but did not return a certificate.\n` +
        `  Check: tailscale cert ${diag.domain}\n`,
    }
  }

  const lines = [
    r.renewed ? `HTTPS enabled for ${diag.domain}.` : `Certificate for ${diag.domain} is already installed and current.`,
    '',
    `  url:      https://${diag.domain}:${port}`,
    `  files:    ${dir}/{cert,key}.pem`,
    `  renewal:  automatic from now on — the daemon checks at startup and daily`,
    '',
  ]
  if (r.renewed) {
    // The running listener holds the certificate it started with, so a restart
    // is what makes this real. Saying "done" without it would be a lie of the
    // kind that is only discovered in a browser.
    lines.push('  Restart the daemon to serve it:  seeyourai daemon restart')
    lines.push('')
  }
  lines.push('  Reachable from your tailnet only — that is deliberate. The dashboard API')
  lines.push('  can read bot tokens, so it is not exposed to your LAN or the internet.')
  return { ok: true, text: lines.join('\n') + '\n' }
}
