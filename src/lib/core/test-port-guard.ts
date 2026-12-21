// Refuses a bind on the dashboard's default port (4300) under the test sandbox.
//
// Why: a test that starts a real server on 4300 takes the port of the dashboard on the
// computer running the tests. It happened: a test's `src/cli.ts internal daemon --port 4300`
// got 4300 while the real dashboard was restarting, and the dashboard's update failed.
// Tests use port 0 (or a free port they looked up) instead.
//
// Armed by tests/preload.ts in the test process, and by main() in src/cli.ts in every
// `seeyourai` a test starts (source or binary), which inherit SEEYOURAI_TEST_SANDBOX=1.
// Never armed outside a test run. The number is written here because core imports only
// core; tests/port-guard.test.ts checks it is still DEFAULT_PORT.

import http from 'node:http'
import net from 'node:net'

export const GUARDED_PORT = 4300

export function refusal(port: number): Error {
  return new Error(`test port guard: refusing to bind port ${port}, the dashboard's default port. ` +
    `A real dashboard on this computer may need it. Use port 0 (or a free port) in the test, or pass --port to what it starts.`)
}

const isGuarded = (p: unknown): boolean =>
  (typeof p === 'number' || (typeof p === 'string' && p.trim() !== '')) && Number(p) === GUARDED_PORT

/** The port a `listen(...)` call asks for: listen(port, ...), listen('4300'), listen({ port }). */
export function listenPort(args: unknown[]): unknown {
  const a = args[0]
  if (a && typeof a === 'object') return (a as { port?: unknown }).port
  return a
}

const MARK = Symbol.for('seeyourai.testPortGuard')

/** Wraps Bun.serve, Bun.listen and node's net and http(s) listen; safe to call more than once. */
export function installPortGuard(): void {
  const g = globalThis as Record<symbol, unknown>
  if (g[MARK]) return
  g[MARK] = true
  for (const name of ['serve', 'listen'] as const) {
    const original = (Bun as any)[name] as (...a: any[]) => any
    ;(Bun as any)[name] = (o: any, ...rest: any[]) => {
      if (o && typeof o === 'object' && isGuarded(o.port)) throw refusal(GUARDED_PORT)
      return original.call(Bun, o, ...rest)
    }
  }
  for (const proto of [net.Server.prototype, http.Server.prototype] as any[]) {
    const original = proto.listen as (...a: unknown[]) => unknown
    proto.listen = function (this: unknown, ...args: unknown[]) {
      if (isGuarded(listenPort(args))) throw refusal(GUARDED_PORT)
      return original.apply(this, args)
    }
  }
}

/** Arms the guard when `env` is a test run's (SEEYOURAI_TEST_SANDBOX=1); says whether it did. */
export function armTestPortGuard(env: Record<string, string | undefined> = process.env): boolean {
  if (env.SEEYOURAI_TEST_SANDBOX !== '1') return false
  installPortGuard()
  return true
}
