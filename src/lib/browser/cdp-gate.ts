// Loopback gate in front of an agent's Chrome DevTools socket.
//
// The daemon hands this address to the agent. The owner's screencast connects to Chrome
// directly, so taking over does not mute the picture or the owner's own input.
// While the owner has control, a command on a connection the agent already opened is
// answered here and is not forwarded. Events from Chrome are not forwarded either, so
// the agent does not see the page. A fetch or interception the agent had paused is
// continued, so the owner's page does not stall while those commands are refused.
//
// Events withheld during a takeover leave the agent without its target and session
// events (new tab, closed tab, detached session). When one of those was withheld, the
// agent's connection is closed at the first message after hand back, so its tools
// reconnect and read the browser afresh rather than failing with "session not found".
// A tab or frame that Chrome holds at start for a debugger (Target.setAutoAttach with
// waitForDebuggerOnStart) is released by the gate, so the owner's page does not freeze.
//
// The path carries a random per-start secret, so a program that only finds the port
// cannot connect. That is not authentication: the endpoint route hands the full address
// to any program on this computer, and so does anything that can read it from the agent.

import { randomUUID } from 'node:crypto'
import { OWNER_USING_BROWSER } from './controls.ts'

/** Target and session events the agent needs to keep its own picture of the browser in step. */
const STATE_EVENTS = new Set([
  'Target.attachedToTarget',
  'Target.detachedFromTarget',
  'Target.targetCreated',
  'Target.targetDestroyed',
  'Target.targetCrashed',
])

/** A browser page sends Origin; a CDP tool does not. Host must be a loopback name (not DNS-rebound). */
export function isLoopbackRequest(req: Request): boolean {
  if (req.headers.get('origin') !== null) return false
  const host = (req.headers.get('host') ?? '').replace(/:\d+$/, '').toLowerCase()
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
}

export interface CdpGate {
  /** ws://127.0.0.1:<port>/devtools/browser/<secret> — the address the agent's tools connect to. */
  url: string
  close: () => void
  /** Close every agent connection. Chrome then drops that agent's breakpoints, pauses and interception. */
  dropAgents: () => void
}

interface Link {
  up: WebSocket
  open: boolean
  /** Original agent text, queued until the upstream socket is open, then rewritten. */
  queue: string[]
  gone: boolean
  nextId: number
  /** Upstream command id → the id the agent used. Replies we injected are absent. */
  routes: Map<number, number>
  /** A target or session event was withheld during a takeover, so the agent's view is out of date. */
  stale: boolean
}

type GateSocket = {
  send: (data: string) => void
  close: () => void
}

type CdpMessage = {
  id?: unknown
  method?: unknown
  params?: unknown
  sessionId?: unknown
}

const FORBIDDEN_MESSAGE = 'This command is not available through the browser gate'

/** Commands that hand the page a channel back to the browser's DevTools socket. */
function isForbidden(text: string): boolean {
  try {
    return (JSON.parse(text) as CdpMessage).method === 'Target.exposeDevToolsProtocol'
  } catch {
    return false
  }
}

/** A CDP command's error response, or null when the text is not a command. */
function blockedReply(text: string, message: string = OWNER_USING_BROWSER): string | null {
  let msg: { id?: unknown }
  try {
    msg = JSON.parse(text) as { id?: unknown }
  } catch {
    return null
  }
  if (typeof msg.id !== 'number') return null
  return JSON.stringify({ id: msg.id, error: { code: -32000, message } })
}

function rewriteCommand(link: Link, text: string): string {
  let msg: CdpMessage
  try {
    msg = JSON.parse(text) as CdpMessage
  } catch {
    return text
  }
  if (typeof msg.id !== 'number' || typeof msg.method !== 'string') return text
  const gid = link.nextId++
  link.routes.set(gid, msg.id)
  const out: Record<string, unknown> = { id: gid, method: msg.method, params: msg.params ?? {} }
  if (typeof msg.sessionId === 'string') out.sessionId = msg.sessionId
  return JSON.stringify(out)
}

/** A command that lets a paused request finish, or null when this event is not one. */
function continuePaused(link: Link, msg: CdpMessage): string | null {
  const params = (msg.params ?? {}) as Record<string, unknown>
  let method = ''
  let outParams: Record<string, unknown> | null = null
  if (msg.method === 'Fetch.requestPaused' && typeof params.requestId === 'string') {
    method = 'Fetch.continueRequest'
    outParams = { requestId: params.requestId }
  } else if (msg.method === 'Network.requestIntercepted' && typeof params.interceptionId === 'string') {
    method = 'Network.continueInterceptedRequest'
    outParams = { interceptionId: params.interceptionId }
  } else if (msg.method === 'Fetch.authRequired' && typeof params.requestId === 'string') {
    method = 'Fetch.continueWithAuth'
    outParams = { requestId: params.requestId, authChallengeResponse: { response: 'Default' } }
  }
  if (!method || !outParams) return null
  const out: Record<string, unknown> = { id: link.nextId++, method, params: outParams }
  if (typeof msg.sessionId === 'string') out.sessionId = msg.sessionId
  return JSON.stringify(out)
}

/**
 * Listen on 127.0.0.1 and forward each agent connection to `upstream`.
 * `blocked` is read on every message, so a connection that is already open starts
 * failing as soon as the owner takes control and works again after hand back.
 */
export function openCdpGate(opts: { upstream: string; blocked: () => boolean }): CdpGate {
  const links = new Map<GateSocket, Link>()

  const sendUp = (link: Link, text: string) => {
    if (link.gone) return
    try { link.up.send(text) } catch { /* upstream is closing */ }
  }

  const refuse = (ws: GateSocket, text: string): boolean => {
    if (!opts.blocked()) return false
    const err = blockedReply(text)
    if (err) {
      try { ws.send(err) } catch { /* agent socket is closing */ }
    }
    return true
  }

  /** After hand back, a link that missed target events is closed so the agent reconnects. */
  const dropIfStale = (link: Link, ws: GateSocket): boolean => {
    if (!link.stale || opts.blocked()) return false
    link.stale = false
    try { ws.close() } catch { /* already closing */ }
    return true
  }

  const forward = (link: Link, ws: GateSocket, text: string) => {
    if (refuse(ws, text)) return
    if (isForbidden(text)) {
      const err = blockedReply(text, FORBIDDEN_MESSAGE)
      if (err) { try { ws.send(err) } catch { /* agent socket is closing */ } }
      return
    }
    if (dropIfStale(link, ws)) return
    if (!link.open) link.queue.push(text)
    else sendUp(link, rewriteCommand(link, text))
  }

  const fromUpstream = (link: Link, ws: GateSocket, text: string) => {
    if (link.gone) return
    let msg: CdpMessage
    try {
      msg = JSON.parse(text) as CdpMessage
    } catch {
      return
    }
    if (typeof msg.id === 'number') {
      const agentId = link.routes.get(msg.id)
      if (agentId === undefined) return
      link.routes.delete(msg.id)
      // A reply to a command sent before the takeover can carry what the owner is typing
      // (a pending Runtime.evaluate reading a field), so it is not forwarded.
      if (opts.blocked()) {
        try { ws.send(JSON.stringify({ id: agentId, error: { code: -32000, message: OWNER_USING_BROWSER } })) } catch { /* agent socket is closing */ }
        return
      }
      try { ws.send(JSON.stringify({ ...msg, id: agentId })) } catch { /* agent socket is closing */ }
      return
    }
    if (typeof msg.method !== 'string') return
    // While the owner has control, do not pass the page's events to the agent.
    // Continue a request the agent's own Fetch or Network interception had paused.
    if (opts.blocked()) {
      const cont = continuePaused(link, msg)
      if (cont) sendUp(link, cont)
      if (STATE_EVENTS.has(msg.method)) link.stale = true
      const params = (msg.params ?? {}) as Record<string, unknown>
      if (msg.method === 'Target.attachedToTarget' && params.waitingForDebugger === true && typeof params.sessionId === 'string') {
        sendUp(link, JSON.stringify({ id: link.nextId++, method: 'Runtime.runIfWaitingForDebugger', params: {}, sessionId: params.sessionId }))
      }
      return
    }
    if (dropIfStale(link, ws)) return
    try { ws.send(text) } catch { /* agent socket is closing */ }
  }

  const secretPath = `/devtools/browser/${randomUUID()}`
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    // An agent's CDP socket sits quiet between commands. The default idle limit would drop it.
    idleTimeout: 0,
    fetch(req, bun) {
      let path = ''
      try { path = new URL(req.url).pathname } catch { /* not a url */ }
      if (!isLoopbackRequest(req)) return new Response('forbidden', { status: 403 })
      if (path !== secretPath) return new Response('not found', { status: 404 })
      if (bun.upgrade(req)) return
      return new Response('CDP websocket', { status: 426 })
    },
    websocket: {
      open(ws) {
        const link: Link = {
          up: new WebSocket(opts.upstream),
          open: false,
          queue: [],
          gone: false,
          nextId: 1,
          routes: new Map(),
          stale: false,
        }
        links.set(ws, link)
        const shut = () => {
          if (!link.gone) {
            try { ws.close() } catch { /* already closing */ }
          }
        }
        link.up.addEventListener('open', () => {
          if (link.gone) {
            try { link.up.close() } catch { /* already closing */ }
            return
          }
          link.open = true
          const queued = link.queue
          link.queue = []
          for (const msg of queued) forward(link, ws, msg)
        })
        link.up.addEventListener('message', ev => {
          const text = typeof ev.data === 'string' ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer)
          fromUpstream(link, ws, text)
        })
        link.up.addEventListener('close', shut)
        link.up.addEventListener('error', shut)
      },
      message(ws, message) {
        const text = typeof message === 'string' ? message : Buffer.from(message).toString('utf8')
        const link = links.get(ws)
        if (!link || link.gone) return
        forward(link, ws, text)
      },
      close(ws) {
        const link = links.get(ws)
        if (!link) return
        link.gone = true
        links.delete(ws)
        try { link.up.close() } catch { /* already closed */ }
      },
    },
  })
  // The daemon's own listener keeps the process up. A gate must not keep a test alive.
  server.unref?.()

  const port = server.port
  if (!port) {
    server.stop(true)
    throw new Error('browser gate did not bind a loopback port')
  }

  return {
    url: `ws://127.0.0.1:${port}${secretPath}`,
    dropAgents() {
      for (const ws of [...links.keys()]) {
        try { ws.close() } catch { /* already closing */ }
      }
    },
    close() {
      for (const link of links.values()) {
        link.gone = true
        try { link.up.close() } catch { /* already closed */ }
      }
      links.clear()
      try { server.stop(true) } catch { /* already stopped */ }
    },
  }
}
