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
// Lines of the shared thread (THREAD) that arrive while the page is showing count as seen on
// this device (chat-seen.ts): the Home list's unread count. In the Android app, the bot whose
// shared thread is open gets no message notification while the app is on screen (notify-row.ts).

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, chatSocketUrl, type ChatLine } from './api.ts'
import type { ReactionSummary } from '../lib/channels/chat-reactions.ts'
import { isMessageLine, withReactions } from '../lib/channels/chat-reactions.ts'
import { THREAD } from '../../packages/talk-sdk/src/browser/conversation.ts'
import { deviceKV, markSeen } from './chat-seen.ts'
import { tellAppViewing } from './notify-row.ts'
import { canvasStore } from './canvas/store.ts'
import type { CanvasState } from '../lib/channels/canvas.ts'

/** A line we will draw: a message with an id and text. */
const isLine = (m: unknown): m is ChatLine =>
  isMessageLine(m) && typeof (m as ChatLine).id === 'string' && !!(m as ChatLine).id && typeof (m as ChatLine).text === 'string'

export function useChatThread(
  bot: string | null,
  thread: string,
  ensure = true,
): {
  lines: ChatLine[]; live: boolean; error: string | null; refresh: () => void
  /** Show a message's reactions now (e.g. from a react POST's answer), before the socket says so. */
  setReactions: (id: string, reactions: ReactionSummary[]) => void
} {
  const [lines, setLines] = useState<ChatLine[]>([])
  const [live, setLive] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refreshRef = useRef<() => void>(() => {})
  const reactRef = useRef<(id: string, reactions: ReactionSummary[]) => void>(() => {})

  useEffect(() => {
    setLines([]); setLive(false); setError(null)
    if (!bot) return
    let closed = false
    let ws: WebSocket | null = null
    let backoff = 1000
    let reconnect: ReturnType<typeof setTimeout> | null = null
    const seen = new Set<string>()
    // The newest line held, marked seen whenever the page is in view.
    let newest = ''
    const markRead = () => { if (thread === THREAD && newest && !document.hidden) markSeen(deviceKV, bot, newest) }

    const ingest = (msgs: ChatLine[]) => {
      if (closed) return
      const good = msgs.filter(isLine)
      const fresh = good.filter(m => !seen.has(m.id))
      // Lines already held: their reactions may have moved since.
      const known = new Map<string, ReactionSummary[] | undefined>()
      for (const m of good) if (seen.has(m.id)) known.set(m.id, m.reactions)
      for (const m of fresh) seen.add(m.id)
      for (const m of fresh) if (Date.parse(m.ts) > Date.parse(newest || '0')) newest = m.ts
      if (fresh.length) markRead()
      if (!fresh.length && !known.size) return
      setLines(prev => {
        const updated = known.size ? withReactions(prev, known) : prev
        return fresh.length ? [...updated, ...fresh] : updated
      })
    }
    reactRef.current = (id, reactions) => {
      if (!closed) setLines(prev => withReactions(prev, new Map([[id, reactions]])))
    }

    const connect = () => {
      if (closed) return
      try { ws = new WebSocket(chatSocketUrl(bot, thread)) } catch { return void scheduleReconnect() }
      ws.onopen = () => { backoff = 1000; setLive(true); setError(null) }
      ws.onmessage = ev => {
        try {
          const p = JSON.parse(String(ev.data)) as { type?: string; message?: ChatLine; id?: string; reactions?: ReactionSummary[]; canvas?: CanvasState }
          if (p.type === 'message' && p.message) ingest([p.message])
          else if (p.type === 'canvas' && p.canvas) canvasStore.publish(bot, p.canvas) // the agent canvas rides this socket
          else if (p.type === 'reactions' && typeof p.id === 'string') {
            const id = p.id
            const rs = Array.isArray(p.reactions) ? p.reactions : []
            setLines(prev => withReactions(prev, new Map([[id, rs]])))
          }
        } catch { /* not ours — the poll is the backstop */ }
      }
      ws.onclose = () => { setLive(false); ws = null; scheduleReconnect() }
    }
    const scheduleReconnect = () => {
      if (closed) return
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

    const fetchAll = () => {
      api.chatThread(bot, thread).then(d => ingest(d.messages ?? [])).catch(() => { /* the next poll tries again */ })
    }
    refreshRef.current = () => { if (!closed) fetchAll() }
    const poll = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) return
      fetchAll()
    }, 4000)
    const onVisible = () => { if (!document.hidden) { markRead(); fetchAll() } }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      closed = true
      refreshRef.current = () => {}
      reactRef.current = () => {}
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(poll)
      if (reconnect) clearTimeout(reconnect)
      if (ws) { ws.onclose = null; ws.close() }
    }
  }, [bot, thread, ensure])

  useEffect(() => {
    if (!bot || thread !== THREAD) return
    tellAppViewing(bot)
    return () => tellAppViewing(null)
  }, [bot, thread])

  const refresh = useCallback(() => refreshRef.current(), [])
  const setReactions = useCallback((id: string, reactions: ReactionSummary[]) => reactRef.current(id, reactions), [])
  return { lines, live, error, refresh, setReactions }
}
