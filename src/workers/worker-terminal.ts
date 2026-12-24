// The WORKER's end of the owner's terminal (docs/WORKERS.md#a-terminal-on-a-worker): one shell (or the
// live session of this computer's Steward), one connection out to the
// enrolled primary, and this computer's own say and limits. The order came over the signed command channel
// (worker-manage.ts authorizeWorkerCommand checked it); here it is checked that it may be followed, and followed once.
//
// The shell and the connection are handed in, so a test uses its own. Nothing typed or shown is logged or written down.

import type { StewardRefused } from '../host/view.ts'
import type { Shell, OpenShell } from './terminal-shell.ts'
import {
  type EndReason, isTerminalReply, kindOf, lastedWords, logSession, outlet, parseTerminalFrame, TERMINAL_LIMITS, TERMINAL_SECRET_HEADER, type TerminalKind, type TerminalLimits, terminalLinkPath, tokenBucket,
} from './terminal-rules.ts'
import type { TerminalOrder } from './terminal-relay.ts'
import type { PrimaryFile } from './worker-types.ts'
import { pinnedTls, signWorkerRequest } from './worker-trust.ts'
import { failureReason } from './worker-update-failure.ts'

/** The connection to the primary, once it is open. */
export interface TerminalLink {
  send(data: string | Uint8Array): void
  queued(): number
  close(): void
}
export type DialTerminal = (o: { session: string; secret: string; signal: AbortSignal; onMessage: (text: string) => void; onClose: () => void }) => Promise<TerminalLink>

export type TerminalRefused = 'terminal_off' | 'terminal_untrusted' | 'terminal_busy' | 'terminal_failed' | 'authorization_failed' | StewardRefused

export interface WorkerTerminal {
  open(order: TerminalOrder): Promise<{ ok: true } | { ok: false; error: TerminalRefused }>
  /** The one open now. */
  now(): { since: number; kind: TerminalKind } | null
  /** End it, and wait until its processes are gone. False when none was open. */
  end(why: EndReason): Promise<boolean>
}

export interface WorkerTerminalDeps {
  shell: OpenShell
  /** How to open this computer's own Steward, found now; or why not. Absent = there is none to open. */
  steward?: () => Promise<OpenShell | StewardRefused>
  dial: DialTerminal
  /** The user's home folder: where the shell starts. */
  userHome: string
  /** May it be open now? Asked before it opens, again just before the shell starts, and every tick: the switch here, and the enrolment. */
  allowed(order: Pick<TerminalOrder, 'trusted' | 'open'>): Promise<true | TerminalRefused | 'worker-stopped'>
  /** One line in this computer's own log. False = it could not be written. */
  audit(line: string): Promise<boolean>
  now?: () => number
  /** Call `fn` every so often (default 2 s); returns how to stop. A test calls it by hand. */
  every?: (fn: () => void) => () => void
  limits?: Partial<TerminalLimits>
}

const TICK_MS = 2000
const DIAL_MS = 10_000
const defaultEvery = (fn: () => void) => { const t = setInterval(fn, TICK_MS); return () => clearInterval(t) }

/** Why it could not be started, for this computer's own log: one line, secrets masked, and nothing of the order in it. */
function whyFailed(e: unknown, order: TerminalOrder): string {
  // Taken out before it is cut: half a secret would not be found.
  const said = (e instanceof Error ? e.message : String(e)).replaceAll(order.secret, '').replaceAll(order.session, logSession(order.session))
  const clean = failureReason(said.slice(0, 1000))
  return ` reason="${(clean ?? 'not known').replaceAll('"', "'")}"`
}

export function createWorkerTerminal(d: WorkerTerminalDeps): WorkerTerminal {
  const now = d.now ?? Date.now
  const limits: TerminalLimits = { ...TERMINAL_LIMITS, ...d.limits }
  /** Every session this run has seen: an order is followed once, whatever the primary says of it. */
  const seen = new Set<string>()
  let current: { since: number; kind: TerminalKind; end: (why: EndReason) => Promise<void>; ending: () => Promise<void> | null } | null = null

  const open: WorkerTerminal['open'] = async order => {
    if (seen.has(order.session)) return { ok: false, error: 'authorization_failed' }
    seen.add(order.session)
    // One that is on its way out (its processes are being ended) is waited for: opening another right after "End" is no second one.
    await current?.ending()
    if (current) return { ok: false, error: 'terminal_busy' }
    // Held from here on, before anything is waited for: a second order in the meantime is refused.
    const since = now()
    const ac = new AbortController()
    let link: TerminalLink | null = null
    let shell: Shell | null = null
    let stopTicks = () => {}
    let started = false
    let ending: Promise<void> | null = null
    /** Set when it could not be started. Only what this computer says before there is a shell, so nothing typed or shown. */
    let reason = ''
    const kind = kindOf(order)
    const line = `terminal kind=${kind} session=${logSession(order.session)}`
    // `ending` is set before any of it runs: closing the connection may call back into `end` at once.
    const end = (why: EndReason): Promise<void> => ending ??= Promise.resolve().then(async () => {
      ac.abort()
      stopTicks()
      try { link?.send(JSON.stringify({ t: 'bye', why })) } catch { /* gone */ }
      try { link?.close() } catch { /* gone */ }
      const left = await shell?.end().catch(() => -1) ?? 0
      if (started) await d.audit(`${line} status=ended by="${order.by}" after=${lastedWords(now() - since).replaceAll(' ', '')} why=${why}${left ? ` still_running=${left < 0 ? 'unknown' : left}` : ''}${why === 'failed' ? reason : ''}`)
      current = null
    })
    current = { since, kind, end, ending: () => ending }
    const refuse = async (error: TerminalRefused): Promise<{ ok: false; error: TerminalRefused }> => {
      await end('failed')
      if (!started) await d.audit(`${line} status=refused by="${order.by}" error=${error}${reason}`)
      return { ok: false, error }
    }
    const may = async (): Promise<true | TerminalRefused> => {
      const a = await d.allowed(order).catch(e => { reason = whyFailed(e, order); return 'terminal_failed' as const })
      if (a === 'worker-stopped') reason = whyFailed('the worker is paused or stopping', order)
      return a === 'worker-stopped' ? 'terminal_failed' : a
    }

    const first = await may()
    if (first !== true) return refuse(first)
    // Asked for a Steward, only a Steward is ever opened: with none to open it is refused, never a shell instead.
    const opener = kind === 'shell' ? d.shell : await (d.steward?.() ?? Promise.resolve('steward_none' as const)).catch(e => { reason = whyFailed(e, order); return 'terminal_failed' as const })
    if (typeof opener === 'string') return refuse(opener)
    // No line, no shell: a terminal nobody could later see was open is not opened.
    if (!await d.audit(`${line} status=started by="${order.by}"`)) return refuse('terminal_failed')
    started = true

    let heardAt = now(), keyAt = now(), beatAt = now()
    const room = tokenBucket(limits.inBurst, limits.inPerSec, now)
    try {
      link = await d.dial({
        session: order.session, secret: order.secret, signal: AbortSignal.any([ac.signal, AbortSignal.timeout(DIAL_MS)]),
        onClose: () => { void end('worker-lost') },
        onMessage: text => {
          heardAt = now()
          if (ending || text.length > limits.inFrame * 6) return
          const f = parseTerminalFrame(text)
          if (f?.t === 'end') void end(f.why)
          else if (f?.t === 'size') { if (room(limits.inLeast)) shell?.resize(f.cols, f.rows) }
          else if (f?.t === 'in' && f.d) {
            const bytes = Buffer.byteLength(f.d)
            if (bytes > limits.inFrame || !room(Math.max(bytes, limits.inLeast))) return
            if (!isTerminalReply(f.d)) keyAt = now()
            shell?.write(f.d)
          }
        },
      })
      const again = await may()
      if (again !== true) return refuse(again)
      if (ending) return refuse('terminal_failed')
      const l = link
      const out = outlet({ send: b => l.send(b), queued: () => l.queued(), limits, now })
      const s = await opener({ cols: order.cols, rows: order.rows, home: d.userHome, onOutput: b => { if (!ending) out.push(b) } })
      shell = s
      // Ended while the shell was starting: `end` has run without it.
      if (ending) { await s.end(); return { ok: false, error: 'terminal_failed' } }
      void s.exited.then(() => end('exit'), () => end('exit'))
      stopTicks = (d.every ?? defaultEvery)(() => {
        const t = now()
        if (t - keyAt >= limits.idleMs) return void end('idle')
        if (t - since >= limits.totalMs) return void end('total')
        if (t - heardAt >= limits.silentMs) return void end('worker-lost')
        if (t - beatAt >= limits.beatMs) { beatAt = t; l.send(JSON.stringify({ t: 'beat' })) }
        out.flush()
        void d.allowed(order).catch(() => 'terminal_off' as const).then(a => { if (a !== true) void end(a === 'worker-stopped' ? 'worker-stopped' : 'turned-off') })
      })
      return { ok: true }
    } catch (e) {
      reason = whyFailed(e, order)
      return refuse('terminal_failed')
    }
  }

  return {
    open,
    now: () => current && { since: current.since, kind: current.kind },
    end: async why => {
      if (!current) return false
      await current.end(why)
      return true
    },
  }
}

/** The worker's one outbound connection: the pinned certificate, this worker's token and signature as on its every call, and the order's secret. */
export function dialPrimary(primary: PrimaryFile, now: () => number = Date.now): DialTerminal {
  return ({ session, secret, signal, onMessage, onClose }) => new Promise((resolve, reject) => {
    const path = terminalLinkPath(session)
    const url = new URL(path, primary.url)
    if (url.protocol !== 'https:') throw new Error('the primary is not reached over https')
    url.protocol = 'wss:'
    const ws = new WebSocket(url.href, {
      headers: { authorization: `Bearer ${primary.token}`, ...signWorkerRequest(primary.privateKey, 'GET', path, '', now()), [TERMINAL_SECRET_HEADER]: secret },
      tls: pinnedTls(primary.cert, primary.pin),
    } as unknown as string[])
    ws.binaryType = 'arraybuffer'
    const stop = () => { reject(new Error('no connection to the primary in time')); ws.close() }
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    let opened = false
    let failure = ''
    ws.onopen = () => {
      opened = true
      signal.removeEventListener('abort', stop)
      resolve({ send: d => { if (ws.readyState === WebSocket.OPEN) ws.send(d) }, queued: () => ws.bufferedAmount, close: () => ws.close(1000) })
    }
    ws.onmessage = e => { if (typeof e.data === 'string') onMessage(e.data) }
    ws.onclose = e => { signal.removeEventListener('abort', stop); if (opened) onClose(); else reject(new Error(`the primary did not take the connection: ${failure || e.reason || `code ${e.code}`}`)) }
    ws.onerror = e => { failure = (e as ErrorEvent).message ?? '' /* onclose follows */ }
  })
}
