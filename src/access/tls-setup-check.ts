// Can this computer get an HTTPS certificate, and if not, what is in the way? For the page that says how to turn HTTPS on.
// Asking runs Tailscale's command and the page asks every few seconds, so an answer is kept for a while. Only the reason is
// told, never this computer's name.
//
//   const check = createTlsSetupCheck()
//   await check()   // 'can' | 'no-tailscale' | 'not-running' | 'https-disabled' | null (not known)

import { diagnoseTls, type TlsDiagnosis } from './tls-cert.ts'

export type TlsSetupState = 'can' | Extract<TlsDiagnosis, { ok: false }>['reason']
export type TlsSetupCheck = () => Promise<TlsSetupState | null>

const KEEP_MS = 30_000
const ASK_MS = 3000

export function createTlsSetupCheck(o: { diagnose?: () => Promise<TlsDiagnosis>; now?: () => number } = {}): TlsSetupCheck {
  // A test never asks the real Tailscale.
  const diagnose = o.diagnose ?? (process.env.SEEYOURAI_TEST_SANDBOX ? null : () => diagnoseTls({ timeoutMs: ASK_MS }))
  const now = o.now ?? Date.now
  let last: { at: number; answer: Promise<TlsSetupState | null> } | null = null
  return () => {
    if (!diagnose) return Promise.resolve(null)
    if (!last || now() - last.at >= KEEP_MS) {
      last = { at: now(), answer: diagnose().then(d => (d.ok ? 'can' as const : d.reason), () => null) }
    }
    return last.answer
  }
}
