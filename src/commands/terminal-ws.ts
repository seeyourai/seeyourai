// THE FULL TERMINAL: /ws/terminal/<bot> attaches the browser to that bot's tmux session, as
// `tmux attach` at the machine would, so a picker or a stuck prompt can be answered with real keys.
//
// The PTY is Bun's own (Bun.spawn `terminal`, POSIX only): no native addon. It runs a tmux
// CLIENT, `tmux attach-session -t =<session>`, and nothing else. Closing the tab, a dropped
// line, a revoked device or a stopped daemon only ends that client: tmux detaches it, and the
// bot's session goes on exactly as when a person closes their terminal window. Never `-d`
// (that would detach everyone else) and never kill-session.
//
// Who may open one is decided before the upgrade (daemon.ts: the gate, an Origin from our own
// page, then commands/terminal-access), and asked again by the daemon's socket sweep.
//
// Frames: browser → server, text JSON: {"t":"in","d":"<keys>"}, {"t":"size","cols":n,"rows":n} or
// {"t":"interactive","on":bool}. It opens VIEW ONLY: keys are dropped until the page sends
// interactive on (the person pressed "Start typing"), and again after interactive off.
// Server → browser: binary frames, the PTY's bytes as they come.

import type { ServerWebSocket, Subprocess } from 'bun'

export interface TerminalSocketData {
  kind: 'terminal'
  bot: string
  /** The tmux session to attach to, exact. */
  session: string
  cols: number
  rows: number
  /** The session handle that opened it (lib/access/device-requests sessionHandle), or null (sign-in off, this computer). */
  handle: string | null
  /** Who, for the log: a session's label and handle, or how they were let in. */
  who: string
  ip: string | null
  /** Keys go through only while true: the page's "Start typing". */
  interactive?: boolean
  /** True while the agent sleeps (commands/idle-sleep.ts): its pane is then the watchdog's, and keys are dropped. */
  asleep?: () => boolean
  proc?: Subprocess
  openedAt?: number
}

/** /ws/terminal/<bot> → the bot, or null. */
export function matchTerminalWs(pathname: string): string | null {
  const m = /^\/ws\/terminal\/([^/]+)$/.exec(pathname)
  if (!m) return null
  try { return decodeURIComponent(m[1]!) } catch { return null }
}

const clamp = (n: unknown, lo: number, hi: number, dflt: number) => {
  const v = Math.floor(Number(n))
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt
}
export const termSize = (cols: unknown, rows: unknown) => ({ cols: clamp(cols, 10, 500, 80), rows: clamp(rows, 4, 200, 24) })

/** The environment of the tmux client: ours, minus what would point it at another server or refuse to nest. */
export function clientEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'TMUX' && k !== 'TMUX_PANE') env[k] = v
  env.TERM = 'xterm-256color'
  // Under launchd there is often no locale; tmux then draws every non-ASCII character as "_".
  if (!/utf-?8/i.test(`${env.LC_ALL ?? ''}${env.LC_CTYPE ?? ''}${env.LANG ?? ''}`)) env.LANG = 'en_US.UTF-8'
  return env
}

/** `-u`: tmux treats the client as UTF-8 whatever the locale says. */
export const attachArgs = (session: string): string[] => ['tmux', '-u', 'attach-session', '-t', `=${session}`]

export type TerminalHub = ReturnType<typeof createTerminalHub>

export function createTerminalHub(o: { log?: (line: string) => void; now?: () => number } = {}) {
  const log = o.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const now = o.now ?? Date.now
  const open = new Set<ServerWebSocket<TerminalSocketData>>()

  const end = (ws: ServerWebSocket<TerminalSocketData>) => {
    const p = ws.data.proc
    ws.data.proc = undefined
    if (!p) return
    // Closing the PTY hangs the client up; the kill is for one that ignores that.
    try { p.terminal?.close() } catch { /* closed */ }
    try { p.kill('SIGTERM') } catch { /* gone */ }
  }

  return {
    open(ws: ServerWebSocket<TerminalSocketData>) {
      open.add(ws)
      const d = ws.data
      d.openedAt = now()
      log(`daemon: TERMINAL OPENED ${d.bot} for ${d.who} from ${d.ip ?? 'local'}`)
      try {
        d.proc = Bun.spawn(attachArgs(d.session), {
          env: clientEnv(),
          terminal: {
            cols: d.cols,
            rows: d.rows,
            name: 'xterm-256color',
            data: (_t, bytes) => { try { ws.sendBinary(bytes) } catch { /* closing */ } },
          },
        })
        void d.proc.exited.then(() => {
          if (!open.has(ws)) return
          try { ws.close(1000, 'the terminal ended') } catch { /* closed */ }
        })
      } catch (err) {
        log(`daemon: TERMINAL ${d.bot} could not start: ${err instanceof Error ? err.message : String(err)}`)
        try { ws.close(1011, 'could not start the terminal') } catch { /* closed */ }
      }
    },
    message(ws: ServerWebSocket<TerminalSocketData>, msg: string | Buffer) {
      const t = ws.data.proc?.terminal
      if (!t || typeof msg !== 'string' || msg.length > 64 * 1024) return
      let m: { t?: unknown; d?: unknown; on?: unknown; cols?: unknown; rows?: unknown }
      try { m = JSON.parse(msg) } catch { return }
      if (m.t === 'interactive') {
        const on = m.on === true
        if (on !== !!ws.data.interactive) log(`daemon: TERMINAL ${ws.data.bot} ${on ? 'TYPING ON' : 'VIEW ONLY'} for ${ws.data.who}`)
        ws.data.interactive = on
      } else if (m.t === 'in' && typeof m.d === 'string') {
        if (ws.data.interactive && !ws.data.asleep?.()) t.write(m.d)
      }
      else if (m.t === 'size') {
        const s = termSize(m.cols, m.rows)
        ws.data.cols = s.cols; ws.data.rows = s.rows
        t.resize(s.cols, s.rows)
      }
    },
    close(ws: ServerWebSocket<TerminalSocketData>) {
      if (!open.delete(ws)) return
      end(ws)
      const secs = Math.round((now() - (ws.data.openedAt ?? now())) / 1000)
      log(`daemon: TERMINAL CLOSED ${ws.data.bot} for ${ws.data.who} after ${secs}s`)
    },
    /** End every terminal this session opened. Returns how many. */
    closeHandle(handle: string, why: string): number {
      let n = 0
      for (const ws of [...open]) {
        if (ws.data.handle !== handle) continue
        n++
        try { ws.close(4403, why.slice(0, 100)) } catch { /* closed */ }
        // close() runs the handler only once the browser answers; the client goes now.
        end(ws)
      }
      return n
    },
    /** How many are open (tests, the log). */
    get size() { return open.size },
  }
}
