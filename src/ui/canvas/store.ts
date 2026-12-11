// The canvas as the page holds it: one state per bot, published by whatever learns of a change
// (the chat socket, ui/useChatThread.ts; or the first read when a pane opens) and read by the
// pane. Outside React on purpose, so the chat hook publishes with one line and does not know a pane
// exists, and so the rules below (what shows, what closing means) are tested without a DOM.
//
// SHOWING. A canvas is shown while it holds something and the person has not closed it since it
// was replaced. Closing remembers the item's epoch (per bot, on this device).
//
// A PHONE shows one thing at a time: the canvas, or the conversation (phone.ts). Choosing Chat
// remembers the `rev` it was chosen at, for this visit only (not stored): the bot changing the
// canvas raises `rev` past it and the canvas is up again.

import { safeKV, type KV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import type { CanvasState } from '../../lib/channels/canvas.ts'
import { presence, type Presence } from './presence.ts'
import { moved, onPublish, type SheetMemo, type Snap } from './sheet.ts'

export const CLOSED_KEY = 'sya:canvas-closed'

export const deviceKV: KV = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))

// Earlier dashboards saved a revision number; keep honoring those dismissals.
// `rev` is what the item had when closed (absent in older saves).
type ClosedCanvas = number | { epoch: number; ts: string; rev?: number }

export function shown(state: CanvasState | undefined, closed: ClosedCanvas): boolean {
  if (!state || state.kind === 'none') return false
  if (typeof closed === 'number') return state.rev > closed
  if (state.epoch > closed.epoch) return true
  // A host that started over (canvas.json lost) counts again from a low epoch or rev, with a newer time.
  // An in-place update of the closed item has a higher rev and stays hidden.
  return state.ts > closed.ts && (state.epoch < closed.epoch || state.rev <= (closed.rev ?? -1))
}

export function readClosed(kv: KV, bot: string): ClosedCanvas {
  try {
    const v = JSON.parse(kv.get(CLOSED_KEY) ?? '{}') as Record<string, ClosedCanvas>
    const n = v?.[bot]
    if (typeof n === 'number' && Number.isFinite(n)) return n
    if (n && typeof n === 'object' && Number.isSafeInteger(n.epoch) && typeof n.ts === 'string') return n.rev !== undefined && !Number.isSafeInteger(n.rev) ? { epoch: n.epoch, ts: n.ts } : n
  } catch {
    // Ignore unreadable preferences.
  }
  return 0
}

export function writeClosed(kv: KV, bot: string, item: ClosedCanvas): void {
  let all: Record<string, ClosedCanvas> = {}
  try {
    const v = JSON.parse(kv.get(CLOSED_KEY) ?? '{}') as unknown
    if (v && typeof v === 'object' && !Array.isArray(v)) all = v as Record<string, ClosedCanvas>
  } catch { /* start again */ }
  all[bot] = item
  // A few bots, never a long list.
  const keep = Object.entries(all).slice(-20)
  kv.set(CLOSED_KEY, JSON.stringify(Object.fromEntries(keep)))
}

export interface CanvasStore {
  get(bot: string): CanvasState | undefined
  /** A state from the host: kept if it is not older than the one held. */
  publish(bot: string, state: CanvasState): void
  visible(bot: string): boolean
  close(bot: string): void
  /** A canvas that is put away but not closed and not too old: the "Show canvas" bar is drawn (phone.ts reopenOffer). */
  closed(bot: string): boolean
  /** Something is held but not showing (closed, or old): the agent's menu can bring it back. */
  held(bot: string): boolean
  /** Bring a closed canvas back: the closed mark is cleared and, on a phone, the sheet opens at half. */
  reopen(bot: string): void
  /** The canvas rev at which the person chose Chat on a phone; 0 when they have not. */
  chatRev(bot: string): number
  /** Where the phone sheet rests (sheet.ts); undefined while nothing is shown. */
  sheet(bot: string): SheetMemo | undefined
  /** The person moved the sheet. */
  setSheet(bot: string, snap: Snap): void
  /** Chat, for the canvas as it is now. */
  showChat(bot: string): void
  /** The canvas again. */
  showCanvas(bot: string): void
  subscribe(fn: () => void): () => void
  /** Bumps whenever anything changed: what a React subscription reads. */
  version(): number
}

export function createCanvasStore(kv: KV = deviceKV, clock?: () => number): CanvasStore {
  const states = new Map<string, CanvasState>()
  const closed = new Map<string, ClosedCanvas>()
  const chat = new Map<string, number>()
  // Brought back on purpose (the menu or the bar): shows whatever its age, until closed again.
  const forced = new Set<string>()
  const sheets = new Map<string, SheetMemo>()
  const subs = new Set<() => void>()
  let n = 0
  const changed = () => { n++; for (const f of [...subs]) f() }
  const setMemo = (bot: string, m: SheetMemo | undefined) => { if (m) sheets.set(bot, m); else sheets.delete(bot) }
  // Without a clock (tests of the closing rules) age never counts.
  const how = (bot: string): Presence => {
    const s = states.get(bot)
    let c = closed.get(bot)
    if (c === undefined) { c = readClosed(kv, bot); closed.set(bot, c) }
    return presence({ held: !!s && s.kind !== 'none', dismissed: !shown(s, c), ts: s?.ts ?? '', now: clock ? clock() : 0, forced: forced.has(bot) && shown(s, c) })
  }
  const store: CanvasStore = {
    get: bot => states.get(bot),
    publish(bot, state) {
      const have = states.get(bot)
      // Same or older (an answer that crossed a newer frame): ignored. A host that started its count over (rev smaller, newer time) wins.
      if (have && state.rev === have.rev && state.ts === have.ts) return
      if (have && state.rev < have.rev && Date.parse(state.ts) <= Date.parse(have.ts)) return
      const was = store.visible(bot)
      states.set(bot, state)
      setMemo(bot, onPublish(sheets.get(bot), was, store.visible(bot), state.rev))
      changed()
    },
    visible: bot => how(bot) === 'open',
    closed: bot => how(bot) === 'bar',
    held(bot) {
      const s = states.get(bot)
      return !!s && s.kind !== 'none' && how(bot) !== 'open'
    },
    close(bot) {
      const s = states.get(bot)
      if (!s) return
      const item = { epoch: s.epoch, ts: s.ts, rev: s.rev }
      closed.set(bot, item)
      writeClosed(kv, bot, item)
      forced.delete(bot)
      sheets.delete(bot)
      changed()
    },
    reopen(bot) {
      const s = states.get(bot)
      if (!s || !store.held(bot)) return
      forced.add(bot)
      closed.set(bot, 0)
      writeClosed(kv, bot, 0)
      chat.delete(bot)
      sheets.set(bot, moved('half', s.rev))
      changed()
    },
    sheet: bot => sheets.get(bot),
    setSheet(bot, snap) {
      const s = states.get(bot)
      if (!s) return
      const have = sheets.get(bot)
      if (have && have.snap === snap && have.seen >= s.rev) return
      sheets.set(bot, moved(snap, s.rev))
      changed()
    },
    chatRev: bot => chat.get(bot) ?? 0,
    showChat(bot) {
      const s = states.get(bot)
      if (!s || chat.get(bot) === s.rev) return
      chat.set(bot, s.rev)
      changed()
    },
    showCanvas(bot) {
      if (!chat.get(bot)) return
      chat.delete(bot)
      changed()
    },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn) } },
    version: () => n,
  }
  return store
}

/** The page's one store. */
export const canvasStore = createCanvasStore(deviceKV, Date.now)
