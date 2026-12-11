// fs.watch, run on a thread of its own so it can never stall the dashboard.
//
// On macOS, Bun's fs.watch (FSEvents) starts and stops its stream on the CALLING thread and waits
// for fseventsd while it does. When fseventsd is busy, one fs.watch() or close() call has been
// measured at 0.5 to 20 seconds, and the dashboard's one JavaScript thread answers nothing
// meanwhile: with 15 agents the board watcher's ~75 watches held every request (a chat opening,
// /healthz) for over a minute after start, and each chat that opened or closed added two more
// (tools/perf/chat-open.ts measures it). Here every watch lives in one shared worker thread: a
// slow start or stop waits there, and only the events come back. Same shape as fs.watch, minus
// the throw: a folder that cannot be watched calls `onFail` (the watch then simply never fires).
//
// The worker is created on the first watch and does not keep the process alive. Memory: the
// worker's own small heap and a handle per watched path.

export interface OffThreadHandle { close(): void }

interface Watcher {
  onChange: (name: string | null) => void
  onDead?: () => void
  onFail?: (message: string) => void
}

type Reply = { id: number; name: string | null } | { id: number; dead: true } | { id: number; failed: string }

// The worker's code, as source, so it is the same in a checkout and in the compiled binary (a
// worker file of its own would have to be a separate entry point of `bun build --compile`).
const WORKER_SOURCE = `
const { watch } = require('node:fs')
const live = new Map()
self.onmessage = e => {
  const m = e.data
  if (m.op === 'watch') {
    try {
      const w = watch(m.path, { persistent: false }, (_event, name) => postMessage({ id: m.id, name: name == null ? null : String(name) }))
      w.on('error', () => {
        try { w.close() } catch {}
        if (live.delete(m.id)) postMessage({ id: m.id, dead: true })
      })
      live.set(m.id, w)
    } catch (err) {
      postMessage({ id: m.id, failed: String((err && err.message) || err) })
    }
  } else if (m.op === 'close') {
    const w = live.get(m.id)
    live.delete(m.id)
    try { if (w) w.close() } catch {}
  }
}
`

let worker: Worker | null = null
let nextId = 1
const watchers = new Map<number, Watcher>()

function theWorker(): Worker {
  if (worker) return worker
  const w = new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'application/javascript' })))
  w.unref()
  w.onmessage = (e: MessageEvent<Reply>) => {
    const r = e.data
    const x = watchers.get(r.id)
    if (!x) return // closed meanwhile
    if ('failed' in r) { watchers.delete(r.id); x.onFail?.(r.failed) } else if ('dead' in r) { watchers.delete(r.id); x.onDead?.() } else x.onChange(r.name)
  }
  w.onerror = () => {
    // The thread is gone, and every watch with it: say so to each, and start a new one next time.
    worker = null
    const all = [...watchers.values()]
    watchers.clear()
    for (const x of all) x.onDead?.()
  }
  worker = w
  return w
}

/**
 * Watch `path` (a folder or a file, not its subfolders) without ever blocking this thread.
 * `onChange` gets the changed entry's name, or null when the system does not say. `onDead`: the
 * watch stopped working. `onFail`: it could not be started (no such path).
 */
export function watchOffThread(path: string, onChange: (name: string | null) => void, o: { onDead?: () => void; onFail?: (message: string) => void } = {}): OffThreadHandle {
  const id = nextId++
  watchers.set(id, { onChange, ...o })
  theWorker().postMessage({ op: 'watch', id, path })
  return {
    close: () => {
      if (!watchers.delete(id)) return
      worker?.postMessage({ op: 'close', id })
    },
  }
}

/** How many watches are open (for tests and a curious operator). */
export const offThreadWatchCount = (): number => watchers.size
