// Operator/CLI side of the file mailbox (channels/mail/server.ts is the in-session
// side). Message shape and write-then-rename must match what its send_mail writes.

import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { expandTilde } from '../lib/core/paths.ts'
import { discoverPeers } from '../commands/discover.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { hiddenComputer, HiddenComputerError } from '../lib/system/known-computers.ts'
import { isMailboxName, type BotAddress } from './address.ts'
import { UNVERIFIED } from '../lib/core/unverified.ts'
import { authDir, HOST_CALL } from '../access/index.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { DEFAULT_PORT } from '../service/index.ts'
import { isDisabled } from '../agents/index.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { pastUsernameHint, resolveBot, type BotNames } from '../agents/names.ts'
import { noMailFor } from './no-mail.ts'

// A mail record is a mail envelope. `text` mirrors `body` for readers still keyed on it.
// subject/body/via are optional so legacy records parse; read them via bodyOf()/subjectOf().
// One hop in the provenance trace; mirrors channels/mail/mail.ts (duplicated: the channel imports nothing from src/).
export interface ReceivedHop {
  by: string
  host?: string
  at: string
}

export interface MailRecord {
  from: string
  to: string
  text: string
  body?: string
  subject?: string
  via?: string
  in_reply_to?: string
  received?: ReceivedHop[]
  id: string
  ts: string
  hops: number
  conversation_id: string
  /** Set by the receiving daemon: it could not tell which host delivered this, so `from` is only a claim. */
  unverified?: true
}

// Tolerates legacy records (only `text`). Duplicated from channels/mail/mail.ts: the channel imports nothing from src/.
export function bodyOf(rec: Partial<MailRecord> | null | undefined): string {
  return String(rec?.body ?? rec?.text ?? '')
}
export function subjectOf(rec: Partial<MailRecord> | null | undefined): string {
  return String(rec?.subject ?? '')
}

// Mirrors config.ts's BOT_MAIL_DIR resolution.
export function resolveMailDir(seeyouraiHome: string): string {
  const dir = expandTilde(process.env.BOT_MAIL_DIR || join(seeyouraiHome, 'mail'))
  assertMailSandboxed(dir)
  return dir
}

// Test backstop: under the test sandbox, refuse a live mailbox dir so a test with no
// temp home fails instead of writing into the real mail dir.
function assertMailSandboxed(dir: string): void {
  if (!process.env.SEEYOURAI_TEST_SANDBOX) return
  let forbidden: string[] = []
  try {
    forbidden = JSON.parse(process.env.SEEYOURAI_FORBIDDEN_MAIL || '[]')
  } catch {
    // unparseable list — treat as none
  }
  if (forbidden.includes(resolve(dir))) {
    throw new Error(
      `mail test-sandbox violation: refusing to touch the live mail dir "${resolve(dir)}". ` +
        `A test must pass an isolated temp home / BOT_MAIL_DIR — never the operator's real mailbox.`,
    )
  }
}

// Operator identities allowed as sender though they are not bots.
const RESERVED_SENDERS = new Set(['dashboard'])

/** The dashboard Mail tab's own mailbox. */
export const OPERATOR_MAILBOX = 'claude_dispatch'

// A sender must be registered (reserved name, declared bot, or existing participant), so a
// typo'd --from cannot mint a ghost mailbox.
export function isRegisteredSender(seeyouraiHome: string, botsDir: string | undefined, name: string): boolean {
  if (!name) return false
  if (RESERVED_SENDERS.has(name)) return true
  const mailRoot = resolveMailDir(seeyouraiHome)
  if (existsSync(join(mailRoot, name))) return true
  if (botsDir && existsSync(join(botsDir, `${name}.env`))) return true
  return false
}

// New record with minted id/ts/conversation_id; shared by local, remote and ingest paths.
function newRecord(
  to: string,
  text: string,
  opts: {
    from?: string
    conversationId?: string
    subject?: string
    via?: string
    hops?: number
    inReplyTo?: string
    originHost?: string
  } = {},
): MailRecord {
  const body = text
  const from = opts.from ?? 'cli'
  const ts = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const rec: MailRecord = {
    from,
    to,
    text, // legacy mirror
    body,
    subject: opts.subject ?? '',
    id: randomBytes(4).toString('hex'),
    ts,
    // hops is reply depth, kept across hosts. Network transit goes in `received`, so the
    // ceiling means the same everywhere.
    hops: opts.hops ?? 1,
    conversation_id: opts.conversationId || randomBytes(4).toString('hex'),
    received: [{ by: from, at: ts, ...(opts.originHost ? { host: opts.originHost } : {}) }],
  }
  if (opts.inReplyTo) rec.in_reply_to = opts.inReplyTo
  if (opts.via) rec.via = opts.via
  return rec
}

// Atomically drop a record into a local inbox (write-then-rename; must match the channel's send_mail).
export async function deliverRecord(
  seeyouraiHome: string,
  rec: MailRecord,
  opts: { botsDir?: string; requireKnown?: boolean } = {},
): Promise<MailRecord> {
  const mailRoot = resolveMailDir(seeyouraiHome)
  // An address is a bot's ID, current name, or current username; its mail box is under its current name.
  let resolved: BotNames | null = null
  if (isMailboxName(String(rec.to ?? ''))) {
    resolved = resolveBot(seeyouraiHome, rec.to)
    if (resolved) rec = { ...rec, to: resolved.name }
  }

  // Both become path segments below, and can come from a peer or a locked-down bot.
  for (const v of [rec.to, rec.id]) {
    if (!isMailboxName(String(v ?? ''))) throw new Error(`refusing mail record: '${v}' is not a plain name`)
  }

  const none = noMailFor(seeyouraiHome, rec.to)
  if (none) throw new MailValidationError(none)

  // A declared bot is accepted even if its channel never ran; checked only when a bots dir is known.
  if (opts.requireKnown && opts.botsDir) {
    if (!existsSync(join(mailRoot, rec.to)) && !existsSync(join(opts.botsDir, `${rec.to}.env`))) {
      const hint = !resolved ? pastUsernameHint(seeyouraiHome, rec.to) : null
      throw new Error(hint ?? `unknown agent '${rec.to}' (not declared, no inbox at ${mailRoot}/${rec.to})`)
    }
  }

  const inbox = join(mailRoot, rec.to, 'inbox')
  await mkdir(inbox, { recursive: true })

  const fname = `${Date.now()}-${rec.id}.json`
  await writeFileAtomic(join(inbox, fname), JSON.stringify(rec))
  return rec
}

// Deliver to a bot on this machine.
export async function messageBot(
  seeyouraiHome: string,
  botsDir: string,
  to: string,
  text: string,
  opts: { from?: string; conversationId?: string; subject?: string; hops?: number; inReplyTo?: string; originHost?: string } = {},
): Promise<{ conversationId: string; id: string; to: string; deliveredTo?: string; disabled?: true }> {
  const resolved = isMailboxName(to) ? resolveBot(seeyouraiHome, to) : null
  const rec = newRecord(to, text, opts)
  await deliverRecord(seeyouraiHome, rec, { botsDir, requireKnown: true })
  const dest = resolved?.name ?? rec.to
  const deliveredTo = resolved && to !== resolved.id ? `${resolved.username} (${resolved.id ?? resolved.name})` : undefined
  const off = await readFile(join(botsDir, `${dest}.env`), 'utf8').then(t => isDisabled(parseEnvFile(t)), () => false)
  return { conversationId: rec.conversation_id, id: rec.id, to: dest, ...(deliveredTo ? { deliveredTo } : {}), ...(off ? { disabled: true as const } : {}) }
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

export interface RemoteSendResult {
  conversationId: string
  id: string
  host: string
  ip: string
}

/**
 * The reachable computer called `host`: by its name on the network, or by the name it has as a worker of this one. The two
 * often differ, and the dashboard shows the worker's name too, so mail to that name must arrive as well.
 */
export async function peerCalled<P extends { name: string; hostname?: string | null; ip: string; nodeId?: string; reachable: boolean }>(peers: readonly P[], host: string, home: string): Promise<P | undefined> {
  const up = peers.filter(p => p.reachable)
  const named = up.find(p => p.name === host || p.hostname === host || p.ip === host)
  if (named) return named
  // Loaded only when the network has no such name: most mail never needs the list of workers.
  const { loadWorkers } = await import('../workers/index.ts')
  const nodeId = (await loadWorkers(authDir(home)).catch(() => null))?.workers.find(w => w.name === host)?.nodeId
  return nodeId ? up.find(p => p.nodeId === nodeId) : undefined
}

/** A Steward has no mail on any computer (no-mail.ts): said before anything is sent, with what does work. */
const isStewardName = (to: string): boolean => /^(steward|maintainer)$/i.test(to.split('+')[0]!)

// Deliver to a bot on another computer by POSTing to its daemon (`POST /api/mail`). `host` is
// a tailnet IP, a MagicDNS/short name, or a worker's name (peerCalled).
export async function messageBotRemote(
  host: string,
  to: string,
  text: string,
  opts: {
    from?: string
    conversationId?: string
    port?: number
    timeoutMs?: number
    subject?: string
    hops?: number
    inReplyTo?: string
    originHost?: string
    /** Whose hidden computers are refused (known-computers.ts); default this user's seeyourai home. */
    seeyouraiHome?: string
  } = {},
): Promise<RemoteSendResult> {
  const port = opts.port ?? DEFAULT_PORT
  const timeoutMs = opts.timeoutMs ?? 4000
  const home = opts.seeyouraiHome ?? defaultHarnessHome()
  if (isStewardName(to)) throw new Error(`${to}@${host} is a Steward, and a Steward has no mail: only the owner talks to it, in the dashboard (Computers, then ${host})`)

  // A hidden computer is never contacted: refused out loud, never dropped.
  const hidden = hiddenComputer(home, IPV4.test(host) ? { ip: host } : { name: host })
  if (hidden) throw new HiddenComputerError(hidden.name)

  let ip = IPV4.test(host) ? host : ''
  if (!ip) {
    const peers = await discoverPeers({ port, seeyouraiHome: home })
    const match = await peerCalled(peers, host, home)
    if (!match) {
      throw new Error(
        `no reachable seeyourai peer named '${host}' on the tailnet (run \`seeyourai discover\` to list peers)`,
      )
    }
    ip = match.ip
  }

  const rec = newRecord(to, text, opts)
  let res: Response
  try {
    res = await fetch(`http://${ip}:${port}/api/mail`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...HOST_CALL },
      body: JSON.stringify(rec),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw new Error(`remote mail delivery to ${host} (${ip}:${port}) failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`remote mail delivery to ${host} (${ip}:${port}) rejected: HTTP ${res.status}${body ? ` ${body}` : ''}`)
  }
  return { conversationId: rec.conversation_id, id: rec.id, host, ip }
}

export interface RouteResult {
  conversationId: string
  id: string
  /** true if this went out over the tailnet to another computer. */
  remote: boolean
  /** Resolved local mailbox name (local sends only). */
  to?: string
  /** Set when addressed by name rather than ID: "<username> (<ID>)". */
  deliveredTo?: string
  /** The agent is disabled: the message is kept in its inbox and read once it is enabled (agents/disabled.ts). */
  disabled?: true
  /** The host the message was addressed to (remote only). */
  host?: string
  /** The tailnet IP it resolved to (remote only). */
  ip?: string
}

// Single decision point for local vs remote. A remote send stamps `from` as
// <bot>@<originHost> so the recipient replies to the right host; delivery still keys on
// the bare name, so no ghost inbox forms.
export async function routeMessage(
  seeyouraiHome: string,
  botsDir: string,
  addr: BotAddress,
  text: string,
  opts: {
    from?: string
    conversationId?: string
    port?: number
    originHost?: string
    subject?: string
    hops?: number
    inReplyTo?: string
  } = {},
): Promise<RouteResult> {
  // Self-addressed remote (host is our own tailnet IP) collapses to a local drop
  // rather than a pointless round-trip through our own daemon.
  const isLocal = !addr.host || (!!opts.originHost && addr.host === opts.originHost)
  if (isLocal) {
    const { conversationId, id, to, deliveredTo, disabled } = await messageBot(seeyouraiHome, botsDir, addr.bot, text, {
      from: opts.from,
      conversationId: opts.conversationId,
      subject: opts.subject,
      hops: opts.hops,
      inReplyTo: opts.inReplyTo,
      originHost: opts.originHost,
    })
    return { conversationId, id, remote: false, to, ...(deliveredTo ? { deliveredTo } : {}), ...(disabled ? { disabled: true as const } : {}) }
  }

  const stampedFrom = opts.from && opts.originHost ? `${opts.from}@${opts.originHost}` : opts.from
  const r = await messageBotRemote(addr.host!, addr.bot, text, {
    seeyouraiHome,
    from: stampedFrom,
    conversationId: opts.conversationId,
    port: opts.port,
    subject: opts.subject,
    hops: opts.hops,
    inReplyTo: opts.inReplyTo,
    originHost: opts.originHost,
  })
  return { conversationId: r.conversationId, id: r.id, remote: true, host: addr.host!, ip: r.ip }
}

// Thrown on a malformed payload, or for an agent that has no mail, so the daemon can map it
// to a 400 (bad request) rather than a 500 (our fault).
export class MailValidationError extends Error {}

// Receive a record POSTed by a peer into the local inbox: fills missing fields, records
// the network hop, keeps hop depth unchanged.
export async function ingestRemoteRecord(
  seeyouraiHome: string,
  incoming: unknown,
  opts: { botsDir?: string; originHost?: string; originAliases?: string[]; unverified?: boolean } = {},
): Promise<MailRecord> {
  // A machine that calls itself what we call the unplaceable is not a place.
  if (opts.originHost?.toLowerCase() === UNVERIFIED) opts = { ...opts, originHost: undefined, unverified: true }
  const r = (incoming ?? {}) as Partial<MailRecord>
  // Body may arrive as `body` (mail) or `text` (legacy) — accept either.
  const body = typeof r.body === 'string' ? r.body : typeof r.text === 'string' ? r.text : undefined
  if (typeof r.from !== 'string' || typeof r.to !== 'string' || body === undefined) {
    throw new MailValidationError('mail ingest requires string fields: from, to, and body (or text)')
  }

  // The host half of `from` comes from the tailnet connection, not the payload; a payload
  // claiming another computer is rejected as a spoof. The bot name is only vouched for by that host.
  let from = r.from
  if (opts.originHost) {
    const at = from.indexOf('@')
    const bareFrom = at === -1 ? from : from.slice(0, at)
    const claimedHost = at === -1 ? null : from.slice(at + 1)
    const allowed = new Set([opts.originHost, ...(opts.originAliases ?? [])].filter(Boolean))
    if (claimedHost && !allowed.has(claimedHost)) {
      throw new MailValidationError(
        `origin host mismatch: payload claims from="${from}" but the connection came from "${opts.originHost}" — rejected as a possible spoof`,
      )
    }
    from = `${bareFrom}@${opts.originHost}`
  } else if (opts.unverified) {
    // Never a bare name: that would read as a bot (or the operator) of this computer.
    const claimed = from.split('@')[0]!.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40)
    from = `${claimed || 'someone'}@${UNVERIFIED}`
  }

  // Stamp the hop with the connection-derived host; a relaying peer cannot erase a hop it did not originate.
  const unverified = opts.unverified === true && !opts.originHost
  const priorTrace: ReceivedHop[] = Array.isArray(r.received) && !unverified ? r.received : []
  const crossing: ReceivedHop = {
    by: opts.originHost ? `daemon@${opts.originHost}` : 'daemon',
    at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    ...(opts.originHost ? { host: opts.originHost } : unverified ? { host: UNVERIFIED } : {}),
  }

  const stored: MailRecord = {
    from,
    to: r.to,
    text: body, // legacy mirror
    body,
    subject: typeof r.subject === 'string' ? r.subject : '',
    id: typeof r.id === 'string' && r.id ? r.id : randomBytes(4).toString('hex'),
    ts: typeof r.ts === 'string' && r.ts ? r.ts : new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    // Depth is unchanged by the crossing; it only climbs when a bot replies.
    hops: typeof r.hops === 'number' && r.hops > 0 ? r.hops : 1,
    conversation_id:
      typeof r.conversation_id === 'string' && r.conversation_id ? r.conversation_id : randomBytes(4).toString('hex'),
    received: [...priorTrace, crossing],
  }
  if (typeof r.in_reply_to === 'string' && r.in_reply_to) stored.in_reply_to = r.in_reply_to
  if (typeof r.via === 'string' && r.via && !unverified) stored.via = r.via
  if (unverified) stored.unverified = true
  // On purpose: `source` and the `gateway` marker are never taken from a peer. Mail from another
  // computer may never claim to be a local source (it would drop from/unverified/peer notices and
  // read as the operator's own chat). `stored` is built field by field, and these are removed
  // explicitly so a later change that spreads `r` cannot let them through.
  const loose = stored as unknown as Record<string, unknown>
  delete loose.source
  delete loose.gateway
  return await deliverRecord(seeyouraiHome, stored, { botsDir: opts.botsDir, requireKnown: !!opts.botsDir })
}

export interface MailMessage extends MailRecord {
  /** 'pending' = still in the recipient's inbox; 'processed' = moved to seen. */
  state: 'pending' | 'processed'
}

export interface InboxMessage extends MailRecord {
  /** The on-disk filename in the inbox, so a caller can ack an individual one. */
  file: string
}

// A mailbox participant has no live session and is drained on demand. The marker lets a
// sender's result say "may not be read for a while".
export interface MailboxMeta {
  kind: 'mailbox'
  note?: string
}

// True if `name` is already a mail participant on this computer (has an inbox dir).
export function mailParticipantExists(seeyouraiHome: string, name: string): boolean {
  return existsSync(join(resolveMailDir(seeyouraiHome), name, 'inbox'))
}

// The only way a turn-based mailbox is created: a phantom mailbox would shadow a real
// participant and swallow its mail.
export async function registerMailbox(seeyouraiHome: string, name: string): Promise<string> {
  const mailRoot = resolveMailDir(seeyouraiHome)
  const dir = join(mailRoot, name)
  const firstRegistration = !existsSync(join(dir, 'inbox'))
  await mkdir(join(dir, 'inbox'), { recursive: true })
  await mkdir(join(dir, 'seen'), { recursive: true })
  if (firstRegistration && !existsSync(join(dir, 'meta.json'))) {
    const meta: MailboxMeta = { kind: 'mailbox', note: 'turn-based participant; drained on wake, not by a live session' }
    await writeFile(join(dir, 'meta.json'), JSON.stringify(meta)).catch(() => {})
  }
  return dir
}

// Oldest first. Read-only by default (an absent participant returns [] and nothing is
// created); `register` creates it, `drain` moves returned messages to seen/.
export async function readInbox(
  seeyouraiHome: string,
  name: string,
  opts: { drain?: boolean; register?: boolean } = {},
): Promise<InboxMessage[]> {
  const mailRoot = resolveMailDir(seeyouraiHome)
  const dir = join(mailRoot, name)
  const inbox = join(dir, 'inbox')
  const seen = join(dir, 'seen')

  if (opts.register) await registerMailbox(seeyouraiHome, name)

  let files: string[] = []
  try {
    files = (await readdir(inbox)).filter(f => f.endsWith('.json') && !f.startsWith('.'))
  } catch {
    return [] // no inbox → not a participant here; create nothing
  }
  files.sort() // `${epochMs}-${id}.json` → chronological

  const out: InboxMessage[] = []
  for (const f of files) {
    try {
      const rec = JSON.parse(await readFile(join(inbox, f), 'utf8')) as MailRecord
      out.push({ ...rec, file: f })
    } catch {
      continue // skip unparseable, leave it in place for a human to inspect
    }
  }

  if (opts.drain && out.length) {
    await mkdir(seen, { recursive: true }) // participant exists (we just read it); ensure seen/
    for (const m of out) {
      try {
        await rename(join(inbox, m.file), join(seen, m.file))
      } catch {}
    }
  }
  return out
}

export interface MailSnapshot {
  messages: MailMessage[] // chronological (oldest → newest)
  bots: string[] // every bot that appears as a sender or recipient
  pending: number // count still awaiting delivery
}

/** How far back the UI and activity views look when they ask for "everything": mail older than this is not read. */
export const MAIL_WINDOW_MS = 14 * 24 * 60 * 60_000

export interface GatherMailOpts {
  /** The newest this many messages (default 200); 0 = no cap. */
  limit?: number
  /** Only mail whose file is newer than this many ms ago. Unset = no window (a migration reads all). */
  windowMs?: number
  /** Leave out letters from or to these: the Steward's old ones, for a caller it never answers (host/gate.ts hiddenFrom). */
  hidden?: (name: string) => boolean
}

/** Is a letter from or to one of these (or a job or copy of it, `<name>+<id>`)? */
export const letterOf = (m: Pick<MailRecord, 'from' | 'to'>, is: (name: string) => boolean): boolean => [m.from, m.to].some(a => is(String(a ?? '').split('+')[0]!))

/** The epoch ms a mail file's name starts with (`${epochMs}-${id}.json`), or null when it has none. */
const fileEpoch = (name: string): number | null => {
  const m = /^(\d{10,})-/.exec(name.slice(name.lastIndexOf('/') + 1))
  return m ? Number(m[1]) : null
}

// Raw records plus delivery state (inbox = pending, seen = processed), for UIs. File names start with
// their epoch ms, so the newest are found by listing and sorting names; only those files are read.
export async function gatherMail(seeyouraiHome: string, opts: GatherMailOpts = {}): Promise<MailSnapshot> {
  const mailRoot = resolveMailDir(seeyouraiHome)
  if (!existsSync(mailRoot)) return { messages: [], bots: [], pending: 0 }

  const limit = opts.limit ?? 200
  const cutoff = opts.windowMs !== undefined ? Date.now() - opts.windowMs : null
  const entries: { rel: string; state: 'processed' | 'pending'; epoch: number | null; order: number }[] = []
  // 'seen' first so de-dupe keeps the processed copy.
  for (const [sub, state] of [['seen', 'processed'], ['inbox', 'pending']] as const) {
    // seen/ also holds YYYY-MM/ folders of finished months (mail/seen.ts); the files directly in it are the oldest month.
    const globs = sub === 'seen' ? [`*/seen/*.json`, `*/seen/*/*.json`] : [`*/${sub}/*.json`]
    for (const pattern of globs) {
      const glob = new Bun.Glob(pattern)
      for await (const rel of glob.scan({ cwd: mailRoot })) {
        const epoch = fileEpoch(rel)
        if (cutoff !== null && epoch !== null && epoch < cutoff) continue
        entries.push({ rel, state, epoch, order: entries.length })
      }
    }
  }
  // Files with no epoch in their name cannot be placed in time: they come first, so they are always read.
  const newestFirst = [...entries].sort((x, y) => (y.epoch ?? Infinity) - (x.epoch ?? Infinity) || x.order - y.order)
  const wantRead = limit > 0 ? limit : newestFirst.length

  const records: MailMessage[] = []
  const read = async (e: (typeof entries)[number]) => {
    try {
      const rec = JSON.parse(await readFile(join(mailRoot, e.rel), 'utf8')) as MailRecord
      return opts.hidden && letterOf(rec, opts.hidden) ? null : { ...rec, state: e.state } as MailMessage
    } catch {
      return null
    }
  }
  // Read the newest `limit` files; unreadable files and duplicate ids can leave fewer, so read on until enough.
  const ids = new Set<string>()
  let kept = 0
  for (let i = 0; i < newestFirst.length && (limit <= 0 || kept < limit); ) {
    const batch = newestFirst.slice(i, i + Math.max(1, wantRead - kept))
    i += batch.length
    for (const r of await Promise.all(batch.map(read))) {
      if (!r) continue
      records.push(r)
      if (r.id === undefined || !ids.has(r.id)) kept++
      if (r.id !== undefined) ids.add(r.id)
    }
  }
  // Back in 'seen'-before-'inbox' order, so de-dupe keeps the processed copy.
  records.sort((x, y) => (x.state === y.state ? 0 : x.state === 'processed' ? -1 : 1))

  const seenIds = new Set<string>()
  const deduped: MailMessage[] = []
  for (const rec of records) {
    if (rec.id !== undefined && seenIds.has(rec.id)) continue
    if (rec.id !== undefined) seenIds.add(rec.id)
    deduped.push(rec)
  }

  deduped.sort((a, b) => (a.ts ?? '').localeCompare(b.ts ?? ''))
  const messages = limit > 0 ? deduped.slice(-limit) : deduped

  const bots = Array.from(new Set(messages.flatMap(m => [m.from, m.to]).filter(Boolean))).sort()
  const pending = messages.filter(m => m.state === 'pending').length
  return { messages, bots, pending }
}

// Operator inbox: pure views over a gatherMail() snapshot, from the operator's seat
// (`out` = operator to bot, `in` = bot to operator).

export interface InboxThread {
  bot: string // the peer on the other end
  last: string // ISO ts of the most recent message either way
  total: number // messages exchanged with this peer
  unread: number // inbound messages still pending in the operator's inbox
}

export interface InboxMessageView {
  id: string
  dir: 'in' | 'out'
  from: string
  to: string
  text: string
  subject: string
  ts: string
  conversation_id: string
  state: 'pending' | 'processed'
}

// Identities may be bare or host-qualified (bot@host); collapse them so a cross-host reply
// threads with the outbound it answers.
const bareBot = (name: string): string => name.split('@')[0] ?? name

/**
 * Who a name is in the operator's own view (`me`): the bare bot, except that a
 * sender with a host is never the operator here, and an unverified one is nobody.
 * Both keep their full name. Bare names are this machine's.
 */
const partyOf = (name: string, me: string): string => {
  const bare = bareBot(name)
  return name.endsWith(`@${UNVERIFIED}`) || bare === me || bare === OPERATOR_MAILBOX || RESERVED_SENDERS.has(bare) ? name : bare
}

const otherEnd = (m: MailMessage, me: string): string | null => {
  const f = partyOf(m.from, me)
  const t = partyOf(m.to, me)
  return f === me ? t : t === me ? f : null
}

/** One row per peer the operator has exchanged mail with, most-recent first. */
export function operatorThreads(messages: MailMessage[], me: string): InboxThread[] {
  const byBot = new Map<string, InboxThread>()
  for (const m of messages) {
    const bot = otherEnd(m, me)
    if (!bot) continue // traffic not involving the operator
    const t = byBot.get(bot) ?? { bot, last: m.ts, total: 0, unread: 0 }
    t.total++
    if (m.ts > t.last) t.last = m.ts
    // Unread = a message TO the operator still sitting in their inbox.
    if (m.to === me && m.state === 'pending') t.unread++
    byBot.set(bot, t)
  }
  return [...byBot.values()].sort((a, b) => b.last.localeCompare(a.last))
}

/** Conversation with one bot, oldest first; matches the bare name so cross-host records thread. */
export function operatorConversation(messages: MailMessage[], me: string, bot: string): InboxMessageView[] {
  const other = partyOf(bot, me)
  return messages
    .filter(m => {
      const f = partyOf(m.from, me), t = partyOf(m.to, me)
      return (f === me && t === other) || (f === other && t === me)
    })
    .sort((a, b) => (a.ts ?? '').localeCompare(b.ts ?? ''))
    .map(m => ({
      id: m.id,
      dir: m.from === me ? 'out' : 'in',
      from: m.from,
      to: m.to,
      text: bodyOf(m),
      subject: subjectOf(m),
      ts: m.ts,
      conversation_id: m.conversation_id,
      state: m.state,
    }))
}

/**
 * Mark the operator's inbound mail from one peer read (inbox/ to seen/), as a bot's channel
 * does for its own. Nothing else drains the operator's mailbox. Matches the bare sender name.
 */
export async function markOperatorRead(seeyouraiHome: string, me: string, bot: string): Promise<number> {
  const dir = join(resolveMailDir(seeyouraiHome), me)
  const inbox = join(dir, 'inbox')
  const seen = join(dir, 'seen')
  let files: string[] = []
  try {
    files = (await readdir(inbox)).filter(f => f.endsWith('.json') && !f.startsWith('.'))
  } catch {
    return 0 // no mailbox → nothing to mark
  }
  const other = partyOf(bot, me)
  let moved = 0
  for (const f of files) {
    try {
      const rec = JSON.parse(await readFile(join(inbox, f), 'utf8')) as MailRecord
      if (partyOf(rec.from ?? '', me) !== other) continue
      await mkdir(seen, { recursive: true })
      await rename(join(inbox, f), join(seen, f))
      moved++
    } catch {
      continue // unparseable or already gone — leave it for a human to inspect
    }
  }
  return moved
}

// Operator outbox (mail/<from>/sent/): a cross-host send writes nothing locally, so it is
// recorded here and merged into the conversation, deduped by id. For same-host sends the
// recipient-inbox copy wins.
export interface OutboundRecord {
  from: string
  to: string // may be bot@host for a cross-host send
  text: string
  subject: string
  id: string
  ts: string
  conversation_id: string
  remote: boolean
}

export async function recordOutbound(seeyouraiHome: string, rec: OutboundRecord): Promise<void> {
  const dir = join(resolveMailDir(seeyouraiHome), rec.from, 'sent')
  await mkdir(dir, { recursive: true })
  const stamp = Date.parse(rec.ts) || Date.now()
  const file = join(dir, `${stamp}-${rec.id}.json`)
  await writeFile(file, JSON.stringify({ ...rec, body: rec.text })).catch(() => {})
}

// Outbox as MailMessage records. State is 'pending' (shown as delivered): a cross-host
// send is never claimed seen.
export async function readOutbound(seeyouraiHome: string, from: string): Promise<MailMessage[]> {
  const dir = join(resolveMailDir(seeyouraiHome), from, 'sent')
  let files: string[]
  try {
    files = (await readdir(dir)).filter(f => f.endsWith('.json') && !f.startsWith('.'))
  } catch {
    return []
  }
  const out: MailMessage[] = []
  for (const f of files) {
    try {
      const r = JSON.parse(await readFile(join(dir, f), 'utf8')) as OutboundRecord & { body?: string }
      out.push({
        from: r.from, to: r.to, text: r.text, body: r.body ?? r.text, subject: r.subject,
        id: r.id, ts: r.ts, hops: 1, conversation_id: r.conversation_id, state: 'pending',
      })
    } catch {
      continue
    }
  }
  return out
}

export interface MailLogOpts {
  bot?: string
  conversationId?: string
  limit?: number
}

// Chronological, de-duped, filtered lines; empty when nothing matches.
export async function mailLog(seeyouraiHome: string, opts: MailLogOpts = {}): Promise<string[]> {
  const limit = opts.limit ?? 50
  let filtered: MailRecord[] = (await gatherMail(seeyouraiHome, limit > 0 ? { limit: 0, windowMs: MAIL_WINDOW_MS } : { limit: 0 })).messages
  if (opts.bot) {
    filtered = filtered.filter(r => r.from === opts.bot || r.to === opts.bot)
  }
  if (opts.conversationId) {
    filtered = filtered.filter(r => r.conversation_id === opts.conversationId)
  }

  const limited = limit > 0 ? filtered.slice(-limit) : filtered

  return limited.map(r => {
    const ts = r.ts ?? '?'
    const from = r.from ?? '?'
    const to = r.to ?? '?'
    const conv = r.conversation_id ?? '-'
    const hops = r.hops ?? '?'
    const subject = subjectOf(r)
    const subj = subject ? `[${subject}] ` : ''
    return `[${ts}] ${from} -> ${to} (conv:${conv} hops:${hops}): ${subj}${bodyOf(r)}`
  })
}
