// Turn attribution for an agent's Claude Code transcripts: each assistant turn (from one user or channel message to the
// next) gets a TRIGGER, the thing that started it, and the cards it touched, and costs what its assistant messages cost.
//
// Only structural markers are read: a channel tag's attributes (source, thread, from, schedule), the scheduled-tick
// header, and the first words of a job notice. Message text is never kept beyond a short label (a thread id, a schedule
// name, a sender name). Each transcript is folded once and then only its appended bytes (lib/claude/transcript-cache.ts).

import { hasAny, TranscriptCache, type TranscriptFold } from './transcript-cache.ts'
import { breakTotal, costParts } from '../../plan/cost.ts'

import type { TriggerKind } from './trigger-kind.ts'
export type { TriggerKind }
export const TRIGGER_KINDS: readonly TriggerKind[] = ['chat', 'job', 'schedule', 'agent-mail', 'telegram', 'terminal', 'system', 'other']
export interface Trigger {
  kind: TriggerKind
  /** A short name: thread id, schedule name, sender; '' when there is none. */
  label: string
  /** Card ids named in the trigger's own attributes or its first words. */
  cards: string[]
}

const OPEN = /^<channel source="([^"<>]*)"((?:\s+[A-Za-z_][\w.:-]*="[^"]*")*)\s*>/
const ATTR = /([A-Za-z_][\w.:-]*)="([^"]*)"/g
const TICK = /^\[scheduled-tick [^\]\n]*\][^\n]*?the "([^"\n]+)" schedule/
const CARD_ID = /\b[A-Z]{2,6}-\d{1,5}\b/g
const NO_TURN = ['<task-notification', '<system-reminder', '<command-name', '<command-message', '<local-command', 'Caveat:']
const MAX_LABEL = 60
const HEAD = 240

const clip = (s: string): string => (s.length > MAX_LABEL ? s.slice(0, MAX_LABEL) : s)
const idsIn = (s: string): string[] => [...new Set(s.match(CARD_ID) ?? [])]

/** What a user message's text starts; null when it starts no turn (a tool result, a task notification, a reminder, nothing). */
export function triggerOf(text: string, o: { compact?: boolean } = {}): Trigger | null {
  let t = text.trimStart()
  const pasted = /^<pasted_content[^>]*>\s*/.exec(t)
  if (pasted) t = t.slice(pasted[0].length)
  if (o.compact || t.startsWith('This session is being continued')) return { kind: 'system', label: 'compaction', cards: [] }
  if (!t || NO_TURN.some(p => t.startsWith(p))) return null
  const tick = TICK.exec(t)
  if (t.startsWith('[scheduled-tick')) return { kind: 'schedule', label: clip(tick?.[1] ?? ''), cards: [] }
  const m = OPEN.exec(t)
  if (!m) return { kind: 'terminal', label: '', cards: [] }
  const source = m[1]!
  const attrs: Record<string, string> = {}
  for (const a of m[2]!.matchAll(ATTR)) attrs[a[1]!] = a[2]!
  const body = t.slice(m[0].length, m[0].length + HEAD).trimStart()
  const cards = idsIn(`${attrs.subject ?? ''} ${body}`)
  if (source === 'web') return { kind: 'chat', label: clip(attrs.thread ?? ''), cards }
  if (source === 'scheduler') return { kind: 'schedule', label: clip(attrs.schedule ?? ''), cards: [] }
  if (/(^|:)telegram$/.test(source)) return { kind: 'telegram', label: clip(attrs.user ?? attrs.username ?? ''), cards }
  if (source === 'mail' || source === 'bot-mesh') {
    const from = clip(attrs.from ?? '')
    // A job's end notice: "job j-… ended …" in the subject or the first words.
    if (/\bjob\b[^\n]{0,80}\bended\b/i.test(attrs.subject ?? '') || /^job\b[^\n]{0,120}\bended\b/i.test(body)) return { kind: 'job', label: from, cards }
    if (from === 'dashboard') return { kind: 'other', label: 'dashboard', cards }
    return { kind: 'agent-mail', label: from, cards }
  }
  return { kind: 'other', label: clip(source), cards }
}

const BOARD_VERBS = /(?:^|[\s;&|(])(?:\S*seeyourai\S*\s+|\S*cli\.ts\s+)?board\s+(add|start|note|done|link|move|edit)\b/

/** The card ids a shell command works on: `seeyourai board start|note|done|link|move|edit <ID>` (the first id after the verb, per command). `add` makes a card whose id is not in the command. */
export function cardsInCommand(cmd: string): string[] {
  const out = new Set<string>()
  for (const seg of cmd.split(/&&|\|\||;|\n|\|/)) {
    const m = BOARD_VERBS.exec(seg)
    if (!m || m[1] === 'add') continue
    const rest = seg.slice(m.index + m[0].length)
    const id = rest.match(CARD_ID)?.[0]
    if (id) out.add(id)
  }
  return [...out]
}

export interface TraceTurn {
  /** ms of the message that started it (the first message's time when there was none before). */
  start: number
  trigger: Trigger
  /** Cards touched by board commands, plus the trigger's own. */
  cards: string[]
  /** Each priced assistant message: [time ms, cost USD]. */
  msgs: [number, number][]
}
export interface FileTrace {
  turns: TraceTurn[]
  seen: Set<string>
  current: TraceTurn | null
}

const UNKNOWN: Trigger = { kind: 'other', label: 'unknown', cards: [] }

function startTurn(s: FileTrace, ts: number, trigger: Trigger): void {
  s.current = { start: ts, trigger, cards: [...trigger.cards], msgs: [] }
  s.turns.push(s.current)
}

const textOf = (c: unknown): string => {
  if (typeof c === 'string') return c
  if (!Array.isArray(c) || c.some(b => b?.type === 'tool_result')) return ''
  return c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text as string).join('\n')
}

const NEEDLES = [Buffer.from('"usage"'), Buffer.from('"type":"user"'), Buffer.from('queued_command')]

const traceFold: TranscriptFold<FileTrace> = {
  init: () => ({ turns: [], seen: new Set(), current: null }),
  weight: s => 256 + s.turns.reduce((n, t) => n + 160 + t.msgs.length * 24, 0) + s.seen.size * 80,
  keep: bytes => hasAny(bytes, NEEDLES),
  clipStrings: 4096,
  line: (s, line) => {
    let o: any
    try { o = JSON.parse(line) } catch { return }
    const ts = Date.parse(o.timestamp)
    if (!Number.isFinite(ts)) return
    if (o.type === 'user' || (o.type === 'attachment' && o.attachment?.type === 'queued_command')) {
      const text = o.type === 'user' ? textOf(o.message?.content) : textOf(o.attachment?.prompt)
      const t = triggerOf(text, { compact: o.isCompactSummary === true })
      if (t) startTurn(s, ts, t)
      return
    }
    const msg = o.message
    if (o.type !== 'assistant' || !msg?.usage || !msg.model) return
    if (Array.isArray(msg.content)) {
      for (const b of msg.content) {
        if (b?.type === 'tool_use' && b.name === 'Bash' && typeof b.input?.command === 'string' && b.input.command.includes('board')) {
          if (!s.current) startTurn(s, ts, UNKNOWN)
          for (const id of cardsInCommand(b.input.command)) if (!s.current!.cards.includes(id)) s.current!.cards.push(id)
        }
      }
    }
    // One API message is one line per content block, each repeating its usage: count it once.
    const key = msg.id ? `${msg.id}:${o.requestId ?? ''}` : ''
    if (key) {
      if (s.seen.has(key)) return
      s.seen.add(key)
    }
    const u = msg.usage
    const { parts, priced } = costParts(msg.model, u, u.cache_creation, new Date(ts))
    if (!s.current) startTurn(s, ts, UNKNOWN)
    s.current!.msgs.push([ts, priced ? breakTotal(parts) : 0])
  },
}

/** Every transcript's turns, kept between calls: a poll costs a stat per file and a parse of the appended bytes. */
export const traceCache = new TranscriptCache(traceFold, { maxFiles: 4096, maxWeight: 64 * 1024 * 1024 })

/** A turn's cost inside [from, to). */
export const turnCostIn = (t: TraceTurn, from: number, to: number): number =>
  t.msgs.reduce((n, [at, c]) => (at >= from && at < to ? n + c : n), 0)
