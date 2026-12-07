// The dashboard's live chat socket, /ws/chat/<bot>/<threadId>: the newest FIRST_LOOK messages on open,
// then each new message. Push-only; sends are HTTP POSTs that append to the thread file, which
// is watched here.
//
// A reaction (lib/channels/chat-reactions) is no message of its own: the socket sends
//   { type: 'reactions', id, reactions }
// for the message whose reactions changed.
//
// A receipt (lib/channels/chat-receipts: queued, reached the bot, picked up) is part of the message;
// when it changes on a message already sent, the socket sends { type: 'receipt', id, receipt }.
//
// The agent canvas (lib/channels/canvas.ts) rides the same socket: when the bot changes it, the
// socket sends { type: 'canvas', canvas } with the whole (small) state. Nothing is sent for a
// canvas that was never used; the page also reads GET /api/bot/<name>/canvas when it opens.

import { watch, type FSWatcher } from 'node:fs'
import { dirname } from 'node:path'
import type { ServerWebSocket } from 'bun'
import { defaultHome, readThread, threadPath, type ChatMessage } from './chat.ts'
import { FIRST_LOOK } from '../lib/channels/chat-page.ts'
import { reactionsSig } from '../lib/channels/chat-reactions.ts'
import { receiptSig, RECEIPTS_FILE } from '../lib/channels/chat-receipts.ts'
import { CANVAS_FILE } from '../lib/channels/canvas.ts'
import { canvasPath, loadCanvas } from './canvas.ts'

export interface ChatSocketData {
  kind: 'chat' // discriminant so the daemon's one websocket handler can dispatch
  bot: string
  thread: string
  home: string
  sent: number // messages already pushed to this client (dedupe offset)
  /** ?after=<id> on the socket's address: the newest message the page already holds, so a reconnect replays what came after it. */
  resumeAfter?: string
  /** Per message id, the reactions and receipt this client was last sent (sigOf). */
  reacted?: Map<string, string>
  /** The canvas's `rev` this client was last sent (0: nothing yet, which is also the empty canvas). */
  canvasRev?: number
  watcher?: FSWatcher
  canvasWatcher?: FSWatcher
  timer?: ReturnType<typeof setInterval>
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
/** What a client was last told of a message that can change after it is sent: its reactions, then its receipt. */
const sigOf = (m: ChatMessage): string => `${reactionsSig(m)}\u0001${receiptSig(m)}`

export function framesFor(msgs: readonly ChatMessage[], sent: number, reacted: Map<string, string>, replayFrom = 0): { frames: string[]; sent: number } {
  const frames: string[] = []
  if (msgs.length < sent) sent = msgs.length // file shrank/rotated — resync
  for (let i = 0; i < sent; i++) {
    const m = msgs[i]!
    const sig = sigOf(m)
    const was = reacted.get(m.id) ?? '\u0001'
    if (was !== sig) {
      reacted.set(m.id, sig)
      const [wasReactions, wasReceipt] = was.split('\u0001')
      if (wasReactions !== reactionsSig(m)) frames.push(JSON.stringify({ type: 'reactions', id: m.id, reactions: m.reactions ?? [] }))
      if (wasReceipt !== receiptSig(m)) frames.push(JSON.stringify({ type: 'receipt', id: m.id, receipt: m.receipt ?? null }))
    }
  }
  for (let i = sent; i < msgs.length; i++) {
    const m = msgs[i]!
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

export function chatWebSocketHandler() {
  async function pushCanvas(ws: ServerWebSocket<ChatSocketData>): Promise<void> {
    const d = ws.data
    const canvas = await loadCanvas(d.home, d.bot)
    if (canvas.rev === (d.canvasRev ?? 0)) return
    d.canvasRev = canvas.rev
    try {
      ws.send(JSON.stringify({ type: 'canvas', canvas }))
    } catch {
      // socket closing — ignore
    }
  }

  async function push(ws: ServerWebSocket<ChatSocketData>): Promise<void> {
    const d = ws.data
    await pushCanvas(ws)
    const msgs = await readThread(d.home, d.bot, d.thread, 0)
    d.reacted ??= new Map()
    // On open: the newest FIRST_LOOK, or, for a page that holds lines already, everything after its newest.
    const resumeAt = d.resumeAfter ? msgs.findIndex(m => m.id === d.resumeAfter) : -1
    const r = framesFor(msgs, d.sent, d.reacted, d.sent === 0 ? (resumeAt >= 0 ? resumeAt + 1 : msgs.length - FIRST_LOOK) : 0)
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
      ws.data.sent = 0
      ws.data.reacted = new Map()
      await push(ws) // the newest messages on connect
      try {
        ws.data.watcher = watch(threadPath(ws.data.home, ws.data.bot, ws.data.thread), () => void push(ws))
      } catch {
        // thread file may not exist yet (empty thread) — the poll below covers it
      }
      // The canvas is replaced by a rename, so watch the folder, and look only when its file moved.
      try {
        const dir = dirname(canvasPath(ws.data.home, ws.data.bot))
        ws.data.canvasWatcher = watch(dir, (_event, name) => {
          if (!name || name === CANVAS_FILE) void pushCanvas(ws)
          if (!name || name === RECEIPTS_FILE) void push(ws) // a receipt moved: the ticks
        })
      } catch {
        // no folder yet — the poll below covers it
      }
      // Fallback poll: fs.watch can miss events, and the watcher above is absent
      // until the file first exists.
      ws.data.timer = setInterval(() => void push(ws), 3000)
    },
    message() {
      // client -> server over WS is unused; sends go via POST …/send
    },
    close(ws: ServerWebSocket<ChatSocketData>) {
      ws.data.watcher?.close()
      ws.data.canvasWatcher?.close()
      if (ws.data.timer) clearInterval(ws.data.timer)
    },
  }
}

// Remote bots, /ws/chat/<bot>@<host>/<thread> (lib/channels/remote-bots): there is no file to watch, so
// the socket polls the peer's thread through the chat proxy. A peer that stops answering closes
// it after a few misses, so the page falls back to its own poll, which shows the error.

export interface RemoteChatSocketData {
  kind: 'remote-chat'
  bot: string
  host: string
  thread: string
  /** Per message id already pushed, its reactions and receipt as last sent (sigOf). */
  sent: Map<string, string>
  failures: number
  timer?: ReturnType<typeof setTimeout>
  closed?: boolean
}

export function makeRemoteChatSocketData(addr: { bot: string; host: string }, thread: string): RemoteChatSocketData {
  return { kind: 'remote-chat', bot: addr.bot, host: addr.host, thread, sent: new Map(), failures: 0 }
}

export function remoteChatWebSocketHandler(
  read: (addr: { bot: string; host: string }, thread: string) => Promise<import('./chat.ts').ChatMessage[]>,
  opts: { pollMs?: number; maxFailures?: number } = {},
) {
  const pollMs = opts.pollMs ?? 2500
  const maxFailures = opts.maxFailures ?? 3
  const tick = async (ws: ServerWebSocket<RemoteChatSocketData>): Promise<void> => {
    const d = ws.data
    if (d.closed) return
    try {
      const msgs = await read({ bot: d.bot, host: d.host }, d.thread)
      d.failures = 0
      for (const m of msgs) {
        if (!m?.id) continue
        const sig = sigOf(m)
        const was = d.sent.get(m.id)
        if (was === sig) continue
        d.sent.set(m.id, sig)
        const frames = was === undefined
          ? [{ type: 'message', message: m }]
          : [
              ...(was.split('\u0001')[0] !== reactionsSig(m) ? [{ type: 'reactions', id: m.id, reactions: m.reactions ?? [] }] : []),
              ...(was.split('\u0001')[1] !== receiptSig(m) ? [{ type: 'receipt', id: m.id, receipt: m.receipt ?? null }] : []),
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
