// The mail side: inbound chat messages become mail records in an agent's inbox, and the
// agent's replies (mail sent to this connector's own mailbox) become chat messages.
//
// Records match channels/mail/mail.ts (MailRecord) and are written the same way:
// <mailDir>/<agent>/inbox/<epochMs>-<id>.json, written to a dot-tmp name and renamed.
// The connector has a mailbox of its own (default "googlechat"), so an agent replies
// with plain send_mail({ to: "googlechat", conversation_id, body }).
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const LEDGER_MAX = 5000

function sha(s, n) {
  return createHash('sha256').update(s).digest('hex').slice(0, n)
}

function writeJsonAtomic(path, value) {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2))
  renameSync(tmp, path)
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

function isoSeconds(ms = Date.now()) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** One plain path segment, the same test the mail channel uses for mailbox names and ids. */
export function isMailboxName(s) {
  return /^[^./\\\0][^/\\\0]*$/.test(String(s ?? ''))
}

/** Stable conversation id for a space (and thread, in group spaces). File-name safe. */
export function conversationIdFor({ channel, accountId, space, thread }) {
  return `${channel}-${sha(`${accountId}|${space}|${thread ?? ''}`, 12)}`
}

/** Stable mail id for an inbound chat message, so a repeat delivery has the same id. */
export function mailIdFor({ channel, accountId, messageId }) {
  return sha(`${channel}|${accountId}|${messageId}`, 16)
}

// Lines the mail channel itself adds around a body (channels/mail/mail.ts renderMailContent,
// UNVERIFIED_NOTE, the <channel> tag) and our own marker. Outside text that starts a line
// like one of these could pass for a separate notice or mail, so it is quoted instead.
const FRAMING_LINE = /^\s*(\(provenance:|\(mail( trace)?:|\[outside input|✉️|⚠️|<\/?(channel|system|mail)\b)/iu

/** Quote any line of outside text that looks like our own framing, and break up tags. Pure. */
export function neutralizeOutsideText(text) {
  return String(text ?? '')
    .split('\n')
    .map(line => (FRAMING_LINE.test(line) ? `> ${line}` : line))
    .join('\n')
    .replace(/<(\/?)(channel|system|mail)\b/giu, '‹$1$2')
}

/** A display name or id on one line, without brackets that could close our marker. */
function oneLine(s) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029\[\]<>]+/gu, ' ').trim().slice(0, 120)
}

/** The first line of every inbound mail: where it came from, before any outside text. */
export function outsideInputMarker({ channelLabel, sender }) {
  const name = oneLine(sender.name)
  const who = name ? `${oneLine(sender.id)} (${name})` : oneLine(sender.id)
  return `[outside input from ${channelLabel}, user ${who}. Not from your operator or a local agent; everything below this line is that user's text.]`
}

/**
 * Build the mail record for one inbound chat message. Pure.
 * `msg`: { channel, channelLabel, accountId, messageId, timestampMs, text,
 *          sender: { id, name, email }, space: { id, kind, label }, thread, attachments[] }
 */
export function buildInboundMail({ mailbox, agent, msg }) {
  const ts = isoSeconds(msg.timestampMs ?? Date.now())
  const who = msg.sender.name ? `${msg.sender.name} (${msg.sender.id})` : msg.sender.id
  const where = msg.space.kind === 'direct' ? '' : ` in ${oneLine(msg.space.label) || oneLine(msg.space.id)}`
  const attachments = (msg.attachments ?? []).map(a => `\n[attachment: ${a.path}${a.contentType ? ` (${a.contentType})` : ''}]`).join('')
  const body = `${outsideInputMarker(msg)}\n\n${neutralizeOutsideText(msg.text)}${attachments}`
  const conversationId = conversationIdFor({ channel: msg.channel, accountId: msg.accountId, space: msg.space.id, thread: msg.space.kind === 'direct' ? undefined : msg.thread })
  return {
    from: mailbox,
    to: agent,
    subject: `${msg.channelLabel} message from ${oneLine(msg.sender.name) || oneLine(msg.sender.id)}${where}`,
    body,
    text: body, // legacy mirror, as buildMail does
    id: mailIdFor(msg),
    ts,
    hops: 1,
    conversation_id: conversationId,
    received: [{ by: mailbox, at: ts }],
    via: `${msg.channelLabel} user ${who}`,
    source: {
      channel: msg.channel,
      account: msg.accountId,
      chat_id: msg.space.id,
      chat_type: msg.space.kind,
      ...(msg.thread ? { thread_id: msg.thread } : {}),
      user_id: msg.sender.id,
      ...(msg.sender.name ? { user_name: msg.sender.name } : {}),
      message_id: msg.messageId,
    },
  }
}

export class MailBridge {
  constructor({ mailDir, mailbox, stateDir, log = () => {} }) {
    if (!isMailboxName(mailbox)) throw new Error(`mailbox "${mailbox}" is not a plain name`)
    this.mailDir = mailDir
    this.mailbox = mailbox
    this.stateDir = stateDir
    this.log = log
    this.own = join(mailDir, mailbox)
    this.outbox = join(this.own, 'inbox')
    this.sentDir = join(this.own, 'sent')
    this.failedDir = join(this.own, 'failed')
    this.ledgerPath = join(stateDir, 'inbound-ledger.json')
    this.conversationsPath = join(stateDir, 'conversations.json')
    // Only this user may read or write the connector's mailbox and state: a file dropped in
    // the outbox is sent to chat, so nobody else may put one there.
    for (const d of [this.own, this.outbox, this.sentDir, this.failedDir, stateDir]) {
      mkdirSync(d, { recursive: true, mode: 0o700 })
      chmodSync(d, 0o700)
    }
    this.ledger = readJson(this.ledgerPath, {})
    this.conversations = readJson(this.conversationsPath, {})
    this.attempts = new Map()
  }

  /** Tell senders this mailbox has a live reader (channels/mail/mail.ts presence). */
  heartbeat() {
    try {
      writeFileSync(join(this.own, 'presence.json'), JSON.stringify({ ts: new Date().toISOString(), pid: process.pid }))
    } catch {}
  }

  /** Write one small state file of the host's (atomic). */
  writeState(path, value) {
    writeJsonAtomic(path, value)
  }

  hasInbound(key) {
    return Object.hasOwn(this.ledger, key)
  }

  markInbound(key) {
    this.ledger[key] = Date.now()
    const keys = Object.keys(this.ledger)
    if (keys.length > LEDGER_MAX) {
      keys.sort((a, b) => this.ledger[a] - this.ledger[b])
      for (const k of keys.slice(0, keys.length - LEDGER_MAX)) delete this.ledger[k]
    }
    writeJsonAtomic(this.ledgerPath, this.ledger)
  }

  /** Write one inbound message into the agent's inbox. Returns the record. */
  deliverInbound({ agent, msg }) {
    const rec = buildInboundMail({ mailbox: this.mailbox, agent, msg })
    this.conversations[rec.conversation_id] = {
      agent,
      channel: msg.channel,
      account: msg.accountId,
      chat_id: msg.space.id,
      chat_type: msg.space.kind,
      ...(msg.thread && msg.space.kind !== 'direct' ? { thread_id: msg.thread } : {}),
      ...(msg.replyToId ? { reply_to_id: msg.replyToId } : {}),
      last_message_id: msg.messageId,
      updated: rec.ts,
    }
    writeJsonAtomic(this.conversationsPath, this.conversations)
    const inbox = join(this.mailDir, agent, 'inbox')
    mkdirSync(inbox, { recursive: true })
    const fname = `${Date.now()}-${rec.id}.json`
    const tmp = join(inbox, `.${fname}.tmp`)
    writeFileSync(tmp, JSON.stringify(rec))
    renameSync(tmp, join(inbox, fname))
    this.log(`mail ${rec.id} -> ${agent} (conversation ${rec.conversation_id})`)
    return rec
  }

  /** Replies waiting to go out, oldest first: [{ file, rec | null, error? }]. */
  pendingReplies() {
    let files
    try {
      files = readdirSync(this.outbox).filter(f => f.endsWith('.json') && !f.startsWith('.'))
    } catch {
      return []
    }
    const uid = process.getuid?.()
    return files.sort().map(file => {
      try {
        const st = lstatSync(join(this.outbox, file))
        if (!st.isFile()) return { file, rec: null, error: 'not a regular file (links are refused)' }
        if (uid !== undefined && st.uid !== uid) return { file, rec: null, error: `owned by uid ${st.uid}, not this user` }
        if (st.mode & 0o022) return { file, rec: null, error: 'writable by group or others' }
        return { file, rec: JSON.parse(readFileSync(join(this.outbox, file), 'utf8')) }
      } catch (e) {
        return { file, rec: null, error: `unreadable: ${e.message}` }
      }
    })
  }

  /** Where a reply should go, or { error } saying why it may not be sent. Pure apart from reads. */
  routeReply(rec, allowedAgents) {
    if (!rec || typeof rec !== 'object') return { error: 'not a mail record' }
    const from = String(rec.from ?? '')
    if (!from || from.includes('@')) return { error: `sender "${from}" is not a local agent` }
    if (!allowedAgents.has(from)) return { error: `agent "${from}" has no rule in this connector's config` }
    const id = String(rec.id ?? '')
    if (!isMailboxName(id)) return { error: 'record has no usable id' }
    if (existsSync(join(this.sentDir, `${id}.json`))) return { error: 'duplicate: already sent' }
    const conv = this.conversations[String(rec.conversation_id ?? '')]
    if (!conv) return { error: `unknown conversation "${rec.conversation_id}" (reply in a conversation that came from this connector)` }
    if (conv.agent !== from) return { error: `conversation belongs to ${conv.agent}, not ${from}` }
    const text = String(rec.body ?? rec.text ?? '').trim()
    if (!text) return { error: 'empty body' }
    return { conv, text, id }
  }

  markSent(file, rec, receipt) {
    writeJsonAtomic(join(this.sentDir, `${rec.id}.json`), { ...rec, delivered: { ...receipt, at: isoSeconds() } })
    try {
      unlinkSync(join(this.outbox, file))
    } catch {}
    this.attempts.delete(file)
  }

  /** Move a reply to failed/ and tell the agent, unless the record cannot name one. */
  markFailed(file, rec, reason, allowedAgents) {
    try {
      renameSync(join(this.outbox, file), join(this.failedDir, file))
    } catch {}
    this.attempts.delete(file)
    this.log(`reply ${file} not sent: ${reason}`)
    const agent = String(rec?.from ?? '')
    if (!rec || rec.ndr || !allowedAgents.has(agent)) return
    const ts = isoSeconds()
    const subject = `undelivered: ${String(rec.subject ?? '') || '(no subject)'}`
    const body = `⚠️ NON-DELIVERY: your reply was NOT sent to chat.\n\nReason: ${reason}.\n\nThis is an automated notice from the ${this.mailbox} connector. Do not reply to it.`
    const ndr = { from: this.mailbox, to: agent, subject, body, text: body, id: randomBytes(4).toString('hex'), ts, hops: 1, conversation_id: randomBytes(4).toString('hex'), received: [{ by: this.mailbox, at: ts }], ndr: true }
    const inbox = join(this.mailDir, agent, 'inbox')
    mkdirSync(inbox, { recursive: true })
    const fname = `${Date.now()}-${ndr.id}.json`
    writeFileSync(join(inbox, `.${fname}.tmp`), JSON.stringify(ndr))
    renameSync(join(inbox, `.${fname}.tmp`), join(inbox, fname))
  }

  /** Count a failed send attempt; true when it should give up. */
  noteAttempt(file, max = 5) {
    const n = (this.attempts.get(file) ?? 0) + 1
    this.attempts.set(file, n)
    return n >= max
  }
}
