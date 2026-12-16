// Reading the day, counting only (docs/design/dreaming-reads-the-day.md section 2, slice 2): one reader per
// source, each going FORWARDS from a cursor (time + id, or a mail file name), and a plan that says what a
// night's dream would read: counts per source, gaps, and the would-be chunks. No model call.
//
// Sources: web chat threads (with their rolled archives), the Telegram log, mail (inbox, seen/, seen/YYYY-MM/),
// finished job reports and the board feed, and the agent's Claude Code session transcripts (dream-session.ts: its
// inbound Telegram turns when no history is kept, and a record of the tools it ran). Never tool output or file contents.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { listSegmentsSync, readSegmentMeta } from '../core/segments.ts'
import { seenFiles } from '../channels/mail-seen.ts'
import { telegramLogPath, type TelegramLogLine } from '../channels/telegram-log.ts'
import { webLineItem } from './full-history.ts'
import { readFeed } from './board-feed.ts'
import type { DreamCursor, DreamState } from './dream-log.ts'
import { RELAYED_UNLISTED, THIS_COMPUTER } from '../channels/sender.ts'

/** The owner's own sign-in methods. An approved device, the trusted network and this computer are not: anyone may hold them. */
const OWNER_AUTH = new Set(['passkey', 'password', 'PIN', 'recovery code'])

/** See DreamItem.ownerSignIn. */
function ownerSignIn(r: Record<string, unknown>): boolean {
  if (r.person_id || r.device_id || r.from_host || r.device === RELAYED_UNLISTED) return false
  if (r.via !== undefined && r.via !== THIS_COMPUTER) return false
  // Sender fields came in with a device: a line with neither is from before them (only this computer's browser wrote then).
  if (r.auth === undefined) return r.device === undefined && r.via === undefined
  return typeof r.auth === 'string' && OWNER_AUTH.has(r.auth)
}

export const DREAM_SOURCES = ['web', 'telegram', 'mail', 'jobs', 'board', 'session'] as const
export type DreamSource = (typeof DREAM_SOURCES)[number]

/** About one chunk's size, the talk journal's size. */
export const DREAM_CHUNK_CHARS = 20_000
/** Chunks one night reads at most (about 400,000 characters); the owner can change it with BOT_DREAM_MAX_CHUNKS. */
export const DREAM_READ_MAX_CHUNKS = 20
/** How far back a nightly dream with no record starts; the owner can change it with BOT_DREAM_MAX_DAYS. The backfill has no limit. */
export const DREAM_READ_MAX_DAYS = 2

/** A whole number setting from the agent's config, or the default when it is unset or not a positive whole number. */
function settingOf(raw: Readonly<Record<string, string | undefined>>, key: string, fallback: number): number {
  const v = raw[key]?.trim()
  if (!v || !/^\d+$/.test(v)) return fallback
  const n = Number(v)
  return n > 0 ? n : fallback
}

/** The nightly caps, read from the agent's config (BOT_DREAM_MAX_CHUNKS, BOT_DREAM_MAX_DAYS). */
export function dreamCaps(raw: Readonly<Record<string, string | undefined>>): { maxChunks: number; maxDays: number } {
  return { maxChunks: settingOf(raw, 'BOT_DREAM_MAX_CHUNKS', DREAM_READ_MAX_CHUNKS), maxDays: settingOf(raw, 'BOT_DREAM_MAX_DAYS', DREAM_READ_MAX_DAYS) }
}
/** One item's text, kept to its start and end. */
export const DREAM_ITEM_MAX = 2000

/** One thing that happened, in the shape every reader gives. */
export interface DreamItem {
  source: DreamSource
  /** The cursor this item moves: `web:<thread>`, `telegram`, `mail`, `jobs`, `board`. */
  cursor: string
  /** ISO time. */
  ts: string
  /** The tie-break within one millisecond (a message id, a job id, a mail file name). Empty when the source has none. */
  id: string
  who?: string
  /** Web only, set by the server and never by the message: the sender's role ('owner' | 'member'); absent = no person known. */
  role?: string
  /** Web only: an outside app posted it (the line has a `source`). Not the owner, whatever the role says. */
  fromSource?: boolean
  /** Web only: a side message of a clone's thread. Not the owner. */
  side?: boolean
  /**
   * Web only, from the server-set sender fields: the line was written in a session signed in on this computer with an
   * owner's own secret (passkey, password, PIN, recovery code) or predates sender fields altogether, and names no person,
   * no approved device, no other computer. Approved devices (any level), the trusted network, this computer's own
   * processes and relayed calls never are.
   */
  ownerSignIn?: boolean
  /** Telegram only: the sender's user id, when the log records it (the history files do; chat-log.jsonl does not). */
  senderId?: string
  text: string
}

export function capItem(text: string, max = DREAM_ITEM_MAX): string {
  if (text.length <= max) return text
  const head = Math.ceil(max * 0.6)
  const tail = max - head
  return `${text.slice(0, head)}\n[… ${text.length - max} characters left out …]\n${text.slice(text.length - tail)}`
}

const isoOf = (v: unknown): string | null => {
  const ms = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/** After the cursor? Time first, then the id (a plain string compare), so two items in the same millisecond keep their order and none is read twice. */
export function isAfter(item: { ts: string; id: string }, c: DreamCursor | undefined): boolean {
  if (!c || c.ts === undefined) return true
  if (item.ts !== c.ts) return item.ts > c.ts
  return c.id !== undefined && item.id > c.id
}

/** Oldest first, ties by id. */
export const byTime = (a: DreamItem, b: DreamItem): number => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export interface ReaderOut {
  items: DreamItem[]
  /** What the source holds that is as old as the cursor, to tell a trim from a quiet day: the oldest time held, or null for none. */
  oldest: string | null
  /** Whether the item the cursor stands on is still held. */
  holdsCursor: boolean
  /** A plain-words gap the source itself reports (for example, no history is kept at all). */
  gap?: string
}

/**
 * A gap: the cursor stands on something this source no longer holds, and everything it does hold is newer. Pure.
 * (A quiet source holds the cursor's item still; an empty source is no evidence of a trim.)
 */
export function gapOf(source: string, c: DreamCursor | undefined, r: Pick<ReaderOut, 'oldest' | 'holdsCursor'>): string | null {
  if (!c || c.ts === undefined || r.oldest === null || r.holdsCursor) return null
  if (r.oldest <= c.ts) return null
  return `${source} ${c.ts.slice(0, 10)}..${r.oldest.slice(0, 10)}`
}

// ------------------------------------------------------------------ readers

const cursorHeld = (held: readonly { ts: string; id: string }[], c: DreamCursor | undefined): boolean =>
  !!c && c.ts !== undefined && held.some(h => h.ts === c.ts && (c.id === undefined || h.id === c.id))

const readLines = (path: string): string[] => { try { return readFileSync(path, 'utf8').split('\n') } catch { return [] } }

/** Web chat threads: each thread's live file and its monthly archives, one cursor per thread (`web:<thread>`). Archives that end before the cursor are not opened. */
export function readWebThreads(threadsDir: string, cursors: Record<string, DreamCursor>, hidden: ReadonlySet<string> = new Set()): { out: Map<string, ReaderOut> } {
  const out = new Map<string, ReaderOut>()
  let names: string[] = []
  try { names = readdirSync(threadsDir) } catch { return { out } }
  const threads = [...new Set(names.filter(f => f.endsWith('.jsonl') || f.endsWith('.archive')).map(f => f.replace(/\.(jsonl|archive)$/, '')))].sort()
  for (const thread of threads) {
    if (hidden.has(thread)) continue
    const key = `web:${thread}`
    const c = cursors[key]
    const held: { ts: string; id: string }[] = []
    const items: DreamItem[] = []
    for (const path of listSegmentsSync(join(threadsDir, `${thread}.jsonl`))) {
      const meta = path.endsWith('.jsonl') && path.includes('.archive') ? readSegmentMeta(path) : null
      const skipOpen = !!(meta?.lastTs && c?.ts && isoOf(meta.lastTs)! < c.ts)
      if (skipOpen) { if (meta?.firstTs) held.push({ ts: isoOf(meta.firstTs) ?? '', id: '' }); continue }
      for (const line of readLines(path)) {
        if (!line) continue
        let rec: unknown
        try { rec = JSON.parse(line) } catch { continue }
        const it = webLineItem(rec, thread)
        if (!it) continue
        const id = (rec as { id: string }).id
        held.push({ ts: it.ts, id })
        if (isAfter({ ts: it.ts, id }, c)) {
          const r = rec as Record<string, unknown>
          items.push({
            source: 'web', cursor: key, ts: it.ts, id, who: it.direction === 'in' ? 'person' : 'agent', text: capItem(it.text),
            ...(typeof r.role === 'string' ? { role: r.role } : {}), ...(r.source ? { fromSource: true } : {}), ...(r.side ? { side: true } : {}), ...(ownerSignIn(r) ? { ownerSignIn: true } : {}),
          })
        }
      }
    }
    held.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
    out.set(key, { items: items.sort(byTime), oldest: held[0]?.ts ?? null, holdsCursor: cursorHeld(held, c) })
  }
  return { out }
}

/** A Telegram line's time: Bot API `date` is epoch SECONDS, our own log's `ts` is ISO. */
const secondsIso = (v: unknown): string | null => (typeof v === 'number' && Number.isFinite(v) ? isoOf(v * 1000) : null)

/**
 * Telegram, from the two places a history is really written (docs/design/dreaming-reads-the-day.md section 1):
 *  - `<state dir>/chat-log.jsonl`, written only for an agent that is not on Claude Code (hook mode);
 *  - `<botDir>/history/telegram/<chat_id>.jsonl`, written only when the agent has HISTORY_TO_REPO=on (Bot API message shape, `date` in seconds).
 * An agent with neither (a Claude Code agent with history off) has no Telegram history to read; that is reported as a gap, not as a quiet day.
 */
export function readTelegramSince(stateDir: string, c: DreamCursor | undefined, botDir?: string): ReaderOut {
  const held: { ts: string; id: string }[] = []
  const items: DreamItem[] = []
  let sawFile = false
  const logged = new Set<string>()
  const add = (ts: string, id: string, who: string, text: string, senderId?: string) => {
    held.push({ ts, id })
    if (isAfter({ ts, id }, c)) items.push({ source: 'telegram', cursor: 'telegram', ts, id, who, text: capItem(text), ...(senderId ? { senderId } : {}) })
  }
  const logPath = telegramLogPath(stateDir)
  if (existsSync(logPath)) sawFile = true
  for (const raw of readLines(logPath)) {
    if (!raw) continue
    let l: Partial<TelegramLogLine>
    try { l = JSON.parse(raw) } catch { continue }
    if (!l || (l.dir !== 'in' && l.dir !== 'out') || typeof l.chat !== 'string') continue
    const ts = isoOf(l.ts)
    if (!ts) continue
    if (l.kind === 'react') continue
    if (l.id !== undefined) logged.add(`${l.chat}:${l.id}`)
    add(ts, `${l.chat}:${l.id ?? ''}:${l.dir}:${l.kind ?? ''}`, l.dir === 'in' ? l.name ?? 'person' : 'agent', typeof l.text === 'string' ? l.text : '')
  }
  const histDir = botDir ? join(botDir, 'history', 'telegram') : null
  let files: string[] = []
  if (histDir) { try { files = readdirSync(histDir).filter(f => f.endsWith('.jsonl')).sort() } catch { /* none */ } }
  if (files.length) sawFile = true
  for (const f of files) {
    for (const raw of readLines(join(histDir!, f))) {
      if (!raw) continue
      let m: Record<string, any>
      try { m = JSON.parse(raw) } catch { continue }
      if (!m || typeof m !== 'object' || m.edit_date != null || m.message_id == null) continue
      const ts = secondsIso(m.date)
      if (!ts) continue
      const chat = String(m.chat?.id ?? f.replace(/\.jsonl$/, ''))
      if (logged.has(`${chat}:${m.message_id}`)) continue // the same message is in the channel's own log already
      const text = typeof m.text === 'string' ? m.text : typeof m.caption === 'string' ? m.caption : ''
      const bot = m.from?.is_bot === true
      add(ts, `${chat}:${m.message_id}:${bot ? 'out' : 'in'}:`, bot ? 'agent' : m.from?.username ?? m.from?.first_name ?? 'person', text, m.from?.id != null ? String(m.from.id) : undefined)
    }
  }
  held.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
  const gap = sawFile ? undefined : 'telegram: no history is kept for this agent (no chat-log.jsonl, and HISTORY_TO_REPO is off) and no session transcript was found; Telegram messages are not read'
  return { items: items.sort(byTime), oldest: held[0]?.ts ?? null, holdsCursor: cursorHeld(held, c), ...(gap ? { gap } : {}) }
}

/** The epoch a mail file's name starts with (the older `<epoch ms>-<id>.json` style), or null. */
const mailEpoch = (name: string): number | null => { const m = /^(\d{10,})-/.exec(name); return m ? Number(m[1]) : null }

/** A mail's time as an ISO string: `ts` (ISO or epoch ms), else `received`, else the epoch in the file name, else the file's mtime. */
function mailTime(rec: Record<string, unknown>, name: string, path: string): string {
  const asIso = (v: unknown): string | null => (typeof v === 'string' && /^\d{10,}$/.test(v.trim()) ? isoOf(Number(v)) : isoOf(v))
  const e = mailEpoch(name)
  let mtime = 0
  if (asIso(rec.ts) === null && asIso(rec.received) === null && e === null) { try { mtime = statSync(path).mtimeMs } catch { /* none */ } }
  return asIso(rec.ts) ?? asIso(rec.received) ?? (e !== null ? isoOf(e) : null) ?? new Date(mtime).toISOString()
}

/** Mail in time order: the mail's time, then its file name. */
const mailBefore = (a: { ts: string; name: string }, b: { ts: string; name: string }): number =>
  a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0

/**
 * Mail: inbox/, seen/ and seen/YYYY-MM/ of one mailbox. A mail's time is inside it (`ts`); real files are named by id alone
 * (`7c3e91ab.json`) or `<epoch ms>-<id>.json`. The cursor is the last file NAME read: it compares by that mail's time, then name.
 */
export function readMailSince(mailbox: string, c: DreamCursor | undefined): ReaderOut {
  const files: { dir: string; name: string }[] = []
  const inbox = join(mailbox, 'inbox')
  if (existsSync(inbox)) { try { for (const name of readdirSync(inbox)) files.push({ dir: inbox, name }) } catch { /* none */ } }
  const seen = join(mailbox, 'seen')
  if (existsSync(seen)) files.push(...seenFiles(seen))
  const mails: { ts: string; name: string; rec: Record<string, unknown> }[] = []
  for (const f of files) {
    if (!f.name.endsWith('.json') || f.name.startsWith('.')) continue
    const path = join(f.dir, f.name)
    let rec: Record<string, unknown> = {}
    try { const v = JSON.parse(readFileSync(path, 'utf8')); if (v && typeof v === 'object') rec = v as Record<string, unknown> } catch { /* an unreadable mail still counts */ }
    mails.push({ ts: mailTime(rec, f.name, path), name: f.name, rec })
  }
  mails.sort(mailBefore)
  // Where the cursor stands: the held file of that name, else its epoch name, else the cursor's own time.
  let after: { ts: string; name: string } | null = null
  let holdsCursor = true
  if (c?.file !== undefined) {
    const held = mails.find(m => m.name === c.file)
    holdsCursor = !!held
    const e = mailEpoch(c.file)
    after = held ? { ts: held.ts, name: held.name } : e !== null ? { ts: isoOf(e)!, name: c.file } : c.ts ? { ts: c.ts, name: c.file } : null
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const items: DreamItem[] = []
  for (const m of mails) {
    if (after && mailBefore(m, after) <= 0) continue
    const subject = str(m.rec.subject)
    items.push({ source: 'mail', cursor: 'mail', ts: m.ts, id: m.name, who: str(m.rec.from) || undefined, text: capItem(`${subject ? `${subject}\n` : ''}${str(m.rec.body) || str(m.rec.text)}`) })
  }
  return { items, oldest: mails[0]?.ts ?? null, holdsCursor }
}

/** Finished job reports of this agent in `<home>/jobs/*.json`: the result summary, never a diff. */
export function readJobsSince(jobsDir: string, agent: string, c: DreamCursor | undefined): ReaderOut {
  const held: { ts: string; id: string }[] = []
  const items: DreamItem[] = []
  let names: string[] = []
  try { names = readdirSync(jobsDir) } catch { return { items, oldest: null, holdsCursor: false } }
  for (const n of names) {
    if (!/^j-[a-z0-9]+\.json$/.test(n)) continue
    let j: { id?: unknown; agent?: unknown; startedBy?: unknown; status?: unknown; endedAt?: unknown; result?: unknown; reason?: unknown }
    try { j = JSON.parse(readFileSync(join(jobsDir, n), 'utf8')) } catch { continue }
    if (typeof j.id !== 'string' || (j.agent !== agent && j.startedBy !== agent)) continue
    if (j.status !== 'done' && j.status !== 'failed' && j.status !== 'cancelled') continue
    const ts = isoOf(j.endedAt)
    if (!ts) continue
    held.push({ ts, id: j.id })
    const text = typeof j.result === 'string' && j.result ? j.result : typeof j.reason === 'string' ? j.reason : ''
    if (isAfter({ ts, id: j.id }, c)) items.push({ source: 'jobs', cursor: 'jobs', ts, id: j.id, who: `job ${j.status}`, text: capItem(text) })
  }
  held.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
  return { items: items.sort(byTime), oldest: held[0]?.ts ?? null, holdsCursor: cursorHeld(held, c) }
}

/** The board feed (`.watchdog/board-feed.jsonl`, capped at its newest lines): moved, done, noted. Lines have no id; the card id and kind break a tie. */
export async function readBoardSince(botDir: string, c: DreamCursor | undefined): Promise<ReaderOut> {
  const all: Awaited<ReturnType<typeof readFeed>> = []
  let before: string | undefined
  for (let page = 0; page < 20; page++) {
    const got = await readFeed(botDir, { limit: 500, ...(before ? { before } : {}) })
    all.push(...got)
    if (got.length < 500) break
    before = got[got.length - 1]!.ts
    if (c?.ts && before < c.ts) break
  }
  const held = all.map(e => ({ ts: isoOf(e.ts) ?? '', id: `${e.id}:${e.kind}` })).filter(h => h.ts)
  const items: DreamItem[] = []
  for (const e of all) {
    const ts = isoOf(e.ts)
    if (!ts) continue
    const id = `${e.id}:${e.kind}`
    if (!isAfter({ ts, id }, c)) continue
    const move = e.from || e.to ? ` ${e.from ?? ''} -> ${e.to ?? ''}` : ''
    items.push({ source: 'board', cursor: 'board', ts, id, who: e.by, text: capItem(`${e.kind}${move}: ${e.title}${e.text ? `\n${e.text}` : ''}${e.why ? `\nwhy: ${e.why}` : ''}`) })
  }
  held.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
  return { items: items.sort(byTime), oldest: held[0]?.ts ?? null, holdsCursor: cursorHeld(held, c) }
}

// ------------------------------------------------------------------ the plan

export interface DreamChunk { items: number; chars: number; from: string; to: string }

export interface DreamReadPlan {
  /** Where the reading starts: the marker, or null for "no record" (then the last 14 days). */
  since: string | null
  /** Items per source after the cursor, inside the catch-up window. */
  counts: Record<DreamSource, number>
  /** Items skipped for being older than the catch-up window. */
  tooOld: number
  gaps: string[]
  /** What is read in a way worth saying (for example Telegram from the session transcripts). */
  notes: string[]
  /** What this night would read: at most DREAM_READ_MAX_CHUNKS chunks, oldest first. */
  chunks: DreamChunk[]
  /** Items left behind the cursor for a later night (the cap). */
  behind: number
  /** Nothing new: no model call, the night is skipped. */
  skip: boolean
  /** The items of the chunks above, in order. */
  items: DreamItem[]
  /** The same items, one array per chunk (what the extract step fences and sends). */
  groups: DreamItem[][]
  /** Per chunk: every item in it is the owner's (or the agent's own reply in an owner thread). Such chunks never hold anything else. */
  ownerChunks: boolean[]
  /** Every item inside the window, oldest first, read or behind: a cursor may only move over a run of items that are all done. */
  fresh: DreamItem[]
}

/** Says which items are the owner's (or the agent's reply in the owner's thread), given everything the night would read. */
export type OwnerOnly = (fresh: readonly DreamItem[]) => (it: DreamItem) => boolean

/** Cuts items (oldest first) into chunks of about `size` characters; an item is never split (each is already capped). Pure. */
export function cutChunks(items: readonly DreamItem[], size = DREAM_CHUNK_CHARS): DreamItem[][] {
  const chunks: DreamItem[][] = []
  let cur: DreamItem[] = []
  let n = 0
  for (const it of items) {
    const len = it.text.length + 40
    if (cur.length && n + len > size) { chunks.push(cur); cur = []; n = 0 }
    cur.push(it)
    n += len
  }
  if (cur.length) chunks.push(cur)
  return chunks
}

/** Puts the readers' output together into the plan. Pure; `now` is passed in. */
export function planDreamRead(o: { now: number; state: DreamState | null; outs: ReaderOut[]; gapNames?: string[]; notes?: string[]; maxChunks?: number; maxDays?: number; chunkChars?: number; ownerOnly?: OwnerOnly }): DreamReadPlan {
  const maxDays = o.maxDays ?? DREAM_READ_MAX_DAYS
  const floor = Number.isFinite(maxDays) ? new Date(o.now - maxDays * 86_400_000).toISOString() : ''
  const counts: Record<DreamSource, number> = { web: 0, telegram: 0, mail: 0, jobs: 0, board: 0, session: 0 }
  const gaps = [...(o.gapNames ?? [])]
  // With no cursor for a source, the marker (the start of the last dream) says where reading begins.
  const marker = o.state?.readUpTo ?? null
  const fresh: DreamItem[] = []
  let tooOld = 0
  for (const r of o.outs) {
    for (const it of r.items) {
      if (!o.state?.cursors[it.cursor] && marker && it.ts <= marker) continue
      if (it.ts < floor) { tooOld++; continue }
      fresh.push(it)
      counts[it.source]++
    }
  }
  if (tooOld) gaps.push(`${tooOld} items older than ${maxDays} days skipped`)
  fresh.sort(byTime)
  // Owner items and everything else never share a chunk, so what the model is shown beside an owner line is only owner context.
  const isOwn = o.ownerOnly ? o.ownerOnly(fresh) : () => false
  const mine = fresh.filter(isOwn)
  const rest = fresh.filter(it => !isOwn(it))
  const all = [...cutChunks(mine, o.chunkChars).map(c => ({ c, own: true })), ...cutChunks(rest, o.chunkChars).map(c => ({ c, own: false }))]
    .sort((a, b) => byTime(a.c[0]!, b.c[0]!))
  const picked = all.slice(0, o.maxChunks ?? DREAM_READ_MAX_CHUNKS)
  const kept = picked.map(p => p.c)
  const items = kept.flat()
  return {
    since: marker,
    counts,
    tooOld,
    gaps,
    notes: o.notes ?? [],
    chunks: kept.map(c => ({ items: c.length, chars: c.reduce((n, i) => n + i.text.length, 0), from: c[0]!.ts, to: c[c.length - 1]!.ts })),
    behind: fresh.length - items.length,
    skip: fresh.length === 0,
    items,
    groups: kept,
    ownerChunks: picked.map(p => p.own),
    fresh,
  }
}
