// Owner-only live view WebSocket (/ws/browser/<bot>): attaches CDP Page.startScreencast
// to the agent's running headless browser and relays JPEG frames + URL/title state.

import type { ServerWebSocket } from 'bun'
import type { AgentBrowserManager } from '../lib/browser/agent-browser.ts'
import {
  startScreencastSession,
  type CdpConnector,
  type ScreencastMeta,
  type ScreencastSession,
} from '../lib/browser/cdp-screencast.ts'

export interface BrowserSocketData {
  kind: 'browser'
  bot: string
  who: string
  ip: string | null
}

/** /ws/browser/<bot> → the bot name, or null. */
export function matchBrowserWs(pathname: string): string | null {
  const m = /^\/ws\/browser\/([^/]+)$/.exec(pathname)
  if (!m) return null
  try { return decodeURIComponent(m[1]!) } catch { return null }
}

export interface BrowserHubOpts {
  manager: AgentBrowserManager
  startScreencast?: typeof startScreencastSession
  connectCdp?: CdpConnector
  log?: (line: string) => void
}

interface BotRelay {
  session: ScreencastSession | null
  starting: boolean
  meta: ScreencastMeta
  lastFrame: Uint8Array | null
}

export type BrowserHub = ReturnType<typeof createBrowserHub>

export function createBrowserHub(opts: BrowserHubOpts) {
  const log = opts.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const startCast = opts.startScreencast ?? startScreencastSession
  const viewers = new Map<string, Set<ServerWebSocket<BrowserSocketData>>>()
  const relays = new Map<string, BotRelay>()

  const getRelay = (bot: string): BotRelay => {
    let r = relays.get(bot)
    if (!r) {
      r = { session: null, starting: false, meta: { url: '', title: '' }, lastFrame: null }
      relays.set(bot, r)
    }
    return r
  }

  const sendState = (ws: ServerWebSocket<BrowserSocketData>, running: boolean, meta: ScreencastMeta) => {
    try {
      ws.send(JSON.stringify({ t: 'state', running, url: meta.url, title: meta.title }))
    } catch { /* closing */ }
  }

  const broadcastState = (bot: string, running: boolean, meta: ScreencastMeta) => {
    const set = viewers.get(bot)
    if (!set) return
    for (const ws of set) sendState(ws, running, meta)
  }

  const broadcastFrame = (bot: string, frame: Uint8Array) => {
    const set = viewers.get(bot)
    if (!set) return
    for (const ws of set) {
      try { ws.sendBinary(frame) } catch { /* closing */ }
    }
  }

  const stopRelay = (bot: string) => {
    const r = relays.get(bot)
    if (!r) return
    const s = r.session
    r.session = null
    r.starting = false
    r.lastFrame = null
    r.meta = { url: '', title: '' }
    if (s) s.close()
  }

  const ensureRelay = async (bot: string, wsEndpoint: string) => {
    const r = getRelay(bot)
    if (r.session || r.starting) return
    const set = viewers.get(bot)
    if (!set || set.size === 0) return

    r.starting = true
    try {
      const session = await startCast({
        wsEndpoint,
        ...(opts.connectCdp ? { connect: opts.connectCdp } : {}),
        log,
        onFrame: bytes => {
          r.lastFrame = bytes
          opts.manager.touch(bot)
          broadcastFrame(bot, bytes)
        },
        onMeta: meta => {
          r.meta = meta
          broadcastState(bot, true, meta)
        },
        onClose: () => {
          if (r.session === session) r.session = null
        },
      })
      r.starting = false
      // Viewers may have all disconnected while CDP was connecting.
      if (!viewers.get(bot)?.size) {
        session.close()
        return
      }
      r.session = session
      r.meta = session.meta()
      broadcastState(bot, true, r.meta)
    } catch (err) {
      r.starting = false
      log(`daemon: BROWSER SCREENCAST ${bot} failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return {
    open(ws: ServerWebSocket<BrowserSocketData>) {
      const { bot } = ws.data
      let set = viewers.get(bot)
      if (!set) {
        set = new Set()
        viewers.set(bot, set)
      }
      set.add(ws)
      opts.manager.setViewerCount(bot, set.size)
      log(`daemon: BROWSER VIEW OPENED ${bot} for ${ws.data.who} from ${ws.data.ip ?? 'local'}`)

      const running = opts.manager.get(bot)
      const r = getRelay(bot)
      if (!running) {
        sendState(ws, false, { url: '', title: '' })
        return
      }
      sendState(ws, true, r.meta)
      if (r.lastFrame) {
        try { ws.sendBinary(r.lastFrame) } catch { /* closing */ }
      }
      void ensureRelay(bot, running.wsEndpoint)
    },

    message(ws: ServerWebSocket<BrowserSocketData>, msg: string | Buffer) {
      if (typeof msg !== 'string' || msg.length > 4096) return
      let m: { t?: unknown; width?: unknown; height?: unknown }
      try { m = JSON.parse(msg) as typeof m } catch { return }
      if (m.t === 'size' && typeof m.width === 'number' && typeof m.height === 'number') {
        const s = relays.get(ws.data.bot)?.session
        if (s) void s.resize(m.width, m.height)
      }
    },

    close(ws: ServerWebSocket<BrowserSocketData>) {
      const { bot } = ws.data
      const set = viewers.get(bot)
      if (!set || !set.delete(ws)) return
      opts.manager.setViewerCount(bot, set.size)
      if (set.size === 0) {
        viewers.delete(bot)
        stopRelay(bot)
      }
      log(`daemon: BROWSER VIEW CLOSED ${bot} for ${ws.data.who}`)
    },

    onBrowserStart(bot: string, wsEndpoint: string) {
      const set = viewers.get(bot)
      if (!set || set.size === 0) return
      broadcastState(bot, true, { url: '', title: '' })
      void ensureRelay(bot, wsEndpoint)
    },

    onBrowserStop(bot: string) {
      stopRelay(bot)
      broadcastState(bot, false, { url: '', title: '' })
    },

    status(bot: string): { running: boolean; url: string; title: string } {
      const running = opts.manager.get(bot)
      if (!running) return { running: false, url: '', title: '' }
      const r = relays.get(bot)
      return { running: true, url: r?.meta.url ?? '', title: r?.meta.title ?? '' }
    },

    get viewerCount(): number {
      let n = 0
      for (const s of viewers.values()) n += s.size
      return n
    },
  }
}
