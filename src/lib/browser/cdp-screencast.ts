// CDP Page.startScreencast relay for an agent's headless browser.
//
// Connects to the browser's DevTools WebSocket (127.0.0.1), discovers the active page target,
// attaches with flattened sessions, and relays JPEG screencast frames (~2-5 fps, scaled to
// the panel) plus current URL/title metadata. Uses an injectable CDP transport and clock so
// tests can drive it with a fake CDP without sockets or sleeps.

export interface CdpTransport {
  send: (data: string) => void
  onMessage: (cb: (data: string) => void) => void
  onClose: (cb: () => void) => void
  close: () => void
}

export type CdpConnector = (wsEndpoint: string) => Promise<CdpTransport>

export function defaultCdpConnector(wsEndpoint: string): Promise<CdpTransport> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsEndpoint)
    let opened = false
    const messageListeners = new Set<(data: string) => void>()
    const closeListeners = new Set<() => void>()

    ws.addEventListener('open', () => {
      opened = true
      resolve({
        send: data => ws.send(data),
        onMessage: cb => { messageListeners.add(cb) },
        onClose: cb => { closeListeners.add(cb) },
        close: () => { try { ws.close() } catch { /* closing */ } },
      })
    })
    ws.addEventListener('message', ev => {
      const text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data as ArrayBuffer).toString('utf8')
      for (const cb of messageListeners) cb(text)
    })
    ws.addEventListener('close', () => {
      for (const cb of closeListeners) cb()
    })
    ws.addEventListener('error', () => {
      if (!opened) reject(new Error(`could not connect to CDP at ${wsEndpoint}`))
    })
  })
}

export interface TargetInfo {
  targetId: string
  type: string
  title: string
  url: string
  attached?: boolean
}

export interface ScreencastMeta {
  url: string
  title: string
}

export interface ScreencastOpts {
  wsEndpoint: string
  connect?: CdpConnector
  /** Minimum interval between screencast frame acks (ms). 200ms ~= 5 fps max. */
  minFrameIntervalMs?: number
  quality?: number
  maxWidth?: number
  maxHeight?: number
  now?: () => number
  schedule?: (fn: () => void, ms: number) => unknown
  cancelSchedule?: (t: unknown) => void
  onFrame: (jpeg: Uint8Array) => void
  onMeta: (meta: ScreencastMeta) => void
  onClose?: () => void
  log?: (line: string) => void
}

export interface ScreencastSession {
  meta: () => ScreencastMeta
  resize: (width: number, height: number) => Promise<void>
  close: () => void
}

const clampDim = (n: number, lo: number, hi: number, dflt: number) => {
  const v = Math.round(Number(n))
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt
}

export const DEFAULT_MIN_FRAME_INTERVAL_MS = 200

export async function startScreencastSession(opts: ScreencastOpts): Promise<ScreencastSession> {
  const connect = opts.connect ?? defaultCdpConnector
  const now = opts.now ?? Date.now
  const schedule = opts.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const cancelSchedule = opts.cancelSchedule ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>))
  const minInterval = opts.minFrameIntervalMs ?? DEFAULT_MIN_FRAME_INTERVAL_MS
  const quality = opts.quality ?? 65
  let maxWidth = clampDim(opts.maxWidth ?? 960, 240, 1440, 960)
  let maxHeight = clampDim(opts.maxHeight ?? 720, 180, 1080, 720)

  const transport = await connect(opts.wsEndpoint)
  let closed = false
  let nextId = 1
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  let ackTimer: unknown = null
  let lastFrameAt = 0

  let activeTargetId: string | null = null
  let activeSessionId: string | null = null
  let currentMeta: ScreencastMeta = { url: '', title: '' }
  const targets = new Map<string, TargetInfo>()

  const call = <T = unknown>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> => {
    if (closed) return Promise.reject(new Error('CDP session closed'))
    const id = nextId++
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      const msg: Record<string, unknown> = { id, method, params }
      if (sessionId) msg.sessionId = sessionId
      try {
        transport.send(JSON.stringify(msg))
      } catch (err) {
        pending.delete(id)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  const pickBestPage = (): TargetInfo | null => {
    const pages = [...targets.values()].filter(t => t.type === 'page')
    if (!pages.length) return null
    const nonBlank = pages.filter(t => t.url && t.url !== 'about:blank')
    const pool = nonBlank.length ? nonBlank : pages
    return pool[pool.length - 1] ?? null
  }

  const emitMeta = (url: string, title: string) => {
    if (currentMeta.url === url && currentMeta.title === title) return
    currentMeta = { url, title }
    opts.onMeta(currentMeta)
  }

  const attachToPage = async (target: TargetInfo) => {
    if (closed) return
    if (activeTargetId === target.targetId && activeSessionId) return
    if (activeSessionId) {
      await call('Page.stopScreencast', {}, activeSessionId).catch(() => {})
      await call('Target.detachFromTarget', { sessionId: activeSessionId }).catch(() => {})
      activeSessionId = null
      activeTargetId = null
    }
    const res = await call<{ sessionId: string }>('Target.attachToTarget', { targetId: target.targetId, flatten: true })
    if (closed) return
    activeTargetId = target.targetId
    activeSessionId = res.sessionId
    emitMeta(target.url ?? '', target.title ?? '')
    await call('Page.enable', {}, activeSessionId).catch(() => {})
    await call(
      'Page.startScreencast',
      { format: 'jpeg', quality, maxWidth, maxHeight, everyNthFrame: 1 },
      activeSessionId,
    )
  }

  const cleanup = () => {
    if (closed) return
    closed = true
    if (ackTimer !== null) {
      cancelSchedule(ackTimer)
      ackTimer = null
    }
    for (const p of pending.values()) p.reject(new Error('CDP transport closed'))
    pending.clear()
    opts.onClose?.()
  }

  transport.onClose(cleanup)

  transport.onMessage(raw => {
    let msg: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string }; sessionId?: string }
    try {
      msg = JSON.parse(raw) as typeof msg
    } catch {
      return
    }
    if (typeof msg.id === 'number') {
      const p = pending.get(msg.id)
      if (!p) return
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message ?? 'CDP error'))
      else p.resolve(msg.result)
      return
    }
    if (!msg.method) return
    const params = msg.params ?? {}

    if (msg.method === 'Target.targetCreated') {
      const info = params.targetInfo as TargetInfo | undefined
      if (info?.targetId) {
        targets.set(info.targetId, info)
        if (info.type === 'page' && (!activeTargetId || info.url !== 'about:blank')) {
          void attachToPage(info).catch(err => opts.log?.(`cdp: attach error: ${err instanceof Error ? err.message : String(err)}`))
        }
      }
    } else if (msg.method === 'Target.targetInfoChanged') {
      const info = params.targetInfo as TargetInfo | undefined
      if (info?.targetId) {
        targets.set(info.targetId, info)
        if (info.targetId === activeTargetId) emitMeta(info.url ?? '', info.title ?? '')
      }
    } else if (msg.method === 'Target.targetDestroyed') {
      const targetId = params.targetId as string | undefined
      if (targetId) {
        targets.delete(targetId)
        if (targetId === activeTargetId) {
          activeTargetId = null
          activeSessionId = null
          const next = pickBestPage()
          if (next) void attachToPage(next).catch(() => {})
          else emitMeta('', '')
        }
      }
    } else if (msg.method === 'Page.screencastFrame' && msg.sessionId === activeSessionId) {
      const data = params.data as string | undefined
      const frameSessionId = params.sessionId as number | undefined
      if (typeof data === 'string') {
        const bytes = Uint8Array.from(Buffer.from(data, 'base64'))
        opts.onFrame(bytes)
      }
      if (typeof frameSessionId === 'number' && activeSessionId) {
        const sid = activeSessionId
        const elapsed = now() - lastFrameAt
        const delay = Math.max(0, minInterval - elapsed)
        lastFrameAt = now() + delay
        const ack = () => {
          ackTimer = null
          if (!closed && activeSessionId === sid) {
            void call('Page.screencastFrameAck', { sessionId: frameSessionId }, sid).catch(() => {})
          }
        }
        if (delay <= 0) ack()
        else {
          if (ackTimer !== null) cancelSchedule(ackTimer)
          ackTimer = schedule(ack, delay)
        }
      }
    }
  })

  await call('Target.setDiscoverTargets', { discover: true })
  const list = await call<{ targetInfos: TargetInfo[] }>('Target.getTargets')
  for (const t of list.targetInfos ?? []) targets.set(t.targetId, t)
  const initial = pickBestPage()
  if (initial) await attachToPage(initial)

  return {
    meta: () => currentMeta,
    async resize(width: number, height: number) {
      const nextW = clampDim(width, 240, 1440, maxWidth)
      const nextH = clampDim(height, 180, 1080, maxHeight)
      if (nextW === maxWidth && nextH === maxHeight) return
      maxWidth = nextW
      maxHeight = nextH
      if (!closed && activeSessionId) {
        await call(
          'Page.startScreencast',
          { format: 'jpeg', quality, maxWidth, maxHeight, everyNthFrame: 1 },
          activeSessionId,
        ).catch(() => {})
      }
    },
    close() {
      if (closed) return
      if (activeSessionId) {
        void call('Page.stopScreencast', {}, activeSessionId).catch(() => {})
      }
      cleanup()
      transport.close()
    },
  }
}

/** Check whether another CDP client is attached to a target without attaching the probe itself. */
export async function hasAttachedCdpClient(
  wsEndpoint: string,
  connect: CdpConnector = defaultCdpConnector,
): Promise<boolean> {
  let transport: CdpTransport | undefined
  let done = false
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const probe = connect(wsEndpoint).then(socket => {
      if (done) {
        socket.close()
        return false
      }
      transport = socket
      return new Promise<boolean>(resolve => {
        socket.onClose(() => resolve(false))
        socket.onMessage(raw => {
          try {
            const msg = JSON.parse(raw) as { id?: number; result?: { targetInfos?: TargetInfo[] } }
            if (msg.id === 1) resolve(msg.result?.targetInfos?.some(t => t.attached === true) ?? false)
          } catch { /* ignore unrelated or malformed messages */ }
        })
        socket.send(JSON.stringify({ id: 1, method: 'Target.getTargets' }))
      })
    })
    const deadline = new Promise<false>(resolve => {
      timer = setTimeout(() => resolve(false), 2_000)
      timer.unref?.()
    })
    return await Promise.race([probe, deadline])
  } catch {
    return false
  } finally {
    done = true
    clearTimeout(timer)
    transport?.close()
  }
}
