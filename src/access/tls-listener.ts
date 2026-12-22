// The dashboard's HTTPS listener: started when there is a certificate, and again when that certificate changes, while the
// dashboard runs. It only decides WHEN to listen. What it answers, on which address and port, and who gets in are the
// caller's `serve`, the same one at start and later, so HTTPS turned on now is exactly HTTPS after a restart.
//
//   const https = createTlsListener({ tlsDir, serve: pair => Bun.serve({ ...pair }), log })
//   await https.sync()   // true: it (re)started just now. Call it at start and every few seconds.
//   https.server()       // what is listening, or undefined
//
// It reads the certificate and never asks for one: the first is the owner's to ask for (tls-cli.ts).

import { createPrivateKey, X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createSecureContext } from 'node:tls'

/** How often a running dashboard looks for a new certificate; `tls setup` waits a little longer than this. */
export const TLS_WATCH_MS = 5000

export interface TlsPair { cert: string; key: string }

export interface TlsListener<S> {
  server(): S | undefined
  /** Start, or restart on a changed certificate. False: nothing changed, or there is none that works. */
  sync(): Promise<boolean>
  stop(): void
}

/** What is wrong with a pair, or null. The two files are written one after the other, so a look between them finds a pair that does not belong together. */
function pairProblem({ cert, key }: TlsPair): string | null {
  try {
    if (!new X509Certificate(cert).checkPrivateKey(createPrivateKey(key))) return 'the certificate and its key do not belong together'
    // The above reads only the first certificate. A listener reads the whole chain, and so does this.
    createSecureContext({ cert, key })
    return null
  } catch (err) {
    return `the certificate or its key is unreadable: ${err instanceof Error ? err.message : String(err)}`
  }
}

export function createTlsListener<S extends { stop(force?: boolean): unknown }>(o: { tlsDir: string; serve(pair: TlsPair): S; log(line: string): void }): TlsListener<S> {
  let server: S | undefined
  let served: TlsPair | undefined
  // A pair that would not start. While the one before it is back up, it is not tried again: each try closes every connection.
  let refused: TlsPair | undefined
  let stopped = false
  let said = ''
  // Asked every few seconds, so the same trouble is said once.
  const trouble = (line: string): false => {
    if (line !== said) o.log(line)
    said = line
    return false
  }
  const read = (file: string) => readFile(join(o.tlsDir, file), 'utf8').catch(() => null)
  return {
    server: () => server,
    async sync() {
      const [cert, key] = await Promise.all([read('cert.pem'), read('key.pem')])
      // No await from here on: two calls at once cannot both start one.
      if (stopped || !cert || !key) return false
      const is = (pair?: TlsPair) => pair?.cert === cert && pair.key === key
      if (server && (is(served) || is(refused))) return false
      const problem = pairProblem({ cert, key })
      // One that works is kept until there is another that works.
      if (problem) return trouble(`HTTPS is not using the certificate in ${o.tlsDir}: ${problem}`)
      server?.stop(true)
      server = undefined
      try {
        server = o.serve({ cert, key })
      } catch (err) {
        // Never let HTTPS take the dashboard down: put back the one that worked, say it and carry on.
        if (served) {
          try {
            server = o.serve(served)
            refused = { cert, key }
          } catch { /* Neither starts: the next look tries again. */ }
        }
        return trouble(`HTTPS listener failed to start: ${err instanceof Error ? err.message : String(err)}`)
      }
      served = { cert, key }
      refused = undefined
      said = ''
      return true
    },
    stop() {
      stopped = true
      server?.stop(true)
      server = undefined
    },
  }
}
