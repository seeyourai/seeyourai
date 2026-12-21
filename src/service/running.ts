// Is seeyourai's dashboard answering on this port? Any dashboard: ./ask-daemon.ts asks whether it is this home's own.

/** True when `/healthz` on the port says it is seeyourai, within 700 ms. */
export async function daemonRunning(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://localhost:${port}/healthz`, { signal: AbortSignal.timeout(700) })
    if (!res.ok) return false
    const j = (await res.json()) as { service?: string }
    return j.service === 'seeyourai'
  } catch {
    return false
  }
}
