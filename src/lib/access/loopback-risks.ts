// CAN SOMEBODY ELSE LOOK LIKE THIS MACHINE? (lib/access/caller, "what this cannot see".)
// Two ways the local Tailscale can tell us about, asked when sign-in is switched
// on. Finding none proves nothing: an ssh forward or socat shows up nowhere.

import { tailscaleJson } from './host-credential.ts'
import { DEFAULT_PORT } from '../system/daemon-unit.ts'

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})

/** `tailscale status --json` and `tailscale serve status --json`, put into words. */
export function risksFrom(status: unknown, serve: unknown, ports: readonly number[]): string[] {
  const out: string[] = []
  if (obj(status).TUN === false) {
    out.push('Tailscale here runs in userspace mode: every tailnet device reaches this machine as 127.0.0.1, and so can pass for someone sitting at it.')
  }
  const s = obj(serve)
  for (const config of [s, ...Object.values(obj(s.Foreground)).map(obj)]) {
    for (const [port, entry] of Object.entries(obj(config.TCP))) {
      const to = obj(entry).TCPForward
      const target = typeof to === 'string' ? Number(to.split(':').pop()) : NaN
      if (ports.includes(target)) out.push(`Tailscale forwards raw TCP from port ${port} to ${target} here: whoever uses it arrives as 127.0.0.1, and can pass for someone sitting at this machine.`)
    }
  }
  return out
}

export async function loopbackRisks(env: Record<string, string | undefined> = process.env): Promise<string[]> {
  const ports = [env.SEEYOURAI_PORT, env.SEEYOURAI_TLS_PORT].map(Number).filter(p => p > 0)
  const [status, serve] = await Promise.all([tailscaleJson(['status', '--json']), tailscaleJson(['serve', 'status', '--json'])])
  return risksFrom(status, serve, [DEFAULT_PORT, 4301, ...ports])
}
