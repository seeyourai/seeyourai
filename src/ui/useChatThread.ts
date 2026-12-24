// One web-chat thread, live, shared by the /talk page and its chat view. The socket replays the
// history, then each line; lines are kept in THREAD ORDER, deduped by id. While it is down, a
// slow poll takes over.
//
// refresh() re-reads the thread over HTTP, after our own send and when the page becomes visible
// again: on Android the photo picker backgrounds the page, and the socket comes back "OPEN" but
// dead, which also switches the poll off.
//
// A reaction adds no line: the socket sends { type: 'reactions', id, reactions }. Only
// well-formed MESSAGES are kept, so a raw reaction line never becomes a bubble.
//
// Only the newest lines are read at first (the socket replays FIRST_LOOK of them); loadEarlier()
// reads the page before the oldest line held and puts it in front. `more` says whether older lines
// exist ('unknown' until the first look comes back). `seenAt` is when this device last saw the
// shared thread, taken as the page opened (before this page marks it seen): where the "New
// messages" line goes.
//
// Lines of the shared thread (THREAD) that arrive while the page is showing count as seen on
// this device (chat-seen.ts): the Home list's unread count. Once someone is there to see them (read-report.ts) the server
// hears it too, and their notifications go on this person's other devices. In the Android app, the bot whose
// shared thread is open gets no message notification while the app is on screen (notify-row.ts).

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, chatSocketUrl, type ChatLine } from './api.ts'
import { type ChatReceipt, cleanReceipt, FIRST_LOOK, isMessageLine, PAGE_DEFAULT, PAGE_MAX, type ReactionSummary, withEdits, withoutDeleted, withReactions, withReceipts } from '../chat/view.ts'
import { THREAD } from '../../packages/talk-sdk/src/browser/conversation.ts'
import { cloneKey, deviceKV, markSeen, readSeen } from './chat-seen.ts'
import { moreAfterLook, moreAfterPage, prependPage, type MoreState } from './chat-history.ts'
import { reachHit, REACH_MAX_PAGES } from './chat-search.ts'
import { readReport } from './useReadReport.ts'
import { tellAppViewing } from './notify-row.ts'
import { canvasStore } from './canvas/store.ts'
import { requestCanvasView } from './canvas/navigation.ts'
import type { CanvasState } from '../canvas/index.ts'
import { onResume } from './resume.ts'
import { freshLines, gapAction, mergeFresh, pollDue, readGate, socketWanted } from './page-heal.ts'

/** A line we will draw: a message with an id and text. */
const isLine = (m: unknown): m is ChatLine =>
  isMessageLine(m) && typeof (m as ChatLine).id === 'string' && !!(m as ChatLine).id && typeof (m as ChatLine).text === 'string'

export function useChatThread(
  bot: string | null,
  thread: string,
  ensure = true,
  /** `report: false`: the page shows only some of the thread, so nothing of it is told as read. */
  { inCall = false, viewing = true, report = true }: { inCall?: boolean; viewing?: boolean; report?: boolean } = {},
): {
  lines: ChatLine[]; live: boolean; error: string | null; refresh: () => void
  /** Show a message's reactions now (e.g. from a react POST's answer), before the socket says so. */
  setReactions: (id: string, reactions: ReactionSummary[]) => void
  more: MoreState
  loadingEarlier: boolean
  earlierFailed: boolean
  /** Read the page before the oldest line held. Resolves once it is in `lines`. */
  loadEarlier: () => Promise<void>
  /** Read older pages (200 at a time) until the line `id` is held. True when it is held; false when it could not be reached. */
  loadUntil: (id: string) => Promise<boolean>
  seenAt: string | undefined
} {
  const [lines, setLines] = useState<ChatLine[]>([])
  const [live, setLive] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const viewingRef = useRef(viewing)
  viewingRef.current = viewing
  const markReadRef = useRef<() => void>(() => {})
  const refreshRef = useRef<() => void>(() => {})
  const reactRef = useRef<(id: string, reactions: ReactionSummary[]) => void>(() => {})
  const [more, setMore] = useState<MoreState>('unknown')
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [earlierFailed, setEarlierFailed] = useState(false)
  const [seenAt, setSeenAt] = useState<string | undefined>(undefined)
  const earlierRef = useRef<(limit?: number) => Promise<void>>(async () => {})
  const untilRef = useRef<(id: string) => Promise<boolean>>(async () => false)

  // Give the call its own connection lifetime so End closes it even if Talk stays open.
  useEffect(() => {
    setLines([]); setLive(false); setError(null); setMore('unknown'); setLoadingEarlier(false); setEarlierFailed(false)
    setSeenAt(bot && thread === THREAD ? readSeen(deviceKV)[bot] : undefined)
    if (!bot) return
    let closed = false
    let ws: WebSocket | null = null
    let backoff = 1000
    let reopened = false
    let lastReadAt = 0
    let reconnect: ReturnType<typeof setTimeout> | null = null
    const seen = new Set<string>()
    let held: ChatLine[] = []
    let looked = false // the first look at the thread has come back
    let paging = false
    let pageCursor: { id: string; cursor: string } | null = null // the cursor a page answered with, and the line it is for (that page's oldest)
    let start = false // the first line of the thread is held
    // The newest line held, marked seen whenever the page is in view.
    let newest = ''
    let newestId = ''
    const markRead = () => {
      if (!viewingRef.current || !newest || document.hidden) return
      markSeen(deviceKV, thread === THREAD ? bot : cloneKey(bot, thread), newest)
      // An agent on another computer: its notifications are that computer's.
      if (report && !bot.includes('@')) readReport().saw({ bot, thread, id: newestId, ts: newest })
    }
    markReadRef.current = markRead

    const ingest = (msgs: ChatLine[], deletedInLook?: ReadonlySet<string>) => {
      if (closed) return
      const good = msgs.filter(isLine).map(m => (m.receipt === undefined ? m : { ...m, receipt: cleanReceipt(m.receipt) }))
      const fresh = freshLines(good, seen)
      // Lines already held: their reactions, receipts, or edited text may have moved since.
      const known = new Map<string, ReactionSummary[] | undefined>()
      const knownReceipts = new Map<string, ChatReceipt | undefined>()
      const knownEdits = new Map<string, { text: string; edited?: string }>()
      for (const m of good) if (seen.has(m.id)) {
        known.set(m.id, m.reactions)
        knownReceipts.set(m.id, m.receipt)
        knownEdits.set(m.id, { text: m.text, edited: m.edited })
      }
      for (const m of fresh) seen.add(m.id)
      for (const m of fresh) if (Date.parse(m.ts) >= Date.parse(newest || '0')) { newest = m.ts; newestId = m.id }
      if (fresh.length) markRead()
      if (!fresh.length && !known.size && !deletedInLook?.size) return
      setLines(prev => {
        let updated = known.size ? withEdits(withReceipts(withReactions(prev, known), knownReceipts), knownEdits) : prev
        if (deletedInLook?.size) updated = withoutDeleted(updated, deletedInLook)
        held = fresh.length ? mergeFresh(updated, fresh) : updated
        return held
      })
    }
    earlierRef.current = async (limit = PAGE_DEFAULT) => {
      if (closed || paging || !held.length) return
      paging = true
      setLoadingEarlier(true); setEarlierFailed(false)
      try {
        // The cursor of the last page answers for the oldest line held while it still is that line.
        const d = await api.chatThread(bot, thread, { before: held[0]!.id, limit, ...(pageCursor && pageCursor.id === held[0]!.id ? { cursor: pageCursor.cursor } : {}) })
        if (closed) return
        const page = (d.messages ?? []).filter(isLine)
        pageCursor = d.cursor && page[0] ? { id: page[0].id, cursor: d.cursor } : null
        const r = prependPage(held, page)
        for (const m of page) seen.add(m.id)
        held = r.lines
        setLines(held)
        const state = moreAfterPage(d.hasMore, r.fresh)
        start = state === 'start'
        setMore(state)
      } catch {
        if (!closed) setEarlierFailed(true)
      } finally {
        paging = false
        if (!closed) setLoadingEarlier(false)
      }
    }
    untilRef.current = async id => {
      for (let i = 0; i <= REACH_MAX_PAGES && !closed; i++) {
        const r = reachHit(held.map(l => l.id), id, start)
        if (r !== 'load') return r === 'here'
        while (paging && !closed) await new Promise(res => setTimeout(res, 50))
        const before = held.length
        await earlierRef.current(PAGE_MAX)
        if (held.length === before && !start) return false // the page failed
      }
      return false
    }
    reactRef.current = (id, reactions) => {
      if (!closed) setLines(prev => (held = withReactions(prev, new Map([[id, reactions]]))))
    }

    // Hidden (and not in a call): no socket, no reconnects, no polls. Shown again: onVisible reads and reconnects.
    const parked = () => !socketWanted({ hidden: typeof document !== 'undefined' && document.hidden, inCall })
    const connect = () => {
      if (closed || parked()) return
      try { ws = new WebSocket(chatSocketUrl(bot, thread, held.length ? held[held.length - 1]!.id : undefined)) } catch { return void scheduleReconnect() }
      ws.onopen = () => {
        backoff = 1000; setLive(true); setError(null)
        // Read the thread again on every reconnect: the socket replays only what came after the newest line
        // held, and this also covers a line the daemon wrote while it was restarting.
        if (reopened) fetchAll()
        reopened = true
      }
      ws.onmessage = ev => {
        if (closed) return
        try {
          const p = JSON.parse(String(ev.data)) as { type?: string; message?: ChatLine; id?: string; text?: string; edited?: string; reactions?: ReactionSummary[]; receipt?: unknown; canvas?: CanvasState; openView?: unknown }
          if (p.type === 'message' && p.message) ingest([p.message])
          else if (p.type === 'canvas' && p.canvas) {
            canvasStore.publish(bot, p.canvas)
            requestCanvasView(bot, p.openView)
          }
          else if (p.type === 'receipt' && typeof p.id === 'string') {
            const id = p.id
            setLines(prev => (held = withReceipts(prev, new Map([[id, cleanReceipt(p.receipt)]]))))
          } else if (p.type === 'reactions' && typeof p.id === 'string') {
            const id = p.id
            const rs = Array.isArray(p.reactions) ? p.reactions : []
            setLines(prev => (held = withReactions(prev, new Map([[id, rs]]))))
          } else if (p.type === 'edit' && typeof p.id === 'string' && typeof p.text === 'string') {
            const id = p.id
            const text = p.text
            const edited = typeof p.edited === 'string' ? p.edited : undefined
            setLines(prev => (held = withEdits(prev, new Map([[id, { text, edited }]]))))
          } else if (p.type === 'delete' && typeof p.id === 'string') {
            const id = p.id
            seen.delete(id)
            setLines(prev => (held = withoutDeleted(prev, new Set([id]))))
          }
        } catch { /* not ours — the poll is the backstop */ }
      }
      ws.onclose = () => { setLive(false); ws = null; scheduleReconnect() }
    }
    const scheduleReconnect = () => {
      if (closed || parked()) return
      reconnect = setTimeout(connect, backoff)
      backoff = Math.min(backoff * 2, 30_000)
    }

    // Creating the thread is idempotent (it only touches the file); doing it
    // first means the socket's file watch has something to watch.
    if (ensure) {
      api.chatEnsureThread(bot, thread)
        .catch(e => { if (!closed) setError(e instanceof Error ? e.message : String(e)) })
        .finally(connect)
    } else connect()

    const gate = readGate()
    const fetchAll = () => {
      if (!gate.begin(Date.now())) return // the last read is still waiting: not asked again behind itself
      lastReadAt = Date.now()
      api.chatThread(bot, thread, { limit: FIRST_LOOK })
        .then(d => {
          const got = d.messages ?? []
          // A full look that meets nothing held: more came in than a look holds, so what is held is cut
          // off from it. Start again from the look rather than leave a hole.
          if (gapAction({ heldCount: held.length, readIds: got.map(m => m.id), seen, readSize: FIRST_LOOK }) === 'restart') {
            seen.clear(); held = []; looked = false; setLines([]); setMore('unknown')
          }
          // Any held message within the fetched tail window that disappeared was deleted.
          const gotIds = new Set(got.map(m => m.id))
          const oldestGotIdx = got.length ? held.findIndex(m => gotIds.has(m.id)) : -1
          const deletedInLook = new Set<string>()
          if (oldestGotIdx >= 0) {
            for (let i = oldestGotIdx; i < held.length; i++) {
              const id = held[i]!.id
              if (!gotIds.has(id)) { deletedInLook.add(id); seen.delete(id) }
            }
          }
          setError(null) // a read worked: whatever failed before is over
          ingest(got, deletedInLook)
          if (!looked && !closed) { looked = true; if (!paging) { const st = moreAfterLook(d.hasMore, (d.messages ?? []).length, FIRST_LOOK); start = start || st === 'start'; setMore(m => (m === 'unknown' ? st : m)) } }
        })
        .catch(() => { /* the next poll tries again */ })
        .finally(() => gate.end())
    }
    refreshRef.current = () => { if (!closed) fetchAll() }
    fetchAll() // the first look: it also says whether there is more before it
    // Down: read every few seconds. "Open": still read now and then, since a socket can be open and dead
    // (the daemon restarted, or the phone suspended the tab) and never say so.
    const poll = setInterval(() => {
      if (!parked() && pollDue({ open: !!ws && ws.readyState === WebSocket.OPEN, lastReadAt, now: Date.now() })) fetchAll()
    }, 4000)
    // A tab that comes back, or a network that returns: read the thread, and do not wait out the backoff.
    const wake = (renew = false) => {
      fetchAll()
      if (ws && renew) ws.close() // onclose reconnects at once (the network came back: the old socket is not to be trusted)
      else if (!ws) {
        if (reconnect) { clearTimeout(reconnect); reconnect = null }
        backoff = 1000
        connect()
      }
    }
    const onBack = () => wake(true)
    const onVisible = () => {
      if (!parked()) {
        if (!document.hidden) { markRead(); wake() }
        return
      }
      if (reconnect) { clearTimeout(reconnect); reconnect = null }
      if (ws) { ws.onclose = null; ws.close(); ws = null; setLive(false) }
    }
    const offResume = onResume(() => { markRead(); wake(true) }) // the app came back to the front (resume.ts)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onBack)
    window.addEventListener('pageshow', onBack)

    return () => {
      closed = true
      readReport().left(bot, thread)
      markReadRef.current = () => {}
      refreshRef.current = () => {}
      reactRef.current = () => {}
      earlierRef.current = async () => {}
      offResume()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onBack)
      window.removeEventListener('pageshow', onBack)
      clearInterval(poll)
      if (reconnect) clearTimeout(reconnect)
      if (ws) { ws.onclose = null; ws.close() }
    }
  }, [bot, thread, ensure, inCall])

  useEffect(() => {
    if (!bot || !viewing) return
    markReadRef.current()
    tellAppViewing(bot, thread === THREAD ? undefined : thread)
    return () => { readReport().left(bot, thread); tellAppViewing(null) }
  }, [bot, thread, viewing])

  const refresh = useCallback(() => refreshRef.current(), [])
  const setReactions = useCallback((id: string, reactions: ReactionSummary[]) => reactRef.current(id, reactions), [])
  const loadEarlier = useCallback(() => earlierRef.current(), [])
  const loadUntil = useCallback((id: string) => untilRef.current(id), [])
  return { lines, live, error, refresh, setReactions, more, loadingEarlier, earlierFailed, loadEarlier, loadUntil, seenAt }
}
