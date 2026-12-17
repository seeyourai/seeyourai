// RECEIPTS: has the bot got your web-chat message, and has it started on it? Pure; the dashboard, the
// web channel server and the React app share it.
//
// The web channel server (channels/web/server.ts) keeps a small side file beside the threads,
// `receipts.jsonl` in the bot's web folder (never in a thread, so the thread contract, the bot's
// repo history and the message counts are untouched). One JSON object per line:
//   { kind: "since", ts }                          the server started (it writes receipts from here on)
//   { thread, id, stage: "reached", ts }           the message went into the bot's session
//   { thread, id, stage: "started", ts }           the message entered the bot's conversation (its transcript)
// Folding them into the thread's messages gives each message of yours a `receipt`:
//   absent                  this computer does not know (a message from before the server wrote receipts, or an older host)
//   {}                      queued: it is saved, and not in the bot's session yet (the bot is down or starting)
//   { reached }             one tick: the web channel delivered it into the session
//   { reached, started }    two ticks: the bot picked it up
// `started` also comes from the thread itself when no transcript line was seen: a reply or a
// reaction from the bot after the message proves it was read (`via` says which).
//
// Import-free, so the tests and the browser compile it.

export const RECEIPTS_FILE = 'receipts.jsonl'

export interface ChatReceipt {
  /** ISO: when the message went into the bot's session. */
  reached?: string
  /** ISO: when the bot picked it up. */
  started?: string
  /** What `started` rests on: its transcript ('turn'), or a later reply or reaction. Absent with `started` = turn. */
  via?: 'turn' | 'reply' | 'reaction'
}

export type ReceiptStage = 'reached' | 'started'

export interface ReceiptStore {
  /** The first server start seen (or the oldest receipt kept, once the file was trimmed): messages sent from then on are tracked. */
  since?: string
  ids: Map<string, { reached?: string; started?: string }>
}

const ts = (v: unknown): string | undefined => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : undefined)
const earlier = (a: string | undefined, b: string): string => (a === undefined || Date.parse(b) < Date.parse(a) ? b : a)

/** The side file's text, folded. A bad line is skipped; the earliest time per stage wins. */
export function foldReceiptLines(text: string): ReceiptStore {
  const store: ReceiptStore = { ids: new Map() }
  for (const l of text.split('\n')) {
    if (!l.trim()) continue
    let r: Record<string, unknown>
    try { r = JSON.parse(l) } catch { continue }
    if (!r || typeof r !== 'object') continue
    const at = ts(r.ts)
    if (!at) continue
    if (r.kind === 'since') {
      if (!store.since || Date.parse(at) < Date.parse(store.since)) store.since = at
      continue
    }
    if (typeof r.id !== 'string' || !r.id || (r.stage !== 'reached' && r.stage !== 'started')) continue
    const e = store.ids.get(r.id) ?? {}
    e[r.stage] = earlier(e[r.stage], at)
    store.ids.set(r.id, e)
  }
  return store
}

export const receiptLine = (thread: string, id: string, stage: ReceiptStage, at: string): string => JSON.stringify({ thread, id, stage, ts: at })
export const sinceLine = (at: string): string => JSON.stringify({ kind: 'since', ts: at })

/** The ids of `thread`'s messages that have a receipt in the side file's text (they went into the bot's session). A bad line is skipped. */
export function receiptIdsOf(text: string, thread: string): Set<string> {
  const ids = new Set<string>()
  for (const l of text.split('\n')) {
    if (!l.includes(thread)) continue
    let r: Record<string, unknown>
    try { r = JSON.parse(l) } catch { continue }
    if (r && r.thread === thread && typeof r.id === 'string' && r.id && (r.stage === 'reached' || r.stage === 'started')) ids.add(r.id)
  }
  return ids
}

interface Msg { id: string; direction: 'in' | 'out'; ts: string; reactions?: { by: readonly string[] }[]; undelivered?: unknown; receipt?: ChatReceipt }

/**
 * `messages` (one thread, oldest first) with each message of the person's given its `receipt`, from
 * the side file and from the thread itself. Never mutates; a message that gets none is returned as it was.
 */
export function applyReceipts<M extends Msg>(messages: readonly M[], store: ReceiptStore): M[] {
  const since = store.since ? Date.parse(store.since) : NaN
  // The first answer from the bot at or after each message: scanned from the end.
  const nextOut: (string | undefined)[] = new Array(messages.length)
  let next: string | undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    nextOut[i] = next
    const m = messages[i]!
    // A "has not received this yet" notice (channels/web/server.ts) is the harness talking, not the bot.
    if (m.direction === 'out' && !m.undelivered) next = m.ts
  }
  return messages.map((m, i) => {
    if (m.direction !== 'in' || m.receipt) return m
    const stored = store.ids.get(m.id)
    const reacted = !!m.reactions?.some(r => r.by.includes('bot'))
    const replied = nextOut[i]
    let started = stored?.started
    let via: ChatReceipt['via']
    if (started) via = 'turn'
    else if (replied) { started = replied; via = 'reply' }
    else if (reacted) { started = stored?.reached ?? m.ts; via = 'reaction' }
    const tracked = Number.isFinite(since) && Date.parse(m.ts) >= since
    if (!stored?.reached && !started && !tracked) return m
    const receipt: ChatReceipt = {}
    if (stored?.reached) receipt.reached = stored.reached
    if (started) { receipt.started = started; if (via !== 'turn') receipt.via = via }
    return { ...m, receipt }
  })
}

/** A stable string for comparing two messages' receipts (the live socket pushes on change). '' = none. */
export function receiptSig(m: { receipt?: ChatReceipt } | undefined): string {
  const r = m?.receipt
  return r ? `${r.reached ?? ''}/${r.started ?? ''}/${r.via ?? ''}` : ''
}

/** `prev` with the receipts named in `updates` (id → receipt) set, or `prev` itself when nothing changed. */
export function withReceipts<M extends { id: string; receipt?: ChatReceipt }>(prev: M[], updates: ReadonlyMap<string, ChatReceipt | undefined>): M[] {
  let changed = false
  const next = prev.map(l => {
    if (!updates.has(l.id)) return l
    const r = updates.get(l.id)
    if (receiptSig(l) === receiptSig({ receipt: r })) return l
    changed = true
    const copy: M = { ...l }
    if (r) copy.receipt = r
    else delete copy.receipt
    return copy
  })
  return changed ? next : prev
}

/** A receipt from a peer or a socket, checked: only the three known fields, as times. */
export function cleanReceipt(v: unknown): ChatReceipt | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const r = v as Record<string, unknown>
  const out: ChatReceipt = {}
  const reached = ts(r.reached), started = ts(r.started)
  if (reached) out.reached = reached
  if (started) out.started = started
  if (started && (r.via === 'turn' || r.via === 'reply' || r.via === 'reaction')) out.via = r.via
  return out
}

// ---- what to draw --------------------------------------------------------------------------------

export type TickKind = 'queued' | 'reached' | 'started'

/** Which state a receipt is in. */
export const tickKind = (r: ChatReceipt): TickKind => (r.started ? 'started' : r.reached ? 'reached' : 'queued')

/**
 * The words for a tick: `label` is the short one (aria, the queued line), `title` the plain one for a
 * tooltip or a long-press. `clock` formats an ISO time; `up` is whether the bot is running (undefined = unknown).
 */
export function tickWords(r: ChatReceipt, o: { bot: string; clock: (iso: string) => string; up?: boolean }): { kind: TickKind; label: string; title: string } {
  const kind = tickKind(r)
  const at = (iso?: string) => { const t = iso ? o.clock(iso) : ''; return t ? ` ${t}` : '' }
  if (kind === 'queued') {
    const why = o.up === false ? `${o.bot} is offline. It is saved and will be delivered when ${o.bot} is back.` : `Not delivered to ${o.bot} yet.`
    return { kind, label: `waiting for ${o.bot}`, title: why }
  }
  if (kind === 'reached') return { kind, label: `Reached ${o.bot}`, title: `Reached ${o.bot}${at(r.reached)}` }
  const how = r.via === 'reply' ? `${o.bot} replied` : r.via === 'reaction' ? `${o.bot} reacted` : `${o.bot} started on it`
  const reached = r.reached ? `Reached ${o.bot}${at(r.reached)}. ` : ''
  return { kind, label: `${o.bot} has it`, title: `${reached}${how}${at(r.started)}` }
}
