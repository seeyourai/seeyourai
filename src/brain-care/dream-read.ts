// Reading the day, counting only (docs/design/dreaming-reads-the-day.md section 2, slice 2): one reader per
// source, each going FORWARDS from a cursor (time + id, or a mail file name), and a plan that says what a
// night's dream would read: counts per source, gaps, and the would-be chunks. No model call.
//
// Sources: web chat threads (with their rolled archives), the Telegram log, mail (inbox, seen/, seen/YYYY-MM/),
// finished job reports and the board feed, and the agent's Claude Code session transcripts (dream-session.ts: its
// inbound Telegram turns when no history is kept, and a record of the tools it ran). Never tool output or file contents.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { listSegmentsSync, readSegmentMeta } from '../lib/core/segments.ts'
import { fileEpoch, letterBefore as mailBefore, type Mailbox } from '../mail/index.ts'
import { webLineItem } from '../history/index.ts'
import type { FeedEvent, TaskBoard } from '../board/index.ts'
import type { DreamCursor, DreamState, SeenItem } from '../brain/dream-log.ts'
import { RELAYED_UNLISTED } from '../access/index.ts'
import { THIS_COMPUTER } from '../access/view.ts'
import type { DreamItem, DreamSource, OwnerOnly, WebWriter } from '../brain/dream-items.ts'
import { type TelegramLogLine, telegramLogPath } from '../telegram/index.ts'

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

const writerOf = (r: Record<string, unknown>): WebWriter => ({
  ...(typeof r.role === 'string' ? { role: r.role } : {}), ...(r.source ? { fromSource: true } : {}), ...(r.side ? { side: true } : {}), ...(ownerSignIn(r) ? { ownerSignIn: true } : {}),
})

/** The agent's own words: its reply tool marks the line (channels/web/server.ts), and its reply hook names the messages it answers. */
const agentWrote = (r: Record<string, unknown>): boolean => r.agent_reply === true || Array.isArray(r.fallback_for)

/** Every kind of writer in a thread, its archives included; null when any of it cannot be read, so nobody is taken for the only one. */
function threadWriters(live: string): WebWriter[] | null {
  const seen = new Map<string, WebWriter>()
  for (const path of listSegmentsSync(live)) {
    let text: string
    try { text = readFileSync(path, 'utf8') } catch { return null }
    for (const line of text.split('\n')) {
      if (!line) continue
      let r: Record<string, unknown> | null
      try { r = JSON.parse(line) } catch { return null }
      if (r?.direction !== 'in') continue
      const w = writerOf(r)
      seen.set(JSON.stringify(w), w)
    }
  }
  return [...seen.values()]
}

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
    const replies: DreamItem[] = []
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
            source: 'web', cursor: key, ts: it.ts, id, who: it.direction === 'in' ? 'person' : 'agent', text: capItem(it.text), ...writerOf(r),
          })
          if (it.direction === 'out' && agentWrote(r)) replies.push(items[items.length - 1]!)
        }
      }
    }
    const writers = replies.length ? threadWriters(join(threadsDir, `${thread}.jsonl`)) : null
    if (writers) for (const it of replies) it.writers = writers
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

/**
 * Mail: every letter one mailbox still holds. A mail's time is inside it (`ts`); real files are named by id alone
 * (`7c3e91ab.json`) or `<epoch ms>-<id>.json`. The cursor is the last file NAME read: it compares by that mail's time, then name.
 */
export function readMailSince(mailbox: Pick<Mailbox, 'letters'>, c: DreamCursor | undefined): ReaderOut {
  const mails = mailbox.letters()
  // Where the cursor stands: the held file of that name, else its epoch name, else the cursor's own time.
  let after: { ts: string; name: string } | null = null
  let holdsCursor = true
  if (c?.file !== undefined) {
    const held = mails.find(m => m.name === c.file)
    holdsCursor = !!held
    const e = fileEpoch(c.file)
    after = held ? { ts: held.ts, name: held.name } : e !== null ? { ts: isoOf(e)!, name: c.file } : c.ts ? { ts: c.ts, name: c.file } : null
  }
  const items: DreamItem[] = []
  for (const m of mails) {
    if (after && mailBefore(m, after) <= 0) continue
    items.push({ source: 'mail', cursor: 'mail', ts: m.ts, id: m.name, who: m.from || undefined, text: capItem(`${m.subject ? `${m.subject}\n` : ''}${m.body}`) })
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

/** The cursor of the board lines the agent's own session wrote. They have one of their own, so it never runs through two kinds of chunk. */
export const BOARD_OWN_CURSOR = 'board-own'

/**
 * The board feed (`.watchdog/board-feed.jsonl`, capped at its newest lines): moved, done, noted. Lines have no id; the card id and
 * kind break a tie. `own` reads only the lines marked as written by the agent's own session, without it only the others: a
 * line's mark is written with it and never changes, so each line is read by one of the two.
 */
export async function readBoardSince(board: TaskBoard, c: DreamCursor | undefined, own = false): Promise<ReaderOut> {
  const all: FeedEvent[] = []
  let before: string | undefined
  for (let page = 0; page < 20; page++) {
    const got = await board.feedSoFar({ limit: 500, ...(before ? { before } : {}) })
    all.push(...got.filter(e => (e.own === true) === own))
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
    items.push({ source: 'board', cursor: own ? BOARD_OWN_CURSOR : 'board', ts, id, who: e.by, ...(own ? { own } : {}), text: capItem(`${e.kind}${move}: ${e.title}${e.text ? `\n${e.text}` : ''}${e.why ? `\nwhy: ${e.why}` : ''}`) })
  }
  held.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
  return { items: items.sort(byTime), oldest: held[0]?.ts ?? null, holdsCursor: cursorHeld(held, c) }
}

// ------------------------------------------------------------------ the plan

export interface DreamChunk { items: number; chars: number; from: string; to: string }

/** Three kinds that never share a chunk, in the order a night reads them: the owner's, the agent's own day, and everything else. */
const ITEM_KINDS = ['owner', 'own', 'rest'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]
export type KindCounts = Record<ItemKind, number>
const KIND_WORDS: Record<ItemKind, string> = { owner: 'from the owner', own: 'of the agent\'s own day', rest: 'from everything else' }

/** `12 from the owner, 340 from everything else`; '' for none. */
const kindsIn = (n: KindCounts): string => ITEM_KINDS.flatMap(k => (n[k] ? [`${n[k]} ${KIND_WORDS[k]}`] : [])).join(', ')
/** The gap line for what is older than the newest a night reads, or none. */
export const skippedGap = (n: KindCounts): string[] => (kindsIn(n) ? [`more than one night reads, so the oldest were skipped for good: ${kindsIn(n)}`] : [])
/** The gap line for what was not read because its notes would have had no place, or none. */
export const noPlaceGap = (n: KindCounts): string[] => (kindsIn(n) ? [`no place to hold more notes, so these were skipped for good: ${kindsIn(n)}`] : [])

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
  /** What this run would read, at most DREAM_READ_MAX_CHUNKS chunks: a night by kind, the newest of each; a backfill oldest first. */
  chunks: DreamChunk[]
  /** Items left behind the cursor for a later run: a backfill's only. */
  behind: number
  /** Items a night leaves out for good, being more than it can read, per kind. */
  skipped: KindCounts
  /**
   * Per source, the last thing it holds: where the cursors stand once a night ends. While a backfill is unfinished, not of a
   * source that holds only what is too old for a night: that is the backfill's to read.
   */
  ends: Record<string, DreamCursor>
  /** Nothing new: no model call, the night is skipped. */
  skip: boolean
  /** The items of the chunks above, in order. */
  items: DreamItem[]
  /** The same items, one array per chunk (what the extract step fences and sends). */
  groups: DreamItem[][]
  /** Per chunk: what is in it. */
  kinds: ItemKind[]
  /** Per chunk: every item in it is the owner's (or the agent's own reply in an owner thread). Such chunks never hold anything else. */
  ownerChunks: boolean[]
  /** Per chunk: every item in it is the agent's own day (brain/dream-extract.ts `ownDayFor`), so what it makes and cannot be trusted is the agent's to sort. */
  ownChunks: boolean[]
  /** Every item inside the window that no earlier run read, oldest first, whether this run reads it or not: a cursor may only move over a run of items that are all done. */
  fresh: DreamItem[]
}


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

/** Where the cursor stands on an item. */
export const cursorOn = (it: DreamItem): DreamCursor => (it.source === 'mail' ? { ts: it.ts, id: it.id, file: it.id } : { ts: it.ts, ...(it.id ? { id: it.id } : {}) })

/** How a stopped run remembers an item it had read (brain/dream-log.ts SeenItem). */
export const seenOf = (it: DreamItem): SeenItem => [it.cursor, it.ts, it.id]

/** The newest `n` chunks of `items` (oldest first), in time order: cut from the end, so the newest chunk is a full one. */
const newestChunks = (items: readonly DreamItem[], n: number, size?: number): DreamItem[][] =>
  cutChunks([...items].reverse(), size).slice(0, n).map(c => c.reverse()).reverse()

/**
 * Puts the readers' output together into the plan. Pure; `now` is passed in. A night (the default) reads by kind and only the
 * newest that fits; a `backfill` reads oldest first and leaves the rest for its next run. `until`: nothing later than this is
 * read (a night played again).
 */
export function planDreamRead(o: { now: number; state: DreamState | null; outs: ReaderOut[]; gapNames?: string[]; notes?: string[]; maxChunks?: number; maxDays?: number; chunkChars?: number; ownerOnly?: OwnerOnly; ownDay?: OwnerOnly; backfill?: boolean; until?: number }): DreamReadPlan {
  const maxDays = o.maxDays ?? DREAM_READ_MAX_DAYS
  const maxChunks = o.maxChunks ?? DREAM_READ_MAX_CHUNKS
  const floor = Number.isFinite(maxDays) ? new Date(o.now - maxDays * 86_400_000).toISOString() : ''
  const until = o.until === undefined ? null : new Date(o.until).toISOString()
  const counts: Record<DreamSource, number> = { web: 0, telegram: 0, mail: 0, jobs: 0, board: 0, session: 0 }
  const gaps = [...(o.gapNames ?? [])]
  // With no cursor for a source, the marker (the start of the last dream) says where reading begins.
  const marker = o.state?.readUpTo ?? null
  const seen = new Set((o.state?.seen ?? []).map(s => JSON.stringify(s)))
  const wasRead = (it: DreamItem): boolean => seen.size > 0 && seen.has(JSON.stringify(seenOf(it)))
  const ends = new Map<string, DreamItem>()
  // Who else wrote in a thread is judged with all that lies after the cursor: what a stopped run read and what is too old, too.
  const all: DreamItem[] = []
  const fresh: DreamItem[] = []
  let tooOld = 0
  for (const r of o.outs) {
    for (const it of r.items) {
      if (!o.state?.cursors[it.cursor] && marker && it.ts <= marker) continue
      if (until && it.ts > until) continue
      all.push(it)
      const old = it.ts < floor
      const last = ends.get(it.cursor)
      if ((!last || byTime(last, it) < 0) && !(old && o.state?.backfill?.unfinished)) ends.set(it.cursor, it)
      if (wasRead(it)) continue
      if (old) { tooOld++; continue }
      fresh.push(it)
    }
  }
  if (tooOld) gaps.push(`${tooOld} items older than ${maxDays} days skipped`)
  fresh.sort(byTime)
  // What the model is shown beside an owner line is only owner context, and a stranger's words are in no chunk whose notes the agent may sort.
  const isOwner = o.ownerOnly ? o.ownerOnly(all) : () => false
  const isOwnDay = o.ownDay ? o.ownDay(all) : () => false
  const kind = (it: DreamItem): ItemKind => (isOwner(it) ? 'owner' : isOwnDay(it) ? 'own' : 'rest')
  for (const it of fresh) counts[it.source]++
  let picked: { c: DreamItem[]; kind: ItemKind }[] = []
  for (const k of ITEM_KINDS) {
    const mine = fresh.filter(it => kind(it) === k)
    picked.push(...(o.backfill ? cutChunks(mine, o.chunkChars) : newestChunks(mine, maxChunks - picked.length, o.chunkChars)).map(c => ({ c, kind: k })))
  }
  if (o.backfill) picked = picked.sort((a, b) => byTime(a.c[0]!, b.c[0]!)).slice(0, maxChunks)
  const kept = picked.map(p => p.c)
  const items = kept.flat()
  const skipped: KindCounts = { owner: 0, own: 0, rest: 0 }
  if (!o.backfill && items.length < fresh.length) {
    for (const it of fresh) skipped[kind(it)]++
    for (const p of picked) skipped[p.kind] -= p.c.length
  }
  return {
    since: marker,
    counts,
    tooOld,
    gaps,
    notes: o.notes ?? [],
    chunks: kept.map(c => ({ items: c.length, chars: c.reduce((n, i) => n + i.text.length, 0), from: c[0]!.ts, to: c[c.length - 1]!.ts })),
    behind: o.backfill ? fresh.length - items.length : 0,
    skipped,
    ends: Object.fromEntries([...ends].map(([k, it]) => [k, cursorOn(it)])),
    skip: fresh.length === 0,
    items,
    groups: kept,
    kinds: picked.map(p => p.kind),
    ownerChunks: picked.map(p => p.kind === 'owner'),
    ownChunks: kept.map(c => c.every(isOwnDay)),
    fresh,
  }
}
