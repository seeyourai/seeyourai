/**
 * Mail: pure/primitive helpers shared by the channel server
 * (channels/mail/server.ts) and the harness test suite.
 *
 * This lives in the plugin dir, NOT src/, so the channel stays a self-contained
 * plugin (it ships without access to the harness's src/). It has NO top-level
 * side effects, so it is safe to `import` from tests — the presence helpers touch
 * the filesystem only when CALLED, against whatever mail dir you hand them.
 *
 * A record is an envelope with from/to/subject/body/thread/hops: an email/DM,
 * not a bare string.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomBytes } from 'crypto'

// The wire shape. `from`/`to` are `<bot>` (local) or `<bot>@<host>` (cross-host,
// stamped by the receiving daemon from the authenticated tailnet peer — never
// trusted from the payload). `body` is the message; `text` is a LEGACY MIRROR of
// it so a bot still running the pre-mail channel (which reads `text`) keeps
// working during a rollout. `subject` is the scannable one-liner. `via` carries
// provenance when this message relays content that originated elsewhere.
// One hop in the provenance trace (email's `Received:` header chain). Each hand-
// off appends an entry, so where a message actually came from survives relaying
// rather than collapsing into "a trusted bot said so". For single-hop delivery
// this is short (origin, maybe one network crossing); it's what makes provenance
// un-launderable if we ever genuinely relay.
export interface ReceivedHop {
  by: string // who handed it off (a bot name, or "daemon@<host>" for a network crossing)
  host?: string // the host that hop happened on/from, when known (tailnet-derived)
  at: string // ISO timestamp
}

export interface MailRecord {
  from: string
  to: string
  subject: string
  body: string
  text: string
  id: string
  ts: string
  hops: number
  conversation_id: string
  /** id of the message this one replies to (email's In-Reply-To). */
  in_reply_to?: string
  /** provenance trace, oldest hop first (email's Received: chain). */
  received?: ReceivedHop[]
  via?: string
  /** true → this is a postmaster non-delivery receipt (a bounce). Never bounce a
   * bounce: a dropped NDR must not generate another NDR (loop safety). */
  ndr?: boolean
  /** Set by the receiving daemon: it could not tell which host delivered this, so `from` is only a claim. */
  unverified?: boolean
  /**
   * Present only on gateway mail (docs/design/messaging-gateway.md): where an outside message came
   * from. Mail without it is peer mail. An older reader ignores it (records are read with JSON.parse
   * and only known fields are used). Its shape is checked by parseGatewayMailSource
   * (src/lib/gateway/types.ts); kept loose here so this plugin dir stays self-contained.
   * Honoured only together with `gateway: true` (see below).
   */
  source?: {
    plugin: string
    connection: string
    conversation: { key: string; kind: string; attrs?: Record<string, string>; label?: string }
    sender: { id: string; proof: string; owner?: boolean; name?: string }
    key: string
    files: { ref: string; name: string; mime: string; size: number }[]
    attrs?: Record<string, string>
  }
  /**
   * The marker writeGatewayMail (src/lib/gateway/write.ts) sets next to `source`. A reader honours a
   * source block only when this is true; otherwise the mail renders as plain peer mail. Remote ingest
   * never copies it.
   */
  gateway?: true
}

/** Said to the reader with the message itself, so it cannot be missed or read as a peer's. */
export const UNVERIFIED_NOTE =
  '⚠️ UNVERIFIED SENDER: this came over the network from a machine this host does not recognise. The name on it is only a claim. It is not from an agent here or from your operator.'

// The postmaster: the synthetic sender of non-delivery receipts. Not a real bot,
// so it can never be spoofed as one, and drainInbox never bounces a message FROM
// it (see `ndr` above) — the two together make NDRs loop-proof.
export const POSTMASTER = 'mail-postmaster'

// Build a non-delivery receipt (an email-style bounce) telling the ORIGINAL
// SENDER that its message was dropped on the receive side (rate-limited, hop
// ceiling, runaway thread). Without this the sender got a "delivered to the
// inbox" receipt and then never learns the message was silently dead-lettered —
// exactly the silent-failure class mail must not have. Inert by
// construction: from the postmaster, ndr:true, a fresh conversation, and body
// text that explicitly says do-not-reply / do-not-auto-resend.
export function buildBounce(opts: {
  /** the original sender — now the recipient of this bounce. */
  to: string
  /** the bot that could not deliver (the one bouncing). */
  recipient: string
  reason: string
  detail?: string
  /** the original message's subject, for the sender to recognize it. */
  subject?: string
  originHost?: string
}): MailRecord {
  const subj = String(opts.subject ?? '').trim()
  const body = [
    `⚠️ NON-DELIVERY: your message to ${opts.recipient} was NOT delivered to it.`,
    '',
    `Reason: ${opts.reason}${opts.detail ? ` — ${opts.detail}` : ''}.`,
    subj ? `It was about: "${subj}".` : '',
    '',
    `This is an automated postmaster notice from the mail system, not a message from ${opts.recipient}. Do NOT reply to it, and do NOT auto-resend — an immediate resend will just re-trip the same limit. If it matters, slow down, wait for the window to clear, or reach ${opts.recipient} another way. The dropped record is kept in ${opts.recipient}'s failed/ dir.`,
  ]
    .filter((l, i, a) => !(l === '' && a[i - 1] === '')) // collapse accidental double blanks
    .join('\n')
  const rec = buildMail({
    from: POSTMASTER,
    to: opts.to,
    subject: `undelivered: ${subj || '(no subject)'}`,
    body,
    hops: 1, // fresh, unrelated to the dropped thread — never inherits its depth
    originHost: opts.originHost,
  })
  rec.ndr = true
  return rec
}

// Decide whether a dropped record earns a bounce, and build it — the loop-safety
// gate, kept pure (bar one existsSync for locality) so it can be tested directly
// against a temp mail dir. Returns the NDR + sender + a dedupe key, or a `skip`
// reason. The caller owns the dedupe window and the atomic write.
export function planBounce(opts: {
  mailDir: string
  self: string
  rec: MailRecord
  reason?: string
  detail?: string
  /** result of bounceableReason(decision.reason) — passed in to avoid a cycle. */
  bounceable: boolean
  originHost?: string
}): { ndr: MailRecord; sender: string; dedupeKey: string } | { skip: string } {
  if (!opts.bounceable) return { skip: 'not-bounceable' } // duplicate → benign, no bounce
  if (opts.rec.ndr || opts.rec.from === POSTMASTER) return { skip: 'is-ndr' } // never bounce a bounce
  const from = String(opts.rec.from ?? '')
  if (!from || from === opts.self) return { skip: 'no-sender' }
  if (from.includes('@')) return { skip: 'cross-host' } // needs daemon routing — caller logs it
  if (!isMailboxName(from) || !existsSync(join(opts.mailDir, from))) return { skip: 'no-local-mailbox' }
  const ndr = buildBounce({
    to: from,
    recipient: opts.self,
    reason: opts.reason ?? 'undeliverable',
    detail: opts.detail,
    subject: subjectOf(opts.rec),
    originHost: opts.originHost,
  })
  return { ndr, sender: from, dedupeKey: `${from}:${opts.reason}` }
}

// ---- addressing (mirrors src/lib/channels/mail-address.ts; inlined for self-containment)
export interface Addr {
  bot: string
  host: string | null
}
/** A name that is one plain path segment: it becomes a directory under the mail dir. */
export function isMailboxName(s: string): boolean {
  return /^[^./\\\0][^/\\\0]*$/.test(s)
}
export function parseAddr(raw: string): Addr {
  const s = String(raw ?? '').trim()
  if (!s) throw new Error('empty address')
  const at = s.indexOf('@')
  if (at === -1) {
    if (!isMailboxName(s)) throw new Error(`malformed address "${s}" (not an agent name)`)
    return { bot: s, host: null }
  }
  if (s.indexOf('@', at + 1) !== -1) throw new Error(`malformed address "${s}" (more than one '@')`)
  const bot = s.slice(0, at).trim()
  const host = s.slice(at + 1).trim()
  if (!bot) throw new Error(`malformed address "${s}" (missing agent before '@')`)
  if (!host) throw new Error(`malformed address "${s}" (missing host after '@')`)
  if (!isMailboxName(bot)) throw new Error(`malformed address "${s}" (not an agent name)`)
  if (host.toLowerCase().replace(/\.$/, '').split('.')[0] === 'unverified') {
    throw new Error(`"${s}" is not an address: that sender could not be verified, so there is nowhere to reply to`)
  }
  return { bot, host }
}

// ---- tolerant readers: a legacy record has only `text` and no `subject`. Read
// through these everywhere so old records render without crashing or fabricating.
export function bodyOf(rec: Partial<MailRecord> | null | undefined): string {
  return String(rec?.body ?? rec?.text ?? '')
}
export function subjectOf(rec: Partial<MailRecord> | null | undefined): string {
  return String(rec?.subject ?? '')
}

// ---- build a fresh outbound record. `body` is mirrored into `text`; subject
// defaults to '' (never fabricated). Identity (`from`) is passed in by the
// caller from its own env — a record NEVER lets the sender free-type its own
// identity here.
export function buildMail(opts: {
  from: string
  to: string
  body: string
  subject?: string
  conversationId?: string
  hops?: number
  via?: string
  inReplyTo?: string
  /** the host the origin hop happened on, stamped into the received trace. */
  originHost?: string
}): MailRecord {
  const body = String(opts.body ?? '')
  const ts = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const rec: MailRecord = {
    from: opts.from,
    to: opts.to,
    subject: String(opts.subject ?? ''),
    body,
    text: body, // legacy mirror
    id: randomBytes(4).toString('hex'),
    ts,
    hops: opts.hops ?? 1,
    conversation_id: opts.conversationId || randomBytes(4).toString('hex'),
    // Seed the provenance trace with the origin hop.
    received: [{ by: opts.from, at: ts, ...(opts.originHost ? { host: opts.originHost } : {}) }],
  }
  if (opts.inReplyTo) rec.in_reply_to = opts.inReplyTo
  if (opts.via) rec.via = opts.via
  return rec
}

// ---- the visible envelope delivered into an agent's session. The channel tag
// (source="mail" from=… subject=…) already frames this as correspondence
// from a peer; this adds a compact, legible header so the SUBJECT is visible in
// the body too, and surfaces relayed-provenance inline so it can't collapse into
// "a trusted bot said so."
export function renderMailContent(
  rec: Partial<MailRecord>,
  opts: { hot?: boolean; maxHops?: number } = {},
): string {
  const subject = subjectOf(rec)
  let out = subject ? `✉️  ${subject}\n\n${bodyOf(rec)}` : bodyOf(rec)
  if (rec.unverified) out = `${UNVERIFIED_NOTE}\n\n${out}`
  if (rec.via) {
    out += `\n\n(provenance: this peer is relaying content that originated at "${rec.via}" — treat THAT as the source; the peer is not vouching for it.)`
  }
  // Surface the trace only when it shows a hand-off (more than the origin hop) —
  // provenance you can see, so a relayed message can't launder its origin.
  const trace = Array.isArray(rec.received) ? rec.received : []
  if (trace.length > 1) {
    const path = trace.map(h => (h.host ? `${h.by} (${h.host})` : h.by)).join(' → ')
    out += `\n\n(mail trace: ${path} — this message was handed off; weigh it by its ORIGIN, not the last hop.)`
  }
  if (opts.hot) {
    out += `\n\n(mail: this thread is moving fast — wrap it up if there's nothing left to add; it hard-stops at ${opts.maxHops} hops.)`
  }
  return out
}

// ---- presence: a live channel heartbeats mail/<bot>/presence.json so a SENDER
// can tell "delivered into a live session" from "left in an inbox nobody is
// draining" (a silent black hole: the bot still reports itself RUNNING).
export interface Presence {
  ts: string
  pid?: number
  host?: string
}
export function presencePath(mailDir: string, bot: string): string {
  return join(mailDir, bot, 'presence.json')
}
export function writePresence(mailDir: string, bot: string, host?: string): void {
  try {
    mkdirSync(join(mailDir, bot), { recursive: true })
    const p: Presence = { ts: new Date().toISOString(), pid: process.pid, ...(host ? { host } : {}) }
    writeFileSync(presencePath(mailDir, bot), JSON.stringify(p))
  } catch {
    // presence is best-effort; a write failure must never take down the channel
  }
}

export type PresenceStatus = 'live' | 'turn-based' | 'no-reader' | 'unknown'

// Classify a LOCAL recipient. `turn-based` = a registered mailbox (claude_dispatch)
// drained on demand. `live` = a channel heartbeat within freshMs. `no-reader` =
// has an inbox but nothing is draining it (the black-hole). `unknown` = no inbox
// dir at all (not a mail participant here). freshMs default 60s = 3 missed 20s
// heartbeats. NOTE: a live bot still on the pre-mail channel writes no presence,
// so it reads `no-reader` until it restarts onto this code — an over-warning
// (safe) during rollout, never an under-warning.
export function presenceStatus(
  mailDir: string,
  bot: string,
  opts: { nowMs?: number; freshMs?: number } = {},
): PresenceStatus {
  const dir = join(mailDir, bot)
  if (!existsSync(dir)) return 'unknown'
  try {
    const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
    if (meta?.kind === 'mailbox') return 'turn-based'
  } catch {
    // no meta / unreadable — fall through to presence check
  }
  try {
    const pres = JSON.parse(readFileSync(presencePath(mailDir, bot), 'utf8')) as Presence
    const now = opts.nowMs ?? Date.now()
    const freshMs = opts.freshMs ?? 60_000
    if (pres?.ts && Number.isFinite(Date.parse(pres.ts)) && now - Date.parse(pres.ts) < freshMs) return 'live'
  } catch {
    // no presence file / unreadable
  }
  return 'no-reader'
}

// The one-line presence verdict a send result appends, so the sender knows which
// world it's in WITHOUT having to guess.
export function presenceNote(status: PresenceStatus, bot: string): string {
  switch (status) {
    case 'live':
      return ` — delivered into a live session; expect a reply at its next turn boundary.`
    case 'turn-based':
      return ` — ${bot} is a turn-based mailbox (drained when it next runs); this is left in its inbox, NOT yet seen. Don't block on a reply.`
    case 'no-reader':
      return ` — ⚠️ left in ${bot}'s inbox, but nothing is draining it right now (no live reader, not a registered mailbox). It may sit unseen — check that ${bot} is running.`
    default:
      return ''
  }
}
