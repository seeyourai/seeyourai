// The canvas as the page holds it: one state per bot, published by whatever learns of a change
// (the chat socket, ui/useChatThread.ts; or the first read when a pane opens) and read by the
// pane. Outside React on purpose, so the chat hook publishes with one line and does not know a pane
// exists, and so the rules below (what shows, what closing means) are tested without a DOM.
//
// SHOWING. A canvas is shown while it holds something and the person has not closed it since it
// last changed. Closing remembers the `rev` it closed (per bot, on this device); the bot
// changing anything raises `rev`, which shows it again.
//
// A PHONE shows one thing at a time: the canvas, or the conversation (phone.ts). Choosing Chat
// remembers the `rev` it was chosen at, for this visit only (not stored): the bot changing the
// canvas raises `rev` past it and the canvas is up again.

import { safeKV, type KV } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import type { CanvasState } from '../../lib/channels/canvas.ts'
import { moved, onPublish, type SheetMemo, type Snap } from './sheet.ts'

export const CLOSED_KEY = 'sya:canvas-closed'

export const deviceKV: KV = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))

export function shown(state: CanvasState | undefined, closedRev: number): boolean {
  return !!state && state.kind !== 'none' && state.rev > closedRev
}

export function readClosed(kv: KV, bot: string): number {
  try {
    const v = JSON.parse(kv.get(CLOSED_KEY) ?? '{}') as Record<string, unknown>
    const n = v?.[bot]
    return typeof n === 'number' && Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}

export function writeClosed(kv: KV, bot: string, rev: number): void {
  let all: Record<string, number> = {}
  try {
    const v = JSON.parse(kv.get(CLOSED_KEY) ?? '{}') as unknown
    if (v && typeof v === 'object' && !Array.isArray(v)) all = v as Record<string, number>
  } catch { /* start again */ }
  all[bot] = rev
  // A few bots, never a long list.
  const keep = Object.entries(all).slice(-20)
  kv.set(CLOSED_KEY, JSON.stringify(Object.fromEntries(keep)))
}

export interface CanvasStore {
  get(bot: string): CanvasState | undefined
  /** A state from the host: kept if it is not older than the one held. */
  publish(bot: string, state: CanvasState): void
  closedRev(bot: string): number
  close(bot: string): void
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

export function createCanvasStore(kv: KV = deviceKV): CanvasStore {
  const states = new Map<string, CanvasState>()
  const closed = new Map<string, number>()
  const chat = new Map<string, number>()
  const sheets = new Map<string, SheetMemo>()
  const subs = new Set<() => void>()
  let n = 0
  const changed = () => { n++; for (const f of [...subs]) f() }
  const setMemo = (bot: string, m: SheetMemo | undefined) => { if (m) sheets.set(bot, m); else sheets.delete(bot) }
  const store: CanvasStore = {
    get: bot => states.get(bot),
    publish(bot, state) {
      const have = states.get(bot)
      // Same or older (an answer that crossed a newer frame): ignored. A host that started its count over (rev smaller, newer time) wins.
      if (have && state.rev === have.rev && state.ts === have.ts) return
      if (have && state.rev < have.rev && Date.parse(state.ts) <= Date.parse(have.ts)) return
      const was = shown(have, store.closedRev(bot))
      states.set(bot, state)
      setMemo(bot, onPublish(sheets.get(bot), was, shown(state, store.closedRev(bot)), state.rev))
      changed()
    },
    closedRev(bot) {
      let c = closed.get(bot)
      if (c === undefined) { c = readClosed(kv, bot); closed.set(bot, c) }
      return c
    },
    close(bot) {
      const s = states.get(bot)
      if (!s) return
      closed.set(bot, s.rev)
      writeClosed(kv, bot, s.rev)
      sheets.delete(bot)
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
export const canvasStore = createCanvasStore()
