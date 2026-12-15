// The plugin's long poll, run in-process by the host instead of in a worker thread.
//
// OpenClaw runs `runTelegramIngressWorkerRuntime` (the plugin's own getUpdates loop) in a
// worker thread that talks to its parent over a message port. That function takes the
// port as a parameter, so the host hands it an in-process port: the same messages, no
// thread. The host (not OpenClaw's polling session) is the only one listening to it: see
// ./host.mjs, which acknowledges a batch only after each update has become mail.
import { AsyncLocalStorage } from 'node:async_hooks'
import { runTelegramIngressWorkerRuntime } from '../../vendor/telegram/src/telegram-ingress-worker.runtime.ts'

export const createTelegramIngressWorker = options => {
  const listeners = []
  let closed = false
  const handle = {
    onMessage: undefined,
    ackSpooledUpdate(requestId, result) {
      if (!closed) for (const l of listeners) l({ type: 'spool-ack', requestId, result })
    },
    async stop() {
      if (!closed) for (const l of listeners) l({ type: 'stop' })
      await task.catch(() => {})
    },
    task: () => task,
  }
  const deliver = AsyncLocalStorage.bind(message => handle.onMessage?.(message))
  const port = {
    postMessage: message => queueMicrotask(() => deliver(message)),
    onMessage: listener => listeners.push(listener),
    close: () => {
      closed = true
    },
  }
  const task = runTelegramIngressWorkerRuntime({ options, port }).finally(() => {
    closed = true
  })
  return handle
}
