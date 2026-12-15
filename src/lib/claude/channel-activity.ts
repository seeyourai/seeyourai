// What a bot is doing on its other channels: Telegram, Buzz, mail and schedules, read back from its
// Claude Code transcripts for the Chat timeline (read-only).
//
// In: a prompt that is one `<channel source="…" …>body</channel>` envelope — Telegram (the
// plugin names itself `plugin:telegram:telegram`), Buzz, mail, or the scheduler — or a typed schedule
// run (`[scheduled-tick …]`, commands/run-schedule.ts). Claude Code records the same message as a
// queue-operation, a queued_command attachment (mid-turn) and/or a user record (idle): it
// counts once, by its opening tag.
// Out: the assistant's call of the Telegram or Buzz reply tool, or mail's send_mail.
//
// Telegram items are named by person, never by chat number, and the operator's own direct chat is
// marked (resolveTelegramPeople), so the page can tell "us" from everyone else. A Buzz message from
// the owner (owner="true") is "us" the same way, and so is the bot's reply in that channel (resolveBuzzPeople).
//
// Web messages are left out: the thread already shows them. Attachments are named here; telegram-media.ts copies the viewable ones into the bot's chat store.
// Text is as the channel delivered it, and untrusted: the page shows it as plain text. A text
// longer than MAX_TEXT is cut with a note saying how much was left out.
//
// Bounded: only the tails of the newest transcripts are read, ACTIVITY_TAIL_BYTES in all, and
// as bytes: only a line that can be one of ours is decoded and parsed. A transcript reaches
// hundreds of MB and the daemon has 0.5 GB. (An incremental per-file reader could later replace
// the tail read; the parser takes any run of lines.)

import { readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { withoutContext } from '../../../channels/buzz/buzz.ts'
import { projectsRoot, readTailBytes, transcriptDir } from './transcript.ts'

export type ChannelSource = 'telegram' | 'buzz' | 'mail' | 'schedule'

export interface ChannelItem {
  /** Unique among the items: for list keys. */
  key: string
  /** ISO. When the channel says it was sent, else when the transcript recorded it. */
  ts: string
  source: ChannelSource
  direction: 'in' | 'out'
  /** in: who sent it (a Telegram user, a mail sender, a schedule's name). */
  from?: string
  /** out: who it went to (a Telegram chat, by its user's name when an inbound message gave one). */
  to?: string
  /** Mail only. */
  subject?: string
  text: string
  /** Names of attached files; their contents are never read. */
  files?: string[]
  /**
   * Telegram: the absolute paths of the attached files, as the transcript names them. Server-only:
   * readChannelActivity drops it unless `keepPaths`, and telegram-media.ts turns it into `media`.
   */
  paths?: string[]
  /** Telegram: the attached files that were copied into the bot's chat store (telegram-media.ts), or why they were not. */
  media?: ChannelMedia[]
  /** Telegram chat or Buzz channel, while parsing: where it was. Never in what a reader gets (see resolveTelegramPeople, resolveBuzzPeople). */
  chat?: string
  /**
   * Telegram: this was the operator's own direct chat with the bot (their chat id, from the
   * harness's config). Buzz: a message from the owner, or the bot's reply in a channel the owner
   * wrote in. The page shows these as messages; everything else is background.
   */
  operator?: true
}

/** One file of a Telegram message, as the page draws it. */
export interface ChannelMedia {
  /** The copy's name in the bot's attachments store (served at /api/chat/<bot>/attachments/<id>); absent when there is no copy. */
  id?: string
  /** What the file was called. */
  name: string
  size?: number
  kind?: 'image' | 'video' | 'file'
  /** No copy: the file was gone from the computer, or not one we show. */
  note?: 'missing' | 'skipped'
}

export interface ChannelActivity {
  /** Oldest first, at most `limit`. */
  items: ChannelItem[]
  /** Bytes read, over `files` transcripts. */
  scannedBytes: number
  files: number
}

/** All the transcript bytes one call reads. */
export const ACTIVITY_TAIL_BYTES = 4 * 1024 * 1024
/** Newest transcripts looked at: a /clear starts a new one, so the last few hold the activity. */
export const ACTIVITY_MAX_FILES = 8
export const ACTIVITY_LIMIT = 100
/** Longest text kept per item. */
export const MAX_TEXT = 10_000

type Rec = Record<string, any>

const ENVELOPE = /^<channel source="([^"<>]*)"((?:\s+[A-Za-z_][\w.:-]*="[^"]*")*)\s*>\n?([^]*?)\n?<\/channel>$/
const PASTED = /^<pasted_content id="([^"<>]*)">([^]*)<\/pasted_content id="([^"<>]*)">$/
const TICK = /^\[scheduled-tick [^\]\n]*\][^\n]*?the "([^"\n]+)" schedule/
const TELEGRAM_REPLY = /^mcp__.*telegram.*__reply$/
const BUZZ_REPLY = /^mcp__.*buzz.*__reply$/
const SEND_MAIL = /^mcp__.+__send_mail$/

/** Attribute values as Claude Code escapes them. */
const unescape = (v: string) =>
  v.replace(/&(quot|apos|lt|gt|amp|#\d+|#x[0-9a-f]+);/gi, (m, e: string) => {
    const k = e.toLowerCase()
    if (k === 'quot') return '"'
    if (k === 'apos') return "'"
    if (k === 'lt') return '<'
    if (k === 'gt') return '>'
    if (k === 'amp') return '&'
    const n = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
  })

function sourceOf(s: string): ChannelSource | null {
  if (s === 'mail' || s === 'bot-mesh') return 'mail'
  if (s === 'scheduler') return 'schedule'
  if (/(^|:)telegram$/.test(s)) return 'telegram'
  if (/(^|:)buzz$/.test(s)) return 'buzz'
  return null // web (the thread shows it), or one we do not know
}

/** A time to show: the channel's own (ISO, or ms since the epoch), else the record's. */
function isoOf(...cands: unknown[]): string | null {
  for (const c of cands) {
    if (typeof c !== 'string' || !c) continue
    const ms = /^\d{10,}$/.test(c) ? Number(c) : Date.parse(c)
    if (Number.isFinite(ms)) return new Date(ms).toISOString()
  }
  return null
}

function capped(text: string): string {
  if (text.length <= MAX_TEXT) return text
  return `${text.slice(0, MAX_TEXT)}\n[… ${text.length - MAX_TEXT} more characters not shown]`
}

/** The text of a prompt: a string, or its text blocks (a tool's result is no prompt). */
function promptOf(c: unknown): string {
  if (typeof c === 'string') return c
  if (!Array.isArray(c) || c.some(b => b?.type === 'tool_result')) return ''
  return c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text as string).join('\n')
}

const unwrap = (s: string): string => {
  const t = s.trim()
  const w = PASTED.exec(t)
  return w && w[1] === w[3] ? w[2]!.trim() : t
}

interface Inbound {
  key: string
  item: Omit<ChannelItem, 'key' | 'ts'>
  ts: string | null
  /** Telegram: the chat and who wrote in it. */
  chat?: { id: string; name: string }
}

/** One prompt as an inbound item, or null when it is none of ours. */
function inbound(prompt: string): Inbound | null {
  const s = unwrap(prompt)
  const env = ENVELOPE.exec(s)
  if (env) {
    const source = sourceOf(env[1]!)
    if (!source) return null
    const a: Record<string, string> = {}
    for (const [, k, v] of env[2]!.matchAll(/([A-Za-z_][\w.:-]*)="([^"]*)"/g)) a[k!] = unescape(v!)
    let body = env[3]!
    const key = s.slice(0, s.indexOf('>') + 1)
    const ts = isoOf(a.ts)
    if (source === 'telegram') {
      const files = [a.image_path ? basename(a.image_path) : '', a.attachment_name || a.attachment_kind || ''].filter(Boolean)
      const paths = a.image_path && a.image_path.startsWith('/') ? [a.image_path] : []
      const name = a.user || a.user_id || a.chat_id || ''
      return {
        key, ts,
        item: { source, direction: 'in', ...(name ? { from: name } : {}), ...(a.chat_id ? { chat: a.chat_id } : {}), text: capped(body), ...(files.length ? { files } : {}), ...(paths.length ? { paths } : {}) },
        ...(a.chat_id && name ? { chat: { id: a.chat_id, name } } : {}),
      }
    }
    if (source === 'buzz') {
      // channels/buzz: name is the sender's own name (from is a label without it), channel is the Buzz channel it was in, owner="true" is the owner.
      return {
        key, ts,
        item: { source, direction: 'in', ...(a.name || a.from ? { from: a.name || a.from } : {}), ...(a.channel ? { chat: a.channel } : {}), ...(a.owner === 'true' ? { operator: true as const } : {}), text: capped(a.place ? withoutContext(body) : body) },
      }
    }
    if (source === 'mail') {
      // The channel puts the subject on top of the body (channels/mail/mail.ts); it is shown apart.
      const head = a.subject ? `✉️  ${a.subject}\n\n` : ''
      if (head && body.startsWith(head)) body = body.slice(head.length)
      return { key, ts, item: { source, direction: 'in', ...(a.from ? { from: a.from } : {}), ...(a.subject ? { subject: a.subject } : {}), text: capped(body) } }
    }
    return { key, ts, item: { source, direction: 'in', ...(a.schedule ? { from: a.schedule } : {}), text: capped(body) } }
  }
  const tick = TICK.exec(s)
  if (tick) {
    // A typed run carries no run id, so its stamp is only the minute: the whole first line, which
    // names the schedule, keeps two schedules due in the same minute apart.
    const nl = s.indexOf('\n')
    return { key: nl < 0 ? s : s.slice(0, nl), ts: null, item: { source: 'schedule', direction: 'in', from: tick[1]!, text: capped(s) } }
  }
  return null
}

/** The prompt a record carries, if it is one that can begin a turn. */
function promptIn(r: Rec): string {
  if (r.isSidechain) return ''
  if (r.type === 'user') return promptOf(r.message?.content)
  if (r.type === 'attachment' && r.attachment?.type === 'queued_command') return promptOf(r.attachment.prompt)
  if (r.type === 'queue-operation' && r.operation === 'enqueue') return promptOf(r.content)
  return ''
}

const fileNames = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const names = v.filter((f): f is string => typeof f === 'string' && !!f).map(f => basename(f))
  return names.length ? names : undefined
}

const absPaths = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const ps = v.filter((f): f is string => typeof f === 'string' && f.startsWith('/') && f.length < 4096)
  return ps.length ? ps : undefined
}

const byTime = (a: ChannelItem, b: ChannelItem) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0)

/** Is this line worth decoding and a JSON.parse? Most of a transcript is tool results and thinking. */
const candidate = (line: Buffer) =>
  line.includes('<channel source=') || line.includes('[scheduled-tick ') ||
  (line.includes('"tool_use"') && (line.includes('__reply"') || line.includes('__send_mail"')))

/** The candidate lines of a chunk, decoded one by one: the chunk itself never becomes a string. */
function* candidateLines(chunk: Buffer, cut: boolean): Generator<string> {
  let start = 0
  if (cut) {
    const nl = chunk.indexOf(0x0a)
    if (nl < 0) return
    start = nl + 1
  }
  while (start < chunk.length) {
    let end = chunk.indexOf(0x0a, start)
    if (end < 0) end = chunk.length
    const line = chunk.subarray(start, end)
    if (candidate(line)) yield line.toString('utf8')
    start = end + 1
  }
}

/**
 * Items in a run of transcript lines, oldest first. `cut`: it starts mid-file, so its first
 * line is a fragment and is dropped. Malformed lines are skipped.
 */
export function parseChannelActivity(chunk: Buffer | string, cut = false): ChannelItem[] {
  const out: ChannelItem[] = []
  const seen = new Set<string>()
  const chats = new Map<string, string>()
  const replies: { item: ChannelItem; chat: string }[] = []
  for (const line of candidateLines(typeof chunk === 'string' ? Buffer.from(chunk) : chunk, cut)) {
    let r: Rec
    try {
      r = JSON.parse(line)
    } catch {
      continue // a fragment, or the line still being written
    }
    if (!r || typeof r !== 'object') continue
    const prompt = promptIn(r)
    if (prompt) {
      const got = inbound(prompt)
      if (!got) continue
      if (got.chat) chats.set(got.chat.id, got.chat.name)
      const key = `in ${got.key}`
      if (seen.has(key)) continue
      const ts = got.ts ?? isoOf(r.timestamp)
      if (!ts) continue
      seen.add(key)
      out.push({ key, ts, ...got.item })
      continue
    }
    if (r.type !== 'assistant' || r.isSidechain || !Array.isArray(r.message?.content)) continue
    const ts = isoOf(r.timestamp)
    if (!ts) continue
    for (const b of r.message.content as Rec[]) {
      if (b?.type !== 'tool_use' || typeof b.name !== 'string') continue
      const input: Rec = b.input && typeof b.input === 'object' ? b.input : {}
      const key = `out ${String(b.id ?? `${ts} ${out.length}`)}`
      if (seen.has(key)) continue
      if (TELEGRAM_REPLY.test(b.name)) {
        seen.add(key)
        const chat = input.chat_id === undefined ? '' : String(input.chat_id)
        const files = fileNames(input.files)
        const paths = absPaths(input.files)
        const item: ChannelItem = { key, ts, source: 'telegram', direction: 'out', ...(chat ? { chat } : {}), text: capped(String(input.text ?? '')), ...(files ? { files } : {}), ...(paths ? { paths } : {}) }
        out.push(item)
        replies.push({ item, chat })
      } else if (BUZZ_REPLY.test(b.name)) {
        seen.add(key)
        const chat = input.channel === undefined ? '' : String(input.channel)
        out.push({ key, ts, source: 'buzz', direction: 'out', ...(chat ? { chat } : {}), text: capped(String(input.text ?? '')) })
      } else if (SEND_MAIL.test(b.name)) {
        seen.add(key)
        out.push({
          key, ts, source: 'mail', direction: 'out',
          ...(input.to ? { to: String(input.to) } : {}),
          ...(input.subject ? { subject: String(input.subject) } : {}),
          text: capped(String(input.body ?? '')),
        })
      }
    }
  }
  // A reply names its chat by the person who wrote in it, when the tail shows one.
  for (const { item, chat } of replies) if (chat) item.to = chats.get(chat) ?? chat
  return out.sort(byTime)
}

const ONLY_DIGITS = /^-?\d+$/

/**
 * The Telegram items as a reader should see them: who each is between named by the person's name
 * where any message in `items` gave one for that chat, never by the chat's number, and the
 * operator's own direct chat marked. The chat id is dropped: it served only to join a reply to
 * the message that named its person, and to match `operatorChatId`.
 */
export function resolveTelegramPeople(items: readonly ChannelItem[], operatorChatId?: string): ChannelItem[] {
  const names = new Map<string, string>()
  for (const i of items) {
    if (i.source === 'telegram' && i.direction === 'in' && i.chat && i.from && !ONLY_DIGITS.test(i.from)) names.set(i.chat, i.from)
  }
  return items.map(i => {
    if (i.source !== 'telegram') return i
    const { chat, ...rest } = i
    const name = chat ? names.get(chat) : undefined
    const side = i.direction === 'in' ? 'from' : 'to'
    const said = rest[side]
    if (name) rest[side] = name
    else if (said && ONLY_DIGITS.test(said)) delete rest[side]
    if (operatorChatId && chat === operatorChatId) rest.operator = true
    return rest
  })
}

/**
 * The Buzz items as a reader should see them: a reply in a channel the owner wrote in is the
 * owner's own chat (`operator`) and goes to them by name; one in any other channel is background.
 * The channel id is dropped, as Telegram's chat id is.
 */
export function resolveBuzzPeople(items: readonly ChannelItem[]): ChannelItem[] {
  const owners = new Map<string, string>() // channel -> the owner's name there
  for (const i of items) if (i.source === 'buzz' && i.direction === 'in' && i.operator && i.chat) owners.set(i.chat, i.from ?? '')
  return items.map(i => {
    if (i.source !== 'buzz') return i
    const { chat, ...rest } = i
    if (i.direction === 'out' && chat && owners.has(chat)) {
      rest.operator = true
      const name = owners.get(chat)
      if (name) rest.to = name
    }
    return rest
  })
}

export interface ReadActivityOpts {
  /** The operator's Telegram chat id (lib/channels/operator.ts): their direct chat is marked `operator`. */
  operatorChatId?: string
  /** Claude Code's projects folder (a provider bot has its own). */
  root?: string
  limit?: number
  /** Bytes read in all. */
  budget?: number
  maxFiles?: number
  /** Keep each item's `paths` (for telegram-media.ts, which copies the files and drops them). Default: dropped. */
  keepPaths?: boolean
}

/** The newest `limit` items of the bot in `botDir`. Never reads more than `budget` bytes. Never throws. */
export function readChannelActivity(botDir: string, o: ReadActivityOpts = {}): ChannelActivity {
  const limit = Math.max(1, o.limit ?? ACTIVITY_LIMIT)
  let left = Math.max(0, o.budget ?? ACTIVITY_TAIL_BYTES)
  const res: ChannelActivity = { items: [], scannedBytes: 0, files: 0 }
  const dir = transcriptDir(botDir, o.root ?? projectsRoot())
  if (!dir) return res
  let files: { path: string; mtime: number; size: number }[] = []
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue
      try {
        const st = statSync(join(dir, f))
        if (st.isFile() && st.size > 0) files.push({ path: join(dir, f), mtime: st.mtimeMs, size: st.size })
      } catch { /* gone meanwhile */ }
    }
  } catch {
    return res
  }
  files = files.sort((a, b) => b.mtime - a.mtime).slice(0, o.maxFiles ?? ACTIVITY_MAX_FILES)
  // The chat polls this every few seconds while it is open: while no transcript it would read has
  // changed (same files, sizes and mtimes), the answer is the same, and nothing is read again.
  const sig = JSON.stringify([limit, left, o.operatorChatId ?? null, files.map(f => [f.path, f.size, f.mtime])])
  const hit = activityMemo.get(dir)
  if (hit?.sig === sig) return { scannedBytes: 0, files: 0, items: o.keepPaths ? hit.res.items : hit.res.items.map(({ paths: _p, ...rest }) => rest) }
  // Newest first: once these hold `limit` items, older files can only add older ones. A message
  // is known by its envelope's opening tag, a typed run's first line or its tool call's id, so a
  // session resumed into a new file (which repeats its history) shows it once.
  const found = new Map<string, ChannelItem>()
  for (const f of files) {
    if (left <= 0 || found.size >= limit) break
    const take = Math.min(left, f.size)
    const tail = readTailBytes(f.path, take)
    if (!tail) continue
    left -= take
    res.scannedBytes += take
    res.files++
    for (const it of parseChannelActivity(tail.bytes, tail.truncated)) if (!found.has(it.key)) found.set(it.key, it)
  }
  res.items = resolveBuzzPeople(resolveTelegramPeople([...found.values()].sort(byTime), o.operatorChatId)).slice(-limit)
  activityMemo.delete(dir)
  activityMemo.set(dir, { sig, res: { ...res, items: res.items } })
  if (activityMemo.size > ACTIVITY_MEMO_MAX) activityMemo.delete(activityMemo.keys().next().value!)
  if (!o.keepPaths) res.items = res.items.map(({ paths: _p, ...rest }) => rest)
  return res
}

/** The last answer per transcript folder, with what it was read from (readChannelActivity). */
const activityMemo = new Map<string, { sig: string; res: ChannelActivity }>()
const ACTIVITY_MEMO_MAX = 64
