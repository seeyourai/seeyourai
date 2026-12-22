// `seeyourai tls`: turn HTTPS on, and see whether it is healthy. The daemon renews a
// certificate but never issues the FIRST: that publishes the hostname to Certificate
// Transparency logs, so an operator has to ask for it.

import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import {
  diagnoseTls,
  ensureCert,
  inspectTlsSummary,
  localHostnames,
  localLanIps,
  provisionSelfSigned,
  RENEW_WHEN_DAYS_LEFT,
  tailnetCertDomain,
} from './tls-cert.ts'
import { peerAccessFromEnv } from './peer-access.ts'
import { TLS_WATCH_MS } from './tls-listener.ts'

export type TlsCommandDeps = {
  seeyouraiHome?: string
  tlsPort?: number
  /** Injected in tests so nothing shells out or touches a real tailnet. */
  diagnose?: typeof diagnoseTls
  ensure?: typeof ensureCert
  provisionSelfSigned?: typeof provisionSelfSigned
  lanIps?: string[]
  hostname?: string
  now?: Date
  /** What this home's dashboard is doing right now. Absent: not asked, and the text says what a running one does. */
  dashboard?: () => Promise<DashboardTls>
  sleep?: (ms: number) => Promise<unknown>
}

/** `off`: it runs and does not serve HTTPS. `down`: this home's dashboard is not running. */
export type DashboardTls = 'serving' | 'off' | 'down'

/** A running dashboard looks every TLS_WATCH_MS; three looks is time enough. */
const SERVE_WAIT_MS = 3 * TLS_WATCH_MS

/** Is it on? The dashboard picks the certificate up by itself: wait for that, and say what happened. `before`: what it was doing before the certificate was written. */
async function servingLine(deps: TlsCommandDeps, before: DashboardTls | undefined, changed: boolean): Promise<string> {
  if (!deps.dashboard) return 'A running dashboard starts serving it by itself within a few seconds. No restart needed.'
  // It was serving the old one, and "serving" does not say which.
  if (before === 'serving') return changed ? 'The dashboard switches to the new certificate by itself within a few seconds. No restart needed.' : 'The dashboard is serving it now.'
  const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms))
  let is = await deps.dashboard()
  for (let waited = 0; is === 'off' && waited < SERVE_WAIT_MS; waited += 1000) {
    await sleep(1000)
    is = await deps.dashboard()
  }
  if (is === 'serving') return 'The dashboard is serving it now. No restart needed.'
  if (is === 'down') return 'The dashboard is not running here. It serves HTTPS when it starts:  seeyourai daemon start'
  return 'The dashboard is running but does not serve it yet. Restart it:  seeyourai daemon restart  (its log says why, if that does not help)'
}

function tlsDir(home?: string): string {
  return join(home ?? defaultHarnessHome(), 'tls')
}

/** `seeyourai tls status` — is HTTPS on, valid, and for how much longer? */
export async function tlsStatus(deps: TlsCommandDeps = {}): Promise<string> {
  const dir = tlsDir(deps.seeyouraiHome)
  const summary = await inspectTlsSummary(dir, { now: deps.now, lanIps: deps.lanIps })
  const port = deps.tlsPort ?? 4301
  const out: string[] = []

  if (summary.kind === 'none') {
    out.push('HTTPS: OFF — no certificate installed')
    out.push('  turn it on:  seeyourai tls setup')
    out.push('  without Tailscale (self-signed, browser warns once, no passkeys):  seeyourai tls setup --self-signed')
  } else if (summary.kind === 'broken') {
    out.push(`HTTPS: BROKEN — ${join(dir, 'cert.pem')} is present but unreadable as a certificate`)
    out.push('  fix:  seeyourai tls setup --force')
  } else if (summary.kind === 'self-signed') {
    const days = Math.floor(summary.daysLeft!)
    const verdict = summary.expired ? 'EXPIRED' : summary.nearExpiry ? 'expiring soon' : 'valid'
    out.push(`HTTPS: ON (self-signed) — ${verdict}, ${days}d left (expires ${summary.expiresAt})`)
    const urls = selfSignedUrls(deps.lanIps ?? localLanIps(), localHostnames(deps.hostname), port)
    if (urls.length > 0) out.push(`  urls:  ${urls.join(', ')}`)
    if (summary.missingIps && summary.missingIps.length > 0) {
      out.push(`  WARNING: LAN IP changed (not in cert: ${summary.missingIps.join(', ')}) — run seeyourai tls setup --self-signed again`)
    }
    out.push(`  renewal: manual — run seeyourai tls setup --self-signed again before ${summary.expiresAt} (passkeys do not work)`)
  } else {
    const days = Math.floor(summary.daysLeft!)
    const verdict = days < 0 ? 'EXPIRED' : days <= RENEW_WHEN_DAYS_LEFT ? 'renewing soon' : 'healthy'
    out.push(`HTTPS: ON — certificate ${verdict}, ${days}d left (expires ${summary.expiresAt})`)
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
      ? '  perimeter: OPEN TO EVERYONE (SEEYOURAI_ALLOW_ANY_PEER=1) — anyone who can reach the port can read agent tokens'
      : `  perimeter: loopback + tailnet only${extra}`,
  )
  return out.join('\n') + '\n'
}

function selfSignedUrls(lanIps: string[], dnsNames: string[], port: number): string[] {
  const urls: string[] = []
  for (const ip of lanIps) {
    if (ip !== '127.0.0.1') urls.push(`https://${ip}:${port}`)
  }
  const mdns = dnsNames.find(h => h.endsWith('.local'))
  if (mdns) urls.push(`https://${mdns}:${port}`)
  if (urls.length === 0) urls.push(`https://localhost:${port}`)
  return urls
}

/** `seeyourai tls setup` — provision the first certificate. */
export async function tlsSetup(
  opts: { force?: boolean; selfSigned?: boolean } = {},
  deps: TlsCommandDeps = {},
): Promise<{ text: string; ok: boolean }> {
  const dir = tlsDir(deps.seeyouraiHome)
  const port = deps.tlsPort ?? 4301
  const before = await deps.dashboard?.()

  if (opts.selfSigned) {
    const r = await (deps.provisionSelfSigned ?? provisionSelfSigned)({
      tlsDir: dir,
      force: opts.force,
      now: deps.now,
      lanIps: deps.lanIps,
      hostname: deps.hostname,
    })
    if (!r.ok) {
      return {
        ok: false,
        text:
          `Cannot overwrite ${r.existingDescription}.\n\n` +
          `  That looks like a real/Tailscale certificate. Pass --force to replace it with a self-signed one.\n`,
      }
    }
    const urls = selfSignedUrls(r.ipAddresses, r.dnsNames, port)
    const exp = r.notAfter.toISOString().slice(0, 10)
    const lines = [
      'Self-signed HTTPS enabled (lesser option — without Tailscale).',
      ...(r.replaced ? [`  replaced:  ${r.replaced}`] : []),
      '',
      `  urls:      ${urls.join(', ')}`,
      `  files:     ${dir}/{cert,key}.pem`,
      `  expires:   ${exp} (no auto-renew; run seeyourai tls setup --self-signed again)`,
      '',
      `  ${await servingLine(deps, before, true)}`,
      '',
      '  Phones and browsers will warn once ("Your connection is not private" / "not private"):',
      '  tap Advanced / Show Details and choose Proceed / Visit this website.',
      '  Passkeys need a real name (Tailscale) and will NOT work on this — PIN/password still work.',
      '  Trade-off: encrypted on the network, but the device cannot verify the server. Tailscale is better.',
    ]
    return { ok: true, text: lines.join('\n') + '\n' }
  }

  const diag = await (deps.diagnose ?? diagnoseTls)()
  if (!diag.ok) {
    return { ok: false, text: `Cannot enable HTTPS.\n\n  ${diag.message}\n` }
  }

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
  // "Enabled" while nothing serves it would be a lie of the kind that is only discovered in a
  // browser, so this says what the dashboard is really doing with it.
  if (r.renewed || deps.dashboard) lines.push(`  ${await servingLine(deps, before, r.renewed)}`, '')
  lines.push('  Reachable from your tailnet only — that is deliberate. The dashboard API')
  lines.push('  can read agent tokens, so it is not exposed to your LAN or the internet.')
  return { ok: true, text: lines.join('\n') + '\n' }
}
