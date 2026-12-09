// Chrome with no debugging port.
//
// `--remote-debugging-pipe` speaks CDP on file descriptors 3 (browser reads) and 4 (browser
// writes), one JSON message per NUL. A loopback WebSocket in front of that pipe is the only
// network address, and its path is an unguessable id. Finding the open port is not enough:
// any other path is refused. The agent-facing gate sits in front of this socket and is the
// address an agent is given. The gate and the owner's screencast connect with the full URL.
// Several clients share the one pipe. Command ids are rewritten so their replies do not get
// mixed, and a session event is delivered only to the client that owns that session.

import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { isLoopbackRequest } from './cdp-gate.ts'

export interface PipeBrowser {
  wsEndpoint: string
  pid?: number
  exited: Promise<number>
  kill: (signal?: NodeJS.Signals) => void
}

/** A full-page screenshot or response body can be large. Above this, that client is closed. */
export const DEFAULT_MAX_CDP_MESSAGE_BYTES = 32 * 1024 * 1024

export const CDP_MESSAGE_TOO_LARGE = 'The browser reply was too large.'

const SESSION_NOT_YOURS = 'That browser session is not yours.'

interface AutoAttach {
  autoAttach: true
  waitForDebuggerOnStart?: boolean
  flatten?: boolean
  filter?: unknown
}

interface Client {
  send: (text: string) => void
  drop: () => void
  closed: boolean
  sessions: Set<string>
  /** Browser-level Target.setAutoAttach, when this client last turned it on. */
  autoAttach: AutoAttach | null
}

interface Route {
  client: Client
  id: number
  method: string
  /** Set when the command is Target.detachFromTarget, so a success can forget the session. */
  detachSession?: string
}

interface PendingAttach {
  client: Client
  targetId: string
}

type CdpMessage = {
  id?: unknown
  method?: unknown
  params?: unknown
  sessionId?: unknown
  result?: unknown
  error?: { message?: string }
}

export interface CdpPipe {
  /** Bytes from Chrome, NUL-delimited CDP messages. */
  pushFromChrome: (chunk: Buffer | string) => void
  /** A command that does not come from a socket. Used to wait until the browser answers. */
  localCommand: (send: (text: string) => void, text: string) => void
  listen: () => { wsEndpoint: string; stop: () => void }
}

function autoAttachOf(params: unknown): AutoAttach | null {
  if (!params || typeof params !== 'object') return null
  const rec = params as Record<string, unknown>
  if (rec.autoAttach !== true) return null
  const out: AutoAttach = { autoAttach: true }
  if (typeof rec.waitForDebuggerOnStart === 'boolean') out.waitForDebuggerOnStart = rec.waitForDebuggerOnStart
  if (typeof rec.flatten === 'boolean') out.flatten = rec.flatten
  if (rec.filter !== undefined) out.filter = rec.filter
  return out
}

function sessionIdOf(params: unknown): string | null {
  if (!params || typeof params !== 'object') return null
  const sid = (params as { sessionId?: unknown }).sessionId
  return typeof sid === 'string' ? sid : null
}

function targetIdOf(params: unknown): string | null {
  if (!params || typeof params !== 'object') return null
  const id = (params as { targetId?: unknown }).targetId
  return typeof id === 'string' ? id : null
}

/**
 * Multiplex loopback WebSocket clients onto one Chrome pipe.
 * `writeToChrome` is given one CDP message plus a trailing NUL.
 */
export function createCdpPipe(opts: {
  writeToChrome: (payload: string) => void
  maxMessageBytes?: number
}): CdpPipe {
  const maxMessageBytes = opts.maxMessageBytes ?? DEFAULT_MAX_CDP_MESSAGE_BYTES
  const clients = new Set<Client>()
  const owners = new Map<string, Client>()
  const routes = new Map<number, Route>()
  const pendingAttaches = new Map<number, PendingAttach>()
  let autoLeader: Client | null = null
  let nextId = 1
  /** Chunks of the message being read, joined once when its NUL arrives. */
  let parts: Buffer[] = []
  let partsLen = 0
  let overflow = false
  let overflowHead: Buffer = Buffer.alloc(0)

  const claim = (client: Client, sid: string, force = false) => {
    const prev = owners.get(sid)
    if (prev === client) {
      client.sessions.add(sid)
      return
    }
    if (prev && !force) return
    if (prev) prev.sessions.delete(sid)
    owners.set(sid, client)
    client.sessions.add(sid)
  }

  const release = (sid: string, client: Client) => {
    if (owners.get(sid) === client) owners.delete(sid)
    client.sessions.delete(sid)
  }

  const sendTo = (client: Client, text: string) => {
    if (client.closed) return
    try { client.send(text) } catch { /* client is gone */ }
  }

  const reject = (client: Client, id: number, message: string) => {
    sendTo(client, JSON.stringify({ id, error: { code: -32000, message } }))
  }

  const internal = (method: string, params: object) => {
    const gid = nextId++
    try {
      opts.writeToChrome(JSON.stringify({ id: gid, method, params }) + '\0')
    } catch { /* pipe is closing */ }
  }

  const forget = (client: Client) => {
    if (client.closed) return
    client.closed = true
    clients.delete(client)
    for (const [gid, pending] of pendingAttaches) {
      if (pending.client === client) pendingAttaches.delete(gid)
    }
    for (const [gid, route] of routes) {
      if (route.client === client) routes.delete(gid)
    }
    const wasLeader = autoLeader === client
    const sessions = [...client.sessions]
    for (const sid of sessions) release(sid, client)
    client.autoAttach = null
    if (wasLeader) {
      autoLeader = [...clients].find(c => c.autoAttach) ?? null
      internal('Target.setAutoAttach', autoLeader?.autoAttach ?? { autoAttach: false })
    }
    // Chrome sees every socket as one pipe, so a closed socket does not drop its sessions.
    for (const sid of sessions) internal('Target.detachFromTarget', { sessionId: sid })
  }

  const fromClient = (client: Client, text: string) => {
    if (client.closed) return
    let msg: CdpMessage
    try {
      msg = JSON.parse(text) as CdpMessage
    } catch {
      return
    }
    if (typeof msg.id !== 'number' || typeof msg.method !== 'string') return
    if (typeof msg.sessionId === 'string' && owners.get(msg.sessionId) !== client) {
      reject(client, msg.id, SESSION_NOT_YOURS)
      return
    }
    if (msg.method === 'Target.sendMessageToTarget' || msg.method === 'Target.exposeDevToolsProtocol') {
      // The first carries a session id in its params, past the owner check above.
      reject(client, msg.id, SESSION_NOT_YOURS)
      return
    }
    if (msg.method === 'Target.detachFromTarget') {
      const sid = sessionIdOf(msg.params)
      const owner = sid ? owners.get(sid) : undefined
      // Chrome would pick a session by target, possibly the owner's screencast session.
      if (!sid || (owner && owner !== client)) {
        reject(client, msg.id, SESSION_NOT_YOURS)
        return
      }
    }
    if (msg.method === 'Target.setAutoAttach' && typeof msg.sessionId !== 'string') {
      client.autoAttach = autoAttachOf(msg.params)
      if (client.autoAttach) autoLeader = client
      else if (autoLeader === client) autoLeader = [...clients].find(c => c.autoAttach) ?? null
    }
    const gid = nextId++
    const route: Route = { client, id: msg.id, method: msg.method }
    if (msg.method === 'Target.detachFromTarget') {
      const sid = sessionIdOf(msg.params)
      if (sid) route.detachSession = sid
    }
    routes.set(gid, route)
    if (msg.method === 'Target.attachToTarget') {
      const targetId = targetIdOf(msg.params)
      if (targetId) pendingAttaches.set(gid, { client, targetId })
    }
    const out: Record<string, unknown> = { id: gid, method: msg.method, params: msg.params ?? {} }
    if (typeof msg.sessionId === 'string') out.sessionId = msg.sessionId
    try {
      opts.writeToChrome(JSON.stringify(out) + '\0')
    } catch { /* pipe is closing */ }
  }

  const deliverEvent = (msg: CdpMessage, text: string) => {
    const method = typeof msg.method === 'string' ? msg.method : ''
    const params = (msg.params ?? {}) as Record<string, unknown>
    if (method === 'Target.attachedToTarget') {
      const sid = typeof params.sessionId === 'string' ? params.sessionId : ''
      const parent = typeof msg.sessionId === 'string' ? msg.sessionId : ''
      const info = params.targetInfo as { targetId?: unknown } | undefined
      const targetId = typeof info?.targetId === 'string' ? info.targetId : ''
      let owner = sid ? owners.get(sid) : undefined
      if (!owner && parent) owner = owners.get(parent)
      if (!owner && targetId) {
        for (const [gid, pending] of pendingAttaches) {
          if (pending.targetId === targetId && !pending.client.closed) {
            owner = pending.client
            pendingAttaches.delete(gid)
            break
          }
        }
      }
      if (!owner && !parent && autoLeader && !autoLeader.closed) owner = autoLeader
      if (owner && sid) claim(owner, sid)
      const dest = (sid && owners.get(sid)) || owner
      if (dest) sendTo(dest, text)
      return
    }
    if (method === 'Target.detachedFromTarget') {
      const sid = typeof params.sessionId === 'string'
        ? params.sessionId
        : (typeof msg.sessionId === 'string' ? msg.sessionId : '')
      const owner = sid ? owners.get(sid) : undefined
      if (sid && owner) release(sid, owner)
      if (owner) sendTo(owner, text)
      return
    }
    if (typeof msg.sessionId === 'string') {
      const owner = owners.get(msg.sessionId)
      if (owner) sendTo(owner, text)
      return
    }
    for (const client of clients) sendTo(client, text)
  }

  const failOverflow = () => {
    const head = overflowHead.toString('utf8')
    overflowHead = Buffer.alloc(0)
    const idMatch = /"id"\s*:\s*(\d+)/.exec(head)
    if (!idMatch) return
    const gid = Number(idMatch[1])
    const route = routes.get(gid)
    routes.delete(gid)
    if (!route || route.client.closed) return
    reject(route.client, route.id, CDP_MESSAGE_TOO_LARGE)
    route.client.drop()
  }

  const dispatch = (text: string) => {
    let msg: CdpMessage
    try {
      msg = JSON.parse(text) as CdpMessage
    } catch {
      return
    }
    if (typeof msg.id === 'number') {
      const route = routes.get(msg.id)
      routes.delete(msg.id)
      if (route?.method === 'Target.attachToTarget') pendingAttaches.delete(msg.id)
      if (!route || route.client.closed) return
      if (route.method === 'Target.attachToTarget' && !msg.error) {
        const sid = (msg.result as { sessionId?: unknown } | undefined)?.sessionId
        if (typeof sid === 'string') claim(route.client, sid, true)
      }
      if (route.detachSession && !msg.error) release(route.detachSession, route.client)
      sendTo(route.client, JSON.stringify({ ...msg, id: route.id }))
      return
    }
    if (typeof msg.method === 'string') deliverEvent(msg, text)
  }

  const headOf = (list: Buffer[], n: number): Buffer => {
    const out: Buffer[] = []
    let have = 0
    for (const p of list) {
      if (have >= n) break
      const piece = p.subarray(0, n - have)
      out.push(piece)
      have += piece.length
    }
    return Buffer.concat(out)
  }

  const takeBytes = (input: Buffer) => {
    let chunk = input
    while (chunk.length) {
      const cut = chunk.indexOf(0)
      if (cut < 0) {
        if (overflow) return
        parts.push(chunk)
        partsLen += chunk.length
        if (partsLen > maxMessageBytes) {
          overflowHead = headOf(parts, 4096)
          parts = []
          partsLen = 0
          overflow = true
        }
        return
      }
      const piece = chunk.subarray(0, cut)
      const total = partsLen + piece.length
      if (overflow || total > maxMessageBytes) {
        if (!overflow) overflowHead = headOf([...parts, piece], 4096)
        failOverflow()
        overflow = false
        parts = []
        partsLen = 0
      } else {
        parts.push(piece)
        const text = (parts.length === 1 ? parts[0]! : Buffer.concat(parts)).toString('utf8')
        parts = []
        partsLen = 0
        dispatch(text)
      }
      chunk = chunk.subarray(cut + 1)
    }
  }

  let listening: { wsEndpoint: string; stop: () => void } | null = null

  return {
    pushFromChrome(chunk) {
      takeBytes(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    },
    localCommand(send, text) {
      const client: Client = {
        send,
        drop: () => { client.closed = true },
        closed: false,
        sessions: new Set(),
        autoAttach: null,
      }
      fromClient(client, text)
    },
    listen() {
      if (listening) return listening
      const secretPath = `/devtools/browser/${randomUUID()}`
      const sockets = new Map<object, Client>()
      let stopped = false
      const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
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
            const client: Client = {
              closed: false,
              sessions: new Set(),
              autoAttach: null,
              send: text => { try { ws.send(text) } catch { /* closing */ } },
              drop: () => {
                forget(client)
                try { ws.close() } catch { /* closing */ }
              },
            }
            sockets.set(ws, client)
            clients.add(client)
          },
          message(ws, message) {
            const client = sockets.get(ws)
            if (!client) return
            const text = typeof message === 'string' ? message : Buffer.from(message).toString('utf8')
            fromClient(client, text)
          },
          close(ws) {
            const client = sockets.get(ws)
            if (!client) return
            sockets.delete(ws)
            forget(client)
          },
        },
      })
      server.unref?.()
      const port = server.port
      if (!port) {
        try { server.stop(true) } catch { /* already stopped */ }
        throw new Error('browser pipe did not bind a loopback port')
      }
      const stop = () => {
        if (stopped) return
        stopped = true
        for (const client of clients) client.closed = true
        clients.clear()
        owners.clear()
        routes.clear()
        pendingAttaches.clear()
        autoLeader = null
        try { server.stop(true) } catch { /* already stopped */ }
      }
      listening = { wsEndpoint: `ws://127.0.0.1:${port}${secretPath}`, stop }
      return listening
    },
  }
}

/**
 * Spawn `binary` with `args` and wait until it answers `Browser.getVersion` on the pipe.
 * `args` must include `--remote-debugging-pipe`.
 */
export async function launchOnPipe(opts: {
  binary: string
  args: string[]
  timeoutMs: number
  /** Tests hand in a wrapper to reach the child's pipes. */
  spawnProc?: typeof spawn
}): Promise<PipeBrowser> {
  const proc = (opts.spawnProc ?? spawn)(opts.binary, opts.args, {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
  })
  const toChrome = proc.stdio[3]
  const fromChrome = proc.stdio[4]
  if (!toChrome || !fromChrome || !('write' in toChrome) || !('on' in fromChrome)) {
    proc.kill('SIGKILL')
    throw new Error('could not open the browser debugging pipe')
  }

  let errBuf = ''
  proc.stderr?.on('data', (chunk: Buffer | string) => {
    errBuf += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    if (errBuf.length > 32_768) errBuf = errBuf.slice(-16_384)
  })

  const exited = new Promise<number>(resolve => {
    proc.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)))
  })

  const pendingWrites: string[] = []
  let flushing = false
  let pipeDead = false

  // A write that fails after Chrome is gone arrives as an 'error' event, not a throw.
  // With no listener it would be an uncaught exception in the daemon.
  const pipeFailed = () => {
    pipeDead = true
    flushing = false
    pendingWrites.length = 0
  }
  toChrome.on('error', pipeFailed)
  fromChrome.on('error', pipeFailed)

  const flush = () => {
    if (flushing || pipeDead) return
    flushing = true
    const step = () => {
      const next = pendingWrites.shift()
      if (!next) {
        flushing = false
        return
      }
      let ok = true
      try {
        ok = toChrome.write(next)
      } catch {
        pipeDead = true
        flushing = false
        return
      }
      if (ok) step()
      else toChrome.once('drain', () => { if (!pipeDead) step() })
    }
    step()
  }

  const pipe = createCdpPipe({
    writeToChrome: payload => {
      if (pipeDead) return
      pendingWrites.push(payload)
      flush()
    },
  })
  fromChrome.on('data', (chunk: Buffer | string) => {
    pipe.pushFromChrome(chunk)
  })

  const killProc = (signal: NodeJS.Signals = 'SIGTERM') => {
    try { proc.kill(signal) } catch { /* already exited */ }
  }

  let settled = false
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`chrome-headless-shell did not answer on the debugging pipe within ${opts.timeoutMs}ms`))
      }, opts.timeoutMs)
      const finish = (err?: Error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (err) reject(err)
        else resolve()
      }
      proc.once('error', err => finish(err instanceof Error ? err : new Error(String(err))))
      proc.once('exit', code => {
        finish(new Error(`chrome-headless-shell exited early with code ${code ?? 'unknown'}${errBuf ? `: ${errBuf.slice(-300)}` : ''}`))
      })
      pipe.localCommand(text => {
        try {
          const msg = JSON.parse(text) as { id?: number; error?: { message?: string } }
          if (msg.id !== 1) return
          if (msg.error) finish(new Error(msg.error.message ?? 'browser did not start'))
          else finish()
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)))
        }
      }, JSON.stringify({ id: 1, method: 'Browser.getVersion' }))
    })
  } catch (err) {
    killProc('SIGKILL')
    await exited.catch(() => 1)
    throw err
  }

  let endpoint: { wsEndpoint: string; stop: () => void }
  try {
    endpoint = pipe.listen()
  } catch (err) {
    killProc('SIGKILL')
    await exited.catch(() => 1)
    throw err
  }
  proc.once('exit', () => endpoint.stop())

  return {
    wsEndpoint: endpoint.wsEndpoint,
    pid: proc.pid,
    exited,
    kill: signal => {
      endpoint.stop()
      killProc(signal)
    },
  }
}
