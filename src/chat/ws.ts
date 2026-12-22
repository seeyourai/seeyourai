// The dashboard's live chat socket, /ws/chat/<bot>/<threadId>: the newest FIRST_LOOK messages on open,
// then each new message. Push-only; sends are HTTP POSTs that append to the thread file, which
// is watched here.
//
// A reaction (chat/reactions) is no message of its own: the socket sends
//   { type: 'reactions', id, reactions }
// for the message whose reactions changed.
//
// A receipt (chat/receipts: queued, reached the bot, picked up) is part of the message;
// when it changes on a message already sent, the socket sends { type: 'receipt', id, receipt }.
//
// The agent canvas (canvas/canvas.ts) rides the same socket: when the bot changes it, the
// socket sends { type: 'canvas', canvas } with the whole (small) state and an optional openView
// for a live navigation request. The page also reads GET /api/bot/<name>/canvas when it opens.

import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ServerWebSocket } from 'bun'
import { chatDir, defaultHome, readThreadTail, threadPath, type ChatMessage } from './store.ts'
import { FIRST_LOOK, PAGE_MAX } from './page.ts'
import { reactionsSig } from './reactions.ts'
import { editSig } from './edits.ts'
import { receiptSig, RECEIPTS_FILE } from './receipts.ts'
import { CANVAS_FILE } from '../canvas/index.ts'
import { canvasPath, loadCanvas } from '../canvas/app.ts'
import { watchOffThread, type OffThreadHandle } from '../lib/core/off-thread-watch.ts'

export interface ChatSocketData {
  kind: 'chat' // discriminant so the daemon's one websocket handler can dispatch
  bot: string
  thread: string
  home: string
  sent: number // messages already pushed to this client (dedupe offset)
  /** ?after=<id> on the socket's address: the newest message the page already holds, so a reconnect replays what came after it. */
  resumeAfter?: string
  /** The session (access/device-requests sessionHandle) that opened it, so signing that device out closes it at once. */
  handle?: string | null
  /** Per message id, the reactions and receipt this client was last sent (sigOf). */
  reacted?: Map<string, string>
  /** Last canvas revision on this socket. Undefined until the initial snapshot. */
  canvasRev?: number
  canvasTs?: string
  navigationRev?: number
  watcher?: OffThreadHandle
  canvasWatcher?: OffThreadHandle
  timer?: ReturnType<typeof setInterval>
  /** Size and mtime of the thread and receipts files at the last push: unchanged = nothing new to send. */
  filesSig?: string
  canvasTimer?: ReturnType<typeof setInterval>
}

// Parse a /ws/chat/<bot>/<threadId> path → its parts, or null if it's not one.
export function matchChatWs(pathname: string): { bot: string; thread: string } | null {
  const m = pathname.match(/^\/ws\/chat\/([^/]+)\/([^/]+)$/)
  return m ? { bot: decodeURIComponent(m[1]!), thread: decodeURIComponent(m[2]!) } : null
}

export function makeChatSocketData(bot: string, thread: string, home?: string, resumeAfter?: string): ChatSocketData {
  return { kind: 'chat', bot, thread, home: defaultHome(home), sent: 0, reacted: new Map(), resumeAfter }
}

/** The frames for a fresh read of a thread, given what this client was sent: each new message,
 *  then a `reactions` frame for every OLD one whose reactions changed. Updates `reacted`.
 *  `replayFrom`: messages before this index are not sent (the history on open, see FIRST_LOOK). */
/** What a client was last told of a message that can change after it is sent: its reactions, its receipt, and its edited text. */
const sigOf = (m: ChatMessage): string => `${reactionsSig(m)}\u0001${receiptSig(m)}\u0001${editSig(m)}`

export function framesFor(msgs: readonly ChatMessage[], sent: number, reacted: Map<string, string>, replayFrom = 0): { frames: string[]; sent: number } {
  const frames: string[] = []
  const currentIds = new Set(msgs.map(m => m.id))
  const byId = reacted.size > 0
  if (byId) {
    for (const id of [...reacted.keys()]) {
      if (!currentIds.has(id)) {
        reacted.delete(id)
        frames.push(JSON.stringify({ type: 'delete', id }))
      }
    }
  }
  if (msgs.length < sent) sent = msgs.length // file shrank/rotated — resync
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]!
    if (byId ? reacted.has(m.id) : i < sent) {
      const sig = sigOf(m)
      const was = reacted.get(m.id) ?? `\u0001\u0001${editSig(m)}`
      if (was !== sig) {
        reacted.set(m.id, sig)
        const parts = was.split('\u0001')
        const wasReactions = parts[0] ?? ''
        const wasReceipt = parts[1] ?? ''
        const wasEdit = parts.slice(2).join('\u0001')
        if (wasReactions !== reactionsSig(m)) frames.push(JSON.stringify({ type: 'reactions', id: m.id, reactions: m.reactions ?? [] }))
        if (wasReceipt !== receiptSig(m)) frames.push(JSON.stringify({ type: 'receipt', id: m.id, receipt: m.receipt ?? null }))
        if (wasEdit !== editSig(m)) frames.push(JSON.stringify({ type: 'edit', id: m.id, text: m.text, ...(m.edited ? { edited: m.edited } : {}) }))
      }
      continue
    }
    // Older than the replay: the page asks for those in pages (GET …?before=); they count as sent.
    if (i < replayFrom) {
      reacted.set(m.id, sigOf(m))
      continue
    }
    reacted.set(m.id, sigOf(m))
    frames.push(JSON.stringify({ type: 'message', message: m }))
  }
  return { frames, sent: msgs.length }
}

/** A file's size and mtime, or '-' when it is not there. */
function fileSig(file: string): string {
  try {
    const st = statSync(file)
    return `${st.size}:${st.mtimeMs}`
  } catch {
    return '-'
  }
}

export function chatWebSocketHandler() {
  const live = new Set<ServerWebSocket<ChatSocketData>>()
  async function pushCanvas(ws: ServerWebSocket<ChatSocketData>): Promise<void> {
    const d = ws.data
    const canvas = await loadCanvas(d.home, d.bot)
    const previous = d.canvasRev
    const changed = previous === undefined || canvas.rev > previous || canvas.ts > (d.canvasTs ?? '')
    if (changed) {
      d.canvasRev = canvas.rev
      d.canvasTs = canvas.ts
    }
    // A main-view request is live only. A connection's initial snapshot never navigates.
    const navRev = canvas.navigation?.rev ?? 0
    // Any different count with a request is new: a lower one means canvas.json was recreated and counts again.
    const openView = d.navigationRev !== undefined && navRev > 0 && navRev !== d.navigationRev ? canvas.navigation?.view : undefined
    d.navigationRev = navRev
    if (!openView && (!changed || canvas.rev === 0)) return
    try {
      ws.send(JSON.stringify({ type: 'canvas', canvas, openView }))
    } catch {
      // socket closing — ignore
    }
  }

  async function push(ws: ServerWebSocket<ChatSocketData>): Promise<void> {
    const d = ws.data
    // The poll below runs every few seconds on every open chat, and a long thread is megabytes:
    // read it again only when the thread or the receipts file changed (every message, edit,
    // reaction and receipt is an append to one of them).
    const sig = `${fileSig(threadPath(d.home, d.bot, d.thread))}|${fileSig(join(chatDir(d.home, d.bot), RECEIPTS_FILE))}`
    if (d.sent > 0 && sig === d.filesSig) return
    d.filesSig = sig
    d.reacted ??= new Map()
    // Only the end of the thread is read: on open the newest FIRST_LOOK (and the page's newest, to
    // resume after it); later, from the oldest message this client was sent. That one is the first
    // key of `reacted` (a Map keeps the order ids were added, and they are added oldest first).
    const opening = d.sent === 0 && d.reacted.size === 0
    const oldest: string | undefined = opening ? undefined : d.reacted.keys().next().value
    const anchors = opening ? (d.resumeAfter ? [d.resumeAfter] : []) : (oldest ? [oldest] : [])
    let msgs = await readThreadTail(d.home, d.bot, d.thread, { newest: FIRST_LOOK, anchors })
    let replayFrom = 0
    if (opening) {
      // The newest FIRST_LOOK, or, for a page that holds lines already, everything after its newest.
      const resumeAt = d.resumeAfter ? msgs.findIndex(m => m.id === d.resumeAfter) : -1
      replayFrom = resumeAt >= 0 ? resumeAt + 1 : msgs.length - FIRST_LOOK
    } else if (oldest) {
      // What lies before the oldest one sent is the page's own history (it reads it in pages).
      // (Deleted since, it is not there: then from the oldest one sent that still is.)
      const reacted = d.reacted
      const at = msgs.findIndex(m => reacted.has(m.id))
      // None left (the thread was replaced): start over, as on open, after saying they are gone.
      if (at >= 0) msgs = msgs.slice(at)
      else replayFrom = msgs.length - FIRST_LOOK
    }
    const r = framesFor(msgs, d.sent, d.reacted, replayFrom)
    d.sent = r.sent
    for (const f of r.frames) {
      try {
        ws.send(f)
      } catch {
        // socket closing — ignore
      }
    }
  }

  return {
    async open(ws: ServerWebSocket<ChatSocketData>) {
      live.add(ws)
      ws.data.sent = 0
      ws.data.reacted = new Map()
      await pushCanvas(ws)
      await push(ws) // the newest messages on connect
      // Both watches run on a thread of their own (lib/core/off-thread-watch.ts): on macOS one
      // fs.watch call can wait seconds for fseventsd, and the whole dashboard with it. One that
      // cannot start (no thread file yet) never fires: the poll below covers it.
      ws.data.watcher = watchOffThread(threadPath(ws.data.home, ws.data.bot, ws.data.thread), () => void push(ws))
      // The canvas is replaced by a rename, so watch the folder, and look only when its file moved.
      ws.data.canvasWatcher = watchOffThread(dirname(canvasPath(ws.data.home, ws.data.bot)), name => {
        if (!name || name === CANVAS_FILE) void pushCanvas(ws)
        if (!name || name === RECEIPTS_FILE) void push(ws) // a receipt moved: the ticks
      })
      // Fallback poll: fs.watch can miss events, and the watcher above is absent
      // until the file first exists.
      ws.data.timer = setInterval(() => void push(ws), 3000)
      // Atomic replacements can miss directory notifications. Poll the small canvas
      // file separately so consecutive updates do not each wait for a thread poll.
      ws.data.canvasTimer = setInterval(() => void pushCanvas(ws), 1000)
    },
    message() {
      // client -> server over WS is unused; sends go via POST …/send
    },
    /** End every chat this session has open, now rather than at the next sweep. Returns how many. */
    closeHandle(handle: string, why: string): number {
      let n = 0
      for (const ws of [...live]) {
        if (ws.data.handle !== handle) continue
        n++
        try { ws.close(4401, why.slice(0, 100)) } catch { /* closed */ }
      }
      return n
    },
    close(ws: ServerWebSocket<ChatSocketData>) {
      live.delete(ws)
      ws.data.watcher?.close()
      ws.data.canvasWatcher?.close()
      if (ws.data.timer) clearInterval(ws.data.timer)
      if (ws.data.canvasTimer) clearInterval(ws.data.canvasTimer)
    },
  }
}

// Remote bots, /ws/chat/<bot>@<host>/<thread> (computers/peers): there is no file to watch, so
// the socket polls the peer's thread through the chat proxy. A peer that stops answering closes
// it after a few misses, so the page falls back to its own poll, which shows the error.

export interface RemoteChatSocketData {
  kind: 'remote-chat'
  bot: string
  host: string
  thread: string
  /** ?after=<id> on the socket's address: the newest message the page already holds, so a reconnect sends only what came after it. */
  resumeAfter?: string
  /** Per message id already pushed (or counted as sent: older than the look), its reactions and receipt as last sent (sigOf). Oldest first. */
  sent: Map<string, string>
  /** The opening look has been sent. */
  looked?: boolean
  failures: number
  /** This socket's own source, asked before the handler's; null from it: use the handler's (a worker's Steward, workers/steward-routes.ts). */
  read?: (limit?: number) => Promise<{ messages: ChatMessage[]; more: boolean } | null>
  timer?: ReturnType<typeof setTimeout>
  closed?: boolean
}

export function makeRemoteChatSocketData(addr: { bot: string; host: string }, thread: string, resumeAfter?: string): RemoteChatSocketData {
  return { kind: 'remote-chat', bot: addr.bot, host: addr.host, thread, sent: new Map(), failures: 0, ...(resumeAfter ? { resumeAfter } : {}) }
}

/** What the remote socket asks of the peer: the newest `limit` messages (the peer answers with its tail only). */
export type RemoteChatRead = (addr: { bot: string; host: string }, thread: string, opts?: { limit?: number }) => Promise<import('./store.ts').ChatMessage[] | { messages: import('./store.ts').ChatMessage[]; /** Older messages exist: one that is missing here may only be older, not deleted. */ more: boolean }>

export function remoteChatWebSocketHandler(
  read: RemoteChatRead,
  opts: { pollMs?: number; maxFailures?: number } = {},
) {
  const pollMs = opts.pollMs ?? 2500
  const maxFailures = opts.maxFailures ?? 3
  const tick = async (ws: ServerWebSocket<RemoteChatSocketData>): Promise<void> => {
    const d = ws.data
    if (d.closed) return
    try {
      // Like the local socket: on open the newest FIRST_LOOK (or what came after the page's newest, which
      // may need a longer tail to find); later only the tail, never the whole thread.
      const opening = !d.looked
      const limit = opening && d.resumeAfter ? PAGE_MAX : FIRST_LOOK
      const got = await d.read?.(limit) ?? await read({ bot: d.bot, host: d.host }, d.thread, { limit })
      d.failures = 0
      const all = Array.isArray(got) ? got : got.messages
      const msgs = all.filter(m => m?.id)
      let replayFrom = 0
      if (opening) {
        const resumeAt = d.resumeAfter ? msgs.findIndex(m => m.id === d.resumeAfter) : -1
        replayFrom = resumeAt >= 0 ? resumeAt + 1 : Math.max(0, msgs.length - FIRST_LOOK)
        d.looked = true
      }
      // A delete is only certain for what the tail read covers. `sent` is in thread order, so a sent id
      // before the oldest one this read still holds fell out of the tail (not read), and is not deleted.
      // Positions, not timestamps: two lines can share a time, or be out of time order.
      const full = !(!Array.isArray(got) && got.more) && msgs.length < (opening && d.resumeAfter ? PAGE_MAX : FIRST_LOOK)
      const currentIds = new Set(msgs.map(m => m.id))
      let inWindow = full
      for (const id of [...d.sent.keys()]) {
        if (currentIds.has(id)) { inWindow = true; continue }
        if (!inWindow) continue
        d.sent.delete(id)
        try { ws.send(JSON.stringify({ type: 'delete', id })) } catch { /* closing */ }
      }
      for (let i = 0; i < msgs.length; i++) {
        const m = msgs[i]!
        const sig = sigOf(m)
        const was = d.sent.get(m.id)
        if (was === sig) continue
        d.sent.set(m.id, sig)
        // Older than the look: the page reads those in pages (GET …?before=); they count as sent.
        if (was === undefined && i < replayFrom) continue
        const parts = was === undefined ? [] : was.split('\u0001')
        const frames = was === undefined
          ? [{ type: 'message', message: m }]
          : [
              ...(parts[0] !== reactionsSig(m) ? [{ type: 'reactions', id: m.id, reactions: m.reactions ?? [] }] : []),
              ...(parts[1] !== receiptSig(m) ? [{ type: 'receipt', id: m.id, receipt: m.receipt ?? null }] : []),
              ...(parts.slice(2).join('\u0001') !== editSig(m) ? [{ type: 'edit', id: m.id, text: m.text, ...(m.edited ? { edited: m.edited } : {}) }] : []),
            ]
        for (const frame of frames) try { ws.send(JSON.stringify(frame)) } catch { /* closing */ }
      }
    } catch {
      if (++d.failures >= maxFailures) {
        try { ws.close(1011, 'remote host not answering') } catch { /* already closed */ }
        return
      }
    }
    if (!d.closed) d.timer = setTimeout(() => void tick(ws), pollMs)
  }
  return {
    open(ws: ServerWebSocket<RemoteChatSocketData>) {
      void tick(ws)
    },
    message() {
      // unused, as for local chat
    },
    close(ws: ServerWebSocket<RemoteChatSocketData>) {
      ws.data.closed = true
      if (ws.data.timer) clearTimeout(ws.data.timer)
    },
  }
}
