// WHICH COMPUTERS MAY MAIL THE AGENTS HERE? Decided on the RECEIVING computer, for every
// cross-computer mail (POST /api/mail), whether sign-in is required or not.
//
// Trusted, each matched by the stable Tailscale node id of the machine that actually connected
// (host-credential.ts: `tailscale whois` on the connection's address), never by a name the sender writes:
//   - this computer itself, dialling its own tailnet address;
//   - a computer on the owner's list (auth.json `hosts`: `seeyourai auth hosts add`, or Add computer on
//     the Access page), the same list sign-in already uses for machine calls;
//   - an enrolled worker of this computer (auth/workers.json), and the primary this computer joined as a
//     worker (worker/primary.json). Both were made by the owner's own hand (a join link or code).
// Anything else is refused: an error back to the sender, a log line, and a count the owner sees on the
// Computers page (mail-refused.json). Refused mail never adds a computer; only the owner does
// (access-routes hostsRoute needs an Owner sign-in, `auth hosts` is the terminal).
//
// Local mail (an agent here mailing another agent here) never comes through POST /api/mail.

import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { loadWorkers } from '../jobs/worker-tokens.ts'
import { loadAuth, signInMode, updateAuth, type ListedHost } from './auth-store.ts'
import { hostLabel, sameOwner, type HostVerdict, type HostVerifier, type Tailnet } from './host-credential.ts'
import { UNVERIFIED } from '../channels/mail-address.ts'

/** The stable node id of the primary this computer joined as a worker, if it did (the shape commands/worker-agent writes). */
async function primaryNodeId(home: string): Promise<string | null> {
  const text = await readFile(join(home, 'worker', 'primary.json'), 'utf8').catch(() => null)
  if (!text) return null
  try {
    const id = (JSON.parse(text) as { primaryNodeId?: unknown }).primaryNodeId
    return typeof id === 'string' && id ? id : null
  } catch {
    return null
  }
}

/** An unlisted machine that is one of this computer's workers, or the primary it works for: trusted for mail like a listed one. */
export async function asWorker(authDirPath: string, verdict: HostVerdict): Promise<HostVerdict> {
  if (verdict.kind !== 'unlisted' || !verdict.nodeId) return verdict
  const id = verdict.nodeId
  const worker = (await loadWorkers(authDirPath).catch(() => ({ workers: [] as { nodeId: string }[] }))).workers.some(w => w.nodeId === id)
  if (!worker && (await primaryNodeId(dirname(authDirPath))) !== id) return verdict
  return { kind: 'listed', name: verdict.name, aliases: verdict.aliases ?? [], chat: false, nodeId: id }
}

export type MailSender =
  | { ok: true; name: string; aliases: string[] }
  | { ok: false; name?: string; nodeId?: string; error: string }

/**
 * Who sent this mail, as the connection says, and whether this computer takes mail from it.
 * `here` is this computer's own name, for the error the sender reads.
 */
export async function judgeMailSender(ip: string | null | undefined, o: { verifyHost: HostVerifier; authDirPath: string; here?: string }): Promise<MailSender> {
  const auth = await loadAuth(o.authDirPath)
  const verdict = await asWorker(o.authDirPath, await o.verifyHost(ip, auth.damaged ? [] : auth.hosts))
  const here = o.here ? `'${o.here}'` : 'the computer you mailed'
  if (verdict.kind === 'self') return { ok: true, name: verdict.name, aliases: [] }
  if (verdict.kind === 'listed') return { ok: true, name: verdict.name, aliases: verdict.aliases }
  if (verdict.kind === 'unlisted') {
    return {
      ok: false, name: verdict.name, ...(verdict.nodeId ? { nodeId: verdict.nodeId } : {}),
      error: `mail refused: ${here} does not take mail from '${verdict.name}', which is not on its list of trusted computers. If both are yours, the owner lets it in on ${here}: seeyourai auth hosts add ${verdict.name} (or Add computer on its Access page)`,
    }
  }
  return {
    ok: false,
    error: `mail refused: ${here} takes mail only from computers it trusts, and could not tell which computer this is (it has to be one of the owner's own, untagged computers on the tailnet, calling it directly, with Tailscale running on both)`,
  }
}

// ---- What was refused, for the owner ------------------------------------------------------------

export interface RefusedSender {
  /** The Tailscale name of the machine, when Tailscale could say; else ''. */
  name: string
  /** The address it called from. */
  ip: string
  /** Its node id, when known: how a later listing makes the entry go away. Never shown. */
  nodeId?: string
  count: number
  firstAt: number
  lastAt: number
  /** The agent it last tried to reach. */
  lastTo: string
}

const FILE = 'mail-refused.json'
const KEEP = 20
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const LOG_AGAIN_MS = 60 * 60 * 1000
export const refusedMailFile = (home: string): string => join(home, FILE)

async function readRefused(home: string): Promise<RefusedSender[]> {
  const text = await readFile(refusedMailFile(home), 'utf8').catch(() => null)
  if (!text) return []
  try {
    const list = (JSON.parse(text) as { senders?: unknown }).senders
    if (!Array.isArray(list)) return []
    return list.filter((s): s is RefusedSender =>
      !!s && typeof s === 'object' && typeof (s as RefusedSender).ip === 'string' && typeof (s as RefusedSender).name === 'string' &&
      typeof (s as RefusedSender).count === 'number' && typeof (s as RefusedSender).lastAt === 'number')
  } catch {
    return []
  }
}

/** At most one write of the file per this long, however fast refused mail comes in. */
export const REFUSED_FLUSH_MS = 10_000

interface RefusedState { list: RefusedSender[]; lastWrite: number; dirty: boolean; timer: boolean; writing: Promise<unknown> }
const states = new Map<string, Promise<RefusedState>>()
const stateOf = (home: string): Promise<RefusedState> => {
  let st = states.get(home)
  if (!st) {
    st = readRefused(home).then(list => ({ list, lastWrite: -Infinity, dirty: false, timer: false, writing: Promise.resolve() }))
    states.set(home, st)
  }
  return st
}

/** Write what is counted in memory now (also run by the timer a refusal sets). */
export async function flushRefusedMail(home: string, now = Date.now()): Promise<void> {
  const st = await stateOf(home)
  if (!st.dirty) return void (await st.writing)
  st.dirty = false
  st.lastWrite = now
  const text = JSON.stringify({ senders: st.list }, null, 2) + '\n'
  st.writing = st.writing.then(() => writeFileAtomic(refusedMailFile(home), text)).catch(e => console.error(`mail: could not write ${refusedMailFile(home)}: ${e instanceof Error ? e.message : String(e)}`))
  await st.writing
}

/**
 * Count one refused mail, in memory; the file is written at most every ten seconds, and at most 20
 * senders are kept, so a flood of refused mail costs neither the disk nor memory. Returns whether to
 * write a log line: the first from a sender, then at most once an hour each.
 */
export async function recordRefusedMail(
  home: string,
  s: { name?: string; ip: string; nodeId?: string; to: string },
  now = Date.now(),
  o: { later?: (write: () => void, ms: number) => void } = {},
): Promise<boolean> {
  const st = await stateOf(home)
  const name = hostLabel(s.name ?? '')
  const key = (e: { nodeId?: string; ip: string }) => (s.nodeId ? e.nodeId === s.nodeId : !e.nodeId && e.ip === s.ip)
  const old = st.list.find(key)
  const to = String(s.to).slice(0, 80).replace(/[^\x21-\x7e]/g, '?')
  const entry: RefusedSender = old
    ? { ...old, name: name || old.name, ip: s.ip, count: old.count + 1, lastAt: now, lastTo: to }
    : { name, ip: s.ip, ...(s.nodeId ? { nodeId: s.nodeId } : {}), count: 1, firstAt: now, lastAt: now, lastTo: to }
  st.list = [entry, ...st.list.filter(e => e !== old)].filter(e => now - e.lastAt < MAX_AGE_MS).slice(0, KEEP)
  st.dirty = true
  const wait = st.lastWrite + REFUSED_FLUSH_MS - now
  if (wait <= 0) await flushRefusedMail(home, now)
  else if (!st.timer) {
    st.timer = true
    const later = o.later ?? ((write, ms) => { setTimeout(write, ms).unref?.() })
    later(() => { st.timer = false; void flushRefusedMail(home) }, wait)
  }
  return !old || now - old.lastAt >= LOG_AGAIN_MS
}

/** What the owner sees: refused senders from the last 30 days, without the ones that are trusted now. */
export async function refusedMail(home: string, authDirPath: string, now = Date.now()): Promise<Omit<RefusedSender, 'nodeId'>[]> {
  const auth = await loadAuth(authDirPath)
  const trusted = new Set<string>([...auth.hosts.map(h => h.nodeId), ...(await loadWorkers(authDirPath).catch(() => ({ workers: [] as { nodeId: string }[] }))).workers.map(w => w.nodeId)])
  const primary = await primaryNodeId(dirname(authDirPath))
  if (primary) trusted.add(primary)
  return (states.has(home) ? (await stateOf(home)).list : await readRefused(home))
    .filter(e => now - e.lastAt < MAX_AGE_MS && !(e.nodeId && trusted.has(e.nodeId)))
    .map(({ nodeId: _, ...e }) => e)
}

// ---- The migration: a fleet that mailed before the update keeps mailing --------------------------

/** What the migration looks at: the computers seen here before, and the ones mail went to or came from. */
export interface MailHistory {
  /** Names (and the name each reported for itself) and addresses of computers seen here (computers.json, hidden ones left out). */
  seen: { name: string; hostname?: string; ip?: string }[]
  /** The `@host` of every address in mail here, both ways (never `unverified`). */
  mailed: string[]
  /** Hidden here by the owner: never trusted by the migration, whatever the mail says. */
  hidden: string[]
}

/**
 * The computers to keep trusting after the update. Decided once (migrations/004): every machine that is
 *   - the owner's own (same Tailscale user as this one, neither tagged), as Tailscale says NOW, and
 *   - either seen here before (computers.json) or named in mail here, either way,
 *   - and not hidden here.
 * With sign-in required, the list already decided mail, so nothing is added.
 */
export async function trustComputersAlreadyInUse(
  authDirPath: string,
  history: MailHistory,
  o: { tailnet: Tailnet; tailscaleHere: boolean; now?: number; dry?: boolean; untrusted?: (names: string[]) => Promise<void> },
): Promise<string[]> {
  const auth = await loadAuth(authDirPath)
  if (auth.damaged) throw new Error('the sign-in file is damaged (see seeyourai auth status); nothing was changed')
  if (signInMode(auth) === 'on') return ['sign-in is required here, so the list of computers already decided mail: nothing added']
  const hidden = new Set(history.hidden.map(h => hostLabel(h)).filter(Boolean))
  const names = new Set<string>()
  const ips = new Set<string>()
  for (const c of history.seen) {
    if (hidden.has(hostLabel(c.name))) continue
    for (const n of [c.name, c.hostname]) if (hostLabel(n)) names.add(hostLabel(n))
    if (c.ip) ips.add(c.ip)
  }
  for (const h of history.mailed) if (hostLabel(h) && hostLabel(h) !== UNVERIFIED && !hidden.has(hostLabel(h))) names.add(hostLabel(h))
  if (!names.size && !ips.size) return ['no other computer was seen or mailed here: nothing to keep']
  const st = await o.tailnet.status()
  if (!st) {
    // A computer with no Tailscale was never mailed from another one; one where it is down now is tried again next time.
    if (!o.tailscaleHere) return ['Tailscale is not installed here, so no other computer can mail this one: nothing added']
    throw new Error('Tailscale could not say which computers these are (is it running?); nothing was changed, run seeyourai migrate again once it is up')
  }
  // Computers that mailed or were mailed and stay untrusted: the owner is told (once each, by the caller).
  const mailedNames = [...new Set(history.mailed.map(h => hostLabel(h)))].filter(n => n && n !== UNVERIFIED && !hidden.has(n))
  const tell = async (names: string[]) => { if (!o.dry && names.length && o.untrusted) await o.untrusted(names.sort()) }
  if (st.self.tagged) {
    await tell(mailedNames)
    return ['this computer is tagged in Tailscale, so it has no owner whose computers could be trusted: nothing added (mail from other computers is refused here)']
  }
  const have = new Set(auth.hosts.map(h => h.nodeId))
  const add: ListedHost[] = []
  const matched = new Set<string>()
  for (const p of st.peers) {
    const hit = [p.name, p.hostname].filter(n => names.has(n)).concat(p.ips.filter(ip => ips.has(ip)))
    if (!hit.length || hidden.has(p.name)) continue
    for (const n of [p.name, p.hostname]) matched.add(n)
    if (!sameOwner(p, st.self) || !hostLabel(p.name) || hostLabel(p.name) === UNVERIFIED || have.has(p.nodeId) || auth.hosts.some(h => h.name === p.name)) continue
    add.push({ name: p.name, nodeId: p.nodeId, addedAt: o.now ?? Date.now() })
    have.add(p.nodeId)
  }
  const lines = add.map(h => `${o.dry ? 'would keep' : 'kept'} ${h.name}: it may mail the agents here (it is on the list of trusted computers now)`)
  const left = [...names].filter(n => !matched.has(n)).sort()
  const notOwned = st.peers.filter(p => (names.has(p.name) || names.has(p.hostname)) && !sameOwner(p, st.self)).map(p => p.name)
  if (notOwned.length) lines.push(`not trusted: ${notOwned.join(', ')} (tagged in Tailscale, or not your own); its mail is refused here`)
  if (left.length) lines.push(`not on the tailnet now, so not trusted: ${left.join(', ')} (add one later with seeyourai auth hosts add <name>)`)
  if (!o.dry && add.length) {
    await updateAuth(authDirPath, s => ({ ...s, hosts: [...s.hosts, ...add.filter(h => !s.hosts.some(x => x.nodeId === h.nodeId || x.name === h.name))] }))
  }
  const refusedNow = new Set([...left, ...st.peers.filter(p => !sameOwner(p, st.self)).flatMap(p => [p.name, p.hostname])])
  await tell(mailedNames.filter(n => refusedNow.has(n)))
  return lines.length ? lines : ['nothing to add']
}
