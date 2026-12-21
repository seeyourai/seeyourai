// What has to be undone when this process is ended in the middle of something.

const SIGNALS = ['SIGTERM', 'SIGHUP', 'SIGINT'] as const
type Signal = (typeof SIGNALS)[number]

const undo: (() => void)[] = []

function run(): void {
  for (let fn = undo.pop(); fn; fn = undo.pop()) {
    try {
      fn()
    } catch { /* the others still */ }
  }
}

const handlers = Object.fromEntries(SIGNALS.map(sig => [sig, () => {
  // Someone else decides what the signal means here; if that is to exit, `run` runs then.
  if (process.listenerCount(sig) > 1) return
  run()
  stop()
  process.kill(process.pid, sig) // as if it had never been caught
}])) as Record<Signal, () => void>

function stop(): void {
  process.off('exit', run)
  for (const sig of SIGNALS) process.off(sig, handlers[sig])
}

/** Runs `fn` if this process exits or is ended before the returned function is called.
 *  Last in, first out; it must not be async. */
export function onEnd(fn: () => void): () => void {
  if (!undo.length) {
    process.on('exit', run)
    for (const sig of SIGNALS) process.on(sig, handlers[sig])
  }
  undo.push(fn)
  return () => {
    const i = undo.indexOf(fn)
    if (i >= 0) undo.splice(i, 1)
    if (!undo.length) stop()
  }
}
