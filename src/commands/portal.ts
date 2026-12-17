// `seeyourai portal pair|leave|status`, and the daemon's check-in pass (lib/system/portal.ts has the
// contract: per-computer Ed25519 key, signed requests, counts only, outbound only).

import { capturePane, hasSession } from '../lib/system/tmux.ts'
import { botRoster } from '../lib/bot/bot-roster.ts'
import { paneFree } from '../lib/bot/pane-free.ts'
import { loadGlobalConfig } from '../lib/channels/operator.ts'
import { accessProfile, authDir, loadAuth } from '../lib/access/auth-store.ts'
import { publicDashboardUrl } from '../lib/access/tls-cert.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { REGISTRY_DASHBOARD_URL_KEY } from '../lib/system/registry-checkin.ts'
import {
  b64url, buildPortalBody, describePortal, forgetLocal, forgetLocked, kindOf, MAX_AGENTS, MIN_GAP_MS, newKeyPair, portalName, postSigned, recordResult, reserveSeq, withPortalLock,
  readPortalState, readPortalUrl, readPrivateKey, SEND_EVERY_MS, dashboardUrlHasPath, shareNames, strictDashboardUrl, writePortalState, writePrivateKey,
  PORTAL_URL_KEY, type AgentSeen, type FetchLike, type Kind, type PortalState,
} from '../lib/system/portal.ts'

export interface Said { ok: boolean; text: string }

export interface PortalDeps {
  seeyouraiHome: string
  now?: () => number
  fetch?: FetchLike
  /** This computer's name (before it is made fit for the portal). */
  computerName?: () => Promise<string>
  kind?: Kind
  /** This computer's dashboard https address right now; null = none. */
  dashboardUrl?: () => Promise<string | null>
}

/** The dashboard https address: REGISTRY_DASHBOARD_URL when set, else the tailnet HTTPS name. */
export function defaultDashboardUrl(home: string, port: number, tlsPort = Number(process.env.SEEYOURAI_TLS_PORT) || 4301): () => Promise<string | null> {
  return async () => {
    const override = (loadGlobalConfig(home)[REGISTRY_DASHBOARD_URL_KEY] ?? '').trim()
    if (override) return strictDashboardUrl(override)
    return strictDashboardUrl(await publicDashboardUrl(port, tlsPort).catch(() => null))
  }
}

// The portal's exact alphabet: no 0, O, 1, I or L.
const CODE = /^([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4})-?([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4})$/

/** `ABCD-EFGH` (any case, dash optional) → `ABCD-EFGH`; null = not a code (also null for 0, O, 1, I, L: the portal never issues them). */
export function normalCode(raw: string): string | null {
  const m = CODE.exec(raw.trim().toUpperCase())
  return m ? `${m[1]}-${m[2]}` : null
}

/** `seeyourai portal pair CODE`. `ownerCheck` runs first: null = the owner, at a terminal; otherwise why not. */
export async function portalPair(rawCode: string, d: PortalDeps & {
  ownerCheck: () => Promise<string | null>
  /** --yes: skip the question. */
  yes?: boolean
  /** Is a person at a terminal to answer? */
  interactive?: boolean
  /** Asks one question, returns the typed answer. */
  ask?: (question: string) => Promise<string>
}): Promise<Said> {
  const why = await d.ownerCheck()
  if (why) return { ok: false, text: why.endsWith('\n') ? why : `${why}\n` }
  const code = normalCode(rawCode)
  if (!code) return { ok: false, text: 'That is not a pairing code: it looks like ABCD-EFGH (8 characters, with or without the dash; letters and digits, never 0, O, 1, I or L). Check how it was typed.\n' }
  const home = d.seeyouraiHome
  const existing = await readPortalState(home)
  if (existing && existing.removedAt === undefined) return { ok: false, text: `Already paired as ${existing.name}. To pair again: seeyourai portal leave, then seeyourai portal pair CODE.\n` }
  const portal = readPortalUrl(loadGlobalConfig(home))
  if (portal.state === 'off') return { ok: false, text: `No portal address is set. Set ${PORTAL_URL_KEY} in the config file first.\n` }
  if (portal.state === 'bad') return { ok: false, text: `${portal.error}.\n` }
  const name = portalName(await (d.computerName ?? shortHostName)())
  if (!name) return { ok: false, text: 'This computer\'s name cannot be used as a portal name (letters, digits and dashes).\n' }
  const url = await (d.dashboardUrl ?? (async () => null))()
  if (!url) {
    const override = (loadGlobalConfig(home)[REGISTRY_DASHBOARD_URL_KEY] ?? '').trim()
    if (override && dashboardUrlHasPath(override)) return { ok: false, text: `${REGISTRY_DASHBOARD_URL_KEY} must be just the address, with no path (for example https://demo-host.example.com). The portal opens the dashboard at its top level.\n` }
  }
  if (!url) return { ok: false, text: `This computer's dashboard has no https address to give the portal. Turn on HTTPS (seeyourai tls setup) or set ${REGISTRY_DASHBOARD_URL_KEY} to an https:// address.\n` }

  // Say where it goes and what is sent, and wait for a yes, before a key is made or anything is sent.
  const summary = [
    `Pairing sends a request to ${new URL(portal.url).host} (${portal.url}). It will send:`,
    `  - the pairing code you gave`,
    `  - this computer's name: ${name}`,
    `  - its kind: ${d.kind ?? kindOf(process.platform)}`,
    `  - its dashboard address: ${url}`,
    `  - a new public key (the private key stays here)`,
    `After that, a check-in goes out every 2 minutes: version, locked or not, and agent counts${shareNames(loadGlobalConfig(home)) ? ' and agent names (PORTAL_SHARE_NAMES=1)' : ' (no names)'}. Never task titles, paths, tokens or usage.`,
    '',
  ].join('\n')
  if (!d.yes) {
    if (!d.interactive || !d.ask) return { ok: false, text: `${summary}Nothing was sent. There is no terminal to ask at; run it at a terminal, or add --yes to agree.\n` }
    const answer = (await d.ask(`${summary}Pair and send this? [y/N] `)).trim().toLowerCase()
    if (answer !== 'y' && answer !== 'yes') return { ok: false, text: 'Not paired. Nothing was sent.\n' }
  }

  const keys = newKeyPair()
  const ts = (d.now ?? Date.now)()
  const body = JSON.stringify({ v: 2, ts, code, name, kind: d.kind ?? kindOf(process.platform), url, publicKey: b64url(keys.publicRaw) })
  const sent = await postSigned({ base: portal.url, path: '/api/v2/pair', body, ts, seq: 0, key: keys.privateKey, fetch: d.fetch })
  if (sent.outcome !== 'ok') return { ok: false, text: `Not paired: ${sent.error ?? 'the portal did not accept it'}.\n` }
  const state: PortalState = { portal: portal.url, keyId: keys.keyId, seq: 0, name, url, pairedAt: ts }
  await withPortalLock(home, async () => {
    await forgetLocal(home)
    await writePrivateKey(home, keys.privatePem)
    await writePortalState(home, state)
  })
  return { ok: true, text: `Paired as ${name}. The dashboard sends a check-in every 2 minutes (counts only).\n` }
}

/** `seeyourai portal leave [--local]`: a signed "forget me", then the key here is deleted. */
export async function portalLeave(d: PortalDeps & { ownerCheck: () => Promise<string | null>; localOnly?: boolean }): Promise<Said> {
  const why = await d.ownerCheck()
  if (why) return { ok: false, text: why.endsWith('\n') ? why : `${why}\n` }
  const home = d.seeyouraiHome
  const st = await readPortalState(home)
  if (!st || d.localOnly) {
    await forgetLocked(home)
    return { ok: true, text: st ? 'Forgot the pairing here only. Remove this computer on the portal too.\n' : 'Not paired.\n' }
  }
  if (st.removedAt !== undefined) { await forgetLocked(home); return { ok: true, text: 'The portal had already removed this computer; forgot the pairing here.\n' } }
  // Seq is taken under the lock, so a check-in running now cannot use the same number or undo it.
  const taken = await reserveSeq(home, st.keyId)
  if (!taken) {
    await forgetLocked(home)
    return { ok: true, text: 'The key was missing; forgot the pairing here. Remove this computer on the portal too.\n' }
  }
  const { seq, key } = taken
  const ts = (d.now ?? Date.now)()
  const body = JSON.stringify({ v: 2, seq, ts })
  const sent = await postSigned({ base: st.portal, path: '/api/v2/leave', body, ts, seq, key, keyId: st.keyId, fetch: d.fetch })
  if (sent.outcome === 'failed') return { ok: false, text: `Not left: ${sent.error}. Nothing was deleted here. Try again, or: seeyourai portal leave --local (then remove it on the portal).\n` }
  await forgetLocked(home)
  return { ok: true, text: 'Left the portal and deleted the key here.\n' }
}

/** `seeyourai portal status`. */
export async function portalStatus(d: PortalDeps): Promise<Said> {
  const home = d.seeyouraiHome
  const st = await readPortalState(home)
  const now = (d.now ?? Date.now)()
  const line = describePortal(st, (await readPrivateKey(home)) !== null, now)
  const out = [line.detail]
  if (st) {
    out.push(`  portal:    ${st.portal}`)
    out.push(`  address:   ${st.url}`)
    out.push(`  last try:  ${st.lastAttemptAt !== undefined ? new Date(st.lastAttemptAt).toISOString() : 'none yet'}`)
    out.push(`  result:    ${st.lastResult ?? 'none yet'}`)
    out.push(`  sharing:   ${shareNames(loadGlobalConfig(home)) ? 'counts and agent names' : 'counts only'}`)
  }
  return { ok: true, text: out.join('\n') + '\n' }
}

// ------------------------------------------------------------------ the daemon's pass

export interface CheckinPassDeps extends PortalDeps {
  version: string
  /** Every agent here and its state. */
  agents: () => Promise<AgentSeen[]>
  locked?: () => Promise<boolean>
  report?: (line: string) => void
}

/** Agents from the roster: not running = off; running and mid-turn = working; else idle. */
export function rosterAgents(o: { seeyouraiHome: string; botsDir?: string }): () => Promise<AgentSeen[]> {
  return async () => {
    const roster = await botRoster({ botsDir: o.botsDir, seeyouraiHome: o.seeyouraiHome, includeDeclared: true, hasSession })
    return Promise.all(roster.map(async b => {
      if (!b.running) return { name: b.name, state: 'off' as const }
      const pane = await capturePane(b.session).catch(() => null)
      return { name: b.name, state: pane !== null && paneFree(pane) === 'busy' ? 'working' as const : 'idle' as const }
    }))
  }
}

const lockedHere = (home: string) => async (): Promise<boolean> => accessProfile(await loadAuth(authDir(home))) === 'locked'

export type PassResult = 'off' | 'not-due' | 'ok' | 'gone' | 'failed' | 'held'

/**
 * One pass, run every 20 seconds: sends when 2 minutes have passed since the last try, or when the
 * working count changed and 20 seconds have passed. Never throws.
 */
export async function portalCheckin(d: CheckinPassDeps): Promise<PassResult> {
  const report = d.report ?? (l => void process.stderr.write(`${l}\n`))
  const home = d.seeyouraiHome
  try {
    const st = await readPortalState(home)
    if (!st || st.removedAt !== undefined) return 'off'
    const key = await readPrivateKey(home)
    if (!key) return 'off'
    const now = (d.now ?? Date.now)()
    const agents = await d.agents()
    if (agents.length > MAX_AGENTS) return 'off'
    const working = agents.filter(a => a.state === 'working').length
    const since = st.lastAttemptAt === undefined ? Infinity : now - st.lastAttemptAt
    const due = since >= SEND_EVERY_MS || (working !== st.lastWorking && since >= MIN_GAP_MS)
    if (!due) return 'not-due'

    const before = st.lastResult
    const current = await (d.dashboardUrl ?? (async () => null))().catch(() => null)
    if (current !== null && current !== st.url) {
      const problem = 'this computer\'s dashboard address changed since pairing, so nothing is sent; pair again'
      if (before !== problem) report(`daemon: portal check-in: ${problem}`)
      await recordResult(home, st.keyId, { lastAttemptAt: now, lastResult: problem })
      return 'held'
    }
    const cfg = loadGlobalConfig(home)
    // Read, take the next seq and save it, all under the lock; the request goes out after it is let go.
    const taken = await reserveSeq(home, st.keyId)
    if (!taken) return 'off'
    const { seq } = taken
    const body = JSON.stringify(buildPortalBody({
      seq, ts: now, name: st.name, kind: d.kind ?? kindOf(process.platform), url: st.url, version: d.version,
      locked: await (d.locked ?? lockedHere(home))().catch(() => false), agents, shareNames: shareNames(cfg),
    }))
    const sent = await postSigned({ base: st.portal, path: '/api/v2/checkin', body, ts: now, seq, key: taken.key, keyId: st.keyId, fetch: d.fetch })
    // The result goes onto the state as it is now (not the copy read before), and only if the pairing and its key are still here.
    if (sent.outcome === 'ok') {
      if (before && before !== 'ok') report('daemon: portal check-in is working again')
      await recordResult(home, st.keyId, { lastAttemptAt: now, lastOkAt: now, lastResult: 'ok', lastWorking: working })
      return 'ok'
    }
    if (sent.outcome === 'gone') {
      report('daemon: portal check-in: removed from the portal; no more check-ins are sent')
      await recordResult(home, st.keyId, { lastAttemptAt: now, lastResult: 'removed from the portal', removedAt: now })
      return 'gone'
    }
    const error = sent.error ?? 'the portal did not accept it'
    if (before !== error) report(`daemon: portal check-in failed: ${error}`)
    await recordResult(home, st.keyId, { lastAttemptAt: now, lastResult: error, lastWorking: working })
    return 'failed'
  } catch (err) {
    report(`daemon: portal check-in could not run (${err instanceof Error ? err.name : 'error'})`)
    return 'failed'
  }
}

/** The daemon's pass with this computer's own agents, lock state and dashboard address. */
export function portalCheckinPass(o: { seeyouraiHome: string; botsDir?: string; version: string; port: number }): () => Promise<PassResult> {
  const agents = rosterAgents(o)
  const dashboardUrl = defaultDashboardUrl(o.seeyouraiHome, o.port)
  return () => portalCheckin({ seeyouraiHome: o.seeyouraiHome, version: o.version, agents, dashboardUrl })
}
