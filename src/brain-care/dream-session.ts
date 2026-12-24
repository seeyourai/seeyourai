// Dreaming reads the agent's own Claude Code session transcripts (docs/design/dreaming-reads-the-day.md, a later slice).
// Two things come out of them, both messages and commands only, never a tool RESULT or a file's contents:
//  - `telegram`: the inbound Telegram turns (`<channel source="telegram" chat_id=... user_id=...>`), read only when the
//    agent keeps no Telegram history of its own (no chat-log.jsonl, no history files), so a message is never counted twice;
//  - `session`: what the agent did, as one line per tool call (the tool, a Bash command or a file path, ok or failed),
//    grouped into windows of work. These are NEVER the owner's: the harness trusts none of them.
//
// Transcripts live in `<claude config>/projects/<escaped agent folder>/<session id>.jsonl` (see lib/core/transcript.ts).
// A missing folder is "nothing to read", never a failure.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { projectsRoot, transcriptDir } from '../lib/core/transcript.ts'
import { byTime, capItem, isAfter, type ReaderOut } from './dream-read.ts'
import { type DreamItem } from '../brain/dream-items.ts'
import type { DreamCursor } from '../brain/dream-log.ts'

/** The cursors of the two transcript sources. */
export const TRANSCRIPT_TELEGRAM_CURSOR = 'telegram-transcript'
export const SESSION_CURSOR = 'session'

/** A gap this long between two tool calls of one session ends a window of work; a window is read only that long after its last call. */
export const SESSION_WINDOW_MS = 30 * 60_000
/** One command, cut to this many characters (after secrets are masked). */
export const SESSION_COMMAND_MAX = 300
/** One item holds about this much; a long window becomes several items, at most SESSION_PARTS_MAX of them. */
const PART_CHARS = 1800
export const SESSION_PARTS_MAX = 6
/** A transcript file bigger than this is not read. */
const FILE_MAX_BYTES = 256 * 1024 * 1024

const isoOf = (v: unknown): string | null => {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

// The Telegram server says source="telegram"; the Claude Code plugin says source="plugin:telegram:telegram".
const CHANNEL_RE = /^\s*<channel source="(?:plugin:telegram:)?telegram"((?:\s+[A-Za-z_]+="[^"]*")*)\s*>\n?([\s\S]*?)\n?<\/channel>/

/**
 * The inbound Telegram message a user turn carries, or null. Only the FIRST channel envelope at the very start of a text
 * is read, and only up to its first closing tag: anything after it is message body, so a message that quotes a second
 * envelope with the owner's chat id in it cannot pass for one.
 */
export function telegramTurn(text: string): { chat: string; messageId: string; userId?: string; name: string; /** The channel's own mark: did the sender write all of it (channels/telegram ownWordsMark)? */ ownWords?: string; body: string } | null {
  const m = CHANNEL_RE.exec(text)
  if (!m) return null
  const attrs: Record<string, string> = {}
  for (const a of m[1]!.matchAll(/([A-Za-z_]+)="([^"]*)"/g)) attrs[a[1]!] = a[2]!
  if (!attrs.chat_id || !attrs.message_id) return null
  return { chat: attrs.chat_id, messageId: attrs.message_id, ...(attrs.user_id ? { userId: attrs.user_id } : {}), name: attrs.user || 'person', ...(attrs.own_words ? { ownWords: attrs.own_words } : {}), body: m[2]! }
}

/** A command or a file path, secrets masked first and then cut, so a secret split by the cut is never half shown. */
export function cleanCommand(s: string, max = SESSION_COMMAND_MAX): string {
  const masked = maskSecrets(s.replace(/\s+/g, ' ').trim(), { strict: true })
  return masked.length <= max ? masked : `${masked.slice(0, max)}…`
}

const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const PATTERN_TOOLS = new Set(['Grep', 'Glob'])

/** One tool call as a short line: the tool and what it was pointed at, never its output or what it wrote. */
export function callLine(name: string, input: unknown, failed: boolean): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const str = (v: unknown): string => (typeof v === 'string' ? cleanCommand(v) : '')
  let what = ''
  if (name === 'Bash') what = str(i.command)
  else if (FILE_TOOLS.has(name)) what = str(i.file_path) || str(i.notebook_path)
  else if (PATTERN_TOOLS.has(name)) what = str(i.pattern)
  return `${cleanCommand(name, 60)}${what ? `: ${what}` : ''} [${failed ? 'failed' : 'ok'}]`
}

interface Call { ts: string; line: string }

function transcriptFiles(dir: string): { path: string; session: string; mtime: number }[] {
  const out: { path: string; session: string; mtime: number }[] = []
  let names: string[] = []
  try { names = readdirSync(dir) } catch { return out }
  for (const n of names) {
    if (!n.endsWith('.jsonl')) continue
    try {
      const st = statSync(join(dir, n))
      if (st.isFile() && st.size <= FILE_MAX_BYTES) out.push({ path: join(dir, n), session: n.slice(0, -'.jsonl'.length), mtime: st.mtimeMs })
    } catch { /* gone since the listing */ }
  }
  return out.sort((a, b) => a.mtime - b.mtime)
}

/** Closed windows of calls (a gap of SESSION_WINDOW_MS ends one), and only those whose last call is at least that old. */
function windowsOf(calls: readonly Call[], now: number): { start: string; end: string; calls: Call[] }[] {
  const out: { start: string; end: string; calls: Call[] }[] = []
  let cur: Call[] = []
  const flush = () => { if (cur.length) out.push({ start: cur[0]!.ts, end: cur[cur.length - 1]!.ts, calls: cur }); cur = [] }
  for (const c of [...calls].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))) {
    if (cur.length && Date.parse(c.ts) - Date.parse(cur[cur.length - 1]!.ts) > SESSION_WINDOW_MS) flush()
    cur.push(c)
  }
  flush()
  return out.filter(w => Date.parse(w.end) <= now - SESSION_WINDOW_MS)
}

/** A window as one or more items of about PART_CHARS: ts is the window's END, so a cursor never jumps over a window that finishes later. */
function windowItems(session: string, w: { start: string; end: string; calls: Call[] }): DreamItem[] {
  const parts: string[][] = []
  let cur: string[] = []
  let n = 0
  for (const c of w.calls) {
    if (cur.length && n + c.line.length + 3 > PART_CHARS) { parts.push(cur); cur = []; n = 0 }
    cur.push(c.line)
    n += c.line.length + 3
  }
  if (cur.length) parts.push(cur)
  const kept = parts.slice(0, SESSION_PARTS_MAX)
  const left = parts.slice(SESSION_PARTS_MAX).reduce((t, p) => t + p.length, 0)
  return kept.map((p, i) => ({
    source: 'session' as const, cursor: SESSION_CURSOR, ts: w.end,
    id: `${session}:${w.start}:${String(i).padStart(2, '0')}`,
    who: 'session',
    text: capItem(`${p.join(' · ')}${i === kept.length - 1 && left ? ` · [${left} more calls left out]` : ''}`),
  }))
}

/**
 * Reads the agent's session transcripts forwards from the two cursors. `wantTelegram` is false when the agent keeps its own
 * Telegram history (then those lines are not read at all). Never throws for a missing folder.
 */
export function readTranscriptsSince(botDir: string, cursors: Record<string, DreamCursor>, now: number, o: { wantTelegram: boolean; root?: string }): { telegram: ReaderOut; session: ReaderOut; found: boolean } {
  const empty = (): ReaderOut => ({ items: [], oldest: null, holdsCursor: false })
  const dir = transcriptDir(botDir, o.root ?? projectsRoot(), true)
  if (!dir) return { telegram: empty(), session: empty(), found: false }
  const ct = cursors[TRANSCRIPT_TELEGRAM_CURSOR]
  const cs = cursors[SESSION_CURSOR]
  const heldT: { ts: string; id: string }[] = []
  const heldS: { ts: string; id: string }[] = []
  const tItems: DreamItem[] = []
  const sItems: DreamItem[] = []
  const seenMsg = new Set<string>()
  // A file last written before both cursors holds nothing newer.
  const ends = [o.wantTelegram ? ct?.ts : undefined, cs?.ts]
  const floorMs = ends.some(t => !t) ? 0 : Math.min(...ends.map(t => Date.parse(t!)))
  const addTelegram = (t: string, ts: string): void => {
    const tg = telegramTurn(t)
    if (!tg) return
    const key = `${tg.chat}:${tg.messageId}`
    if (seenMsg.has(key)) return // a resumed session repeats earlier turns; a queued message is seen again as its turn
    seenMsg.add(key)
    const id = `${tg.chat}:${tg.messageId}:in:`
    heldT.push({ ts, id })
    if (isAfter({ ts, id }, ct)) tItems.push({ source: 'telegram', cursor: TRANSCRIPT_TELEGRAM_CURSOR, ts, id, who: tg.name, ...(tg.userId ? { senderId: tg.userId } : {}), text: capItem(tg.body) })
  }
  for (const f of transcriptFiles(dir)) {
    if (floorMs > 0 && f.mtime < floorMs) continue
    let text: string
    try { text = readFileSync(f.path, 'utf8') } catch { continue }
    const calls: Call[] = []
    const pending = new Map<string, number>() // tool_use id -> index in calls
    for (const raw of text.split('\n')) {
      if (!raw) continue
      let r: { type?: unknown; timestamp?: unknown; isSidechain?: unknown; message?: { content?: unknown } }
      try { r = JSON.parse(raw) } catch { continue }
      if (!r || r.isSidechain === true) continue
      const ts = isoOf(r.timestamp)
      if (!ts) continue
      const content = r.message?.content
      // A message that arrives while the agent is busy is kept as a queue-operation record (its content is the envelope).
      if (r.type === 'queue-operation' && typeof (r as { content?: unknown }).content === 'string') {
        if (o.wantTelegram) addTelegram((r as { content: string }).content, ts)
        continue
      }
      if (r.type === 'user') {
        if (Array.isArray(content)) {
          for (const b of content as { type?: string; tool_use_id?: string; is_error?: boolean }[]) {
            if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string' && b.is_error === true) {
              const at = pending.get(b.tool_use_id)
              if (at !== undefined) calls[at] = { ...calls[at]!, line: calls[at]!.line.replace(/\[ok\]$/, '[failed]') }
            }
          }
        }
        if (!o.wantTelegram) continue
        const texts = typeof content === 'string' ? [content] : Array.isArray(content) ? (content as { type?: string; text?: unknown }[]).filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text as string) : []
        for (const t of texts) addTelegram(t, ts)
      } else if (r.type === 'assistant' && Array.isArray(content)) {
        for (const b of content as { type?: string; id?: string; name?: string; input?: unknown }[]) {
          if (b?.type !== 'tool_use' || typeof b.name !== 'string') continue
          if (typeof b.id === 'string') pending.set(b.id, calls.length)
          calls.push({ ts, line: callLine(b.name, b.input, false) })
        }
      }
    }
    for (const w of windowsOf(calls, now)) {
      const items = windowItems(f.session, w)
      for (const it of items) { heldS.push({ ts: it.ts, id: it.id }); if (isAfter(it, cs)) sItems.push(it) }
    }
  }
  const out = (items: DreamItem[], held: { ts: string; id: string }[], c: DreamCursor | undefined): ReaderOut => {
    held.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
    return { items: items.sort(byTime), oldest: held[0]?.ts ?? null, holdsCursor: !!c && c.ts !== undefined && held.some(h => h.ts === c.ts && (c.id === undefined || h.id === c.id)) }
  }
  return { telegram: out(tItems, heldT, ct), session: out(sItems, heldS, cs), found: true }
}
