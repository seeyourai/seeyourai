// A phone call with a bot, /ws/call/<bot> (lib/call/session.ts does the call; this is the
// socket and the thread file). Behind the same guard and gate as /ws/chat.
//
//   phone → daemon   binary: PCM s16le, 16 kHz, mono, any size
//                    {"type":"playback","on":true|false}   it started / finished playing
//                    {"type":"hangup"}
//   daemon → phone   {"type":"call","thread","bot"} once, then {"type":"state","state"}
//                    {"type":"answered"}  the bot picked up
//                    {"type":"heard","text"} / {"type":"said","text"}, a WAV per spoken piece
//                    {"type":"stop"}  stop playing now (talked over)
//                    {"type":"end","reason"}  then the socket closes
//
// Each call is a web chat thread of its own, `call-<yyyymmdd-hhmmss>-<hex>`, so it is in the
// bot's history like any conversation; its lines carry mode "call" and the bot hangs up with
// reply { end_call: true }.

import { watch, type FSWatcher } from 'node:fs'
import { randomBytes } from 'node:crypto'
import type { ServerWebSocket } from 'bun'
import { appendMessage, defaultHome, readThread, threadPath } from './chat.ts'
import { createCallSession, type CallDeps, type CallSession } from '../lib/call/session.ts'
import type { VoiceService } from '../lib/voice/voice.ts'

export interface CallSocketData {
  kind: 'call' // the daemon's one websocket handler dispatches on this
  bot: string
  thread: string
  home: string
  /** The other seeyourai host the caller came through, when the gate knows. */
  fromHost?: string
  session?: CallSession
  watcher?: FSWatcher
  timer?: ReturnType<typeof setInterval>
}

/** /ws/call/<bot> → the bot, or null if it is not one. */
export function matchCallWs(pathname: string): { bot: string } | null {
  const m = pathname.match(/^\/ws\/call\/([^/]+)$/)
  if (!m) return null
  try { return { bot: decodeURIComponent(m[1]!) } } catch { return null }
}

/** A new call's thread id. */
export function callThreadId(at = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const day = `${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}`
  const time = `${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}`
  return `call-${day}-${time}-${randomBytes(2).toString('hex')}`
}

export function makeCallSocketData(bot: string, home?: string, fromHost?: string): CallSocketData {
  return { kind: 'call', bot, thread: callThreadId(), home: defaultHome(home), ...(fromHost ? { fromHost } : {}) }
}

export interface CallSocketOptions {
  log?: (line: string) => void
  /** Overrides for tests: ring time, the clock and timers, turn tuning. */
  session?: Partial<Pick<CallDeps, 'ringMs' | 'maxCallMs' | 'turns' | 'now' | 'setTimeout' | 'clearTimeout'>>
  /** fs.watch can miss a write: the thread is also re-read this often. */
  pollMs?: number
}

export function callWebSocketHandler(voice: Pick<VoiceService, 'transcribe' | 'render'>, opts: CallSocketOptions = {}) {
  const live = new Set<CallSession>()
  return {
    /** Calls on now (the daemon's memory budget is per call). */
    get calls(): number { return live.size },

    async open(ws: ServerWebSocket<CallSocketData>) {
      const d = ws.data
      const session = createCallSession({
        bot: d.bot,
        thread: d.thread,
        voice,
        post: text => appendMessage(d.home, d.bot, d.thread, 'in', text, d.fromHost, 'call'),
        read: () => readThread(d.home, d.bot, d.thread, 0),
        send: f => { ws.send(f) },
        close: () => ws.close(1000, 'call ended'),
        now: () => Date.now(),
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: t => clearTimeout(t as ReturnType<typeof setTimeout>),
        log: opts.log,
        ...opts.session,
      })
      d.session = session
      live.add(session)
      await session.start() // writes the thread's first line, so there is a file to watch
      if (session.state === 'ended') return
      try { d.watcher = watch(threadPath(d.home, d.bot, d.thread), () => void session.changed()) } catch { /* the poll covers it */ }
      d.timer = setInterval(() => void session.changed(), opts.pollMs ?? 1000)
    },

    message(ws: ServerWebSocket<CallSocketData>, message: string | Buffer) {
      const s = ws.data.session
      if (!s) return
      if (typeof message !== 'string') return s.audio(new Uint8Array(message.buffer, message.byteOffset, message.byteLength))
      let m: { type?: unknown; on?: unknown }
      try { m = JSON.parse(message) } catch { return }
      if (m.type === 'playback') s.playback(m.on === true)
      else if (m.type === 'hangup') s.hangup()
    },

    close(ws: ServerWebSocket<CallSocketData>) {
      const d = ws.data
      d.watcher?.close()
      if (d.timer) clearInterval(d.timer)
      if (d.session) {
        d.session.hangup() // a dropped connection is a hang-up (nothing if it already ended)
        live.delete(d.session)
      }
    },
  }
}
