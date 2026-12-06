// A port for the daemon's HTTPS listener in a test. The daemon reads it from SEEYOURAI_TLS_PORT,
// so a test has to pick it before the daemon starts, and asking the system for a free one
// (`port: 0`, then closing it) hands back a port from the ephemeral range: the same range every
// other test process (bun test --parallel) gets its own `port: 0` listeners and outgoing
// connections from. Between the probe and the listener, another process could be given that
// port, and a plain request then met a TLS listener (ECONNRESET in CI). This takes its ports from
// below the ephemeral ranges (Linux 32768+, macOS 49152+), where nothing is handed out, and
// starts each process at its own place in that range.

const LOW = 20_000
const HIGH = 31_999
let next = LOW + (process.pid % 600) * 20

export function tlsTestPort(): number {
  for (let i = 0; i <= HIGH - LOW; i++) {
    const port = next
    next = next >= HIGH ? LOW : next + 1
    try {
      Bun.serve({ port, hostname: '127.0.0.1', fetch: () => new Response('') }).stop(true)
      return port
    } catch {
      /* in use: the next one */
    }
  }
  throw new Error(`no free port between ${LOW} and ${HIGH}`)
}
