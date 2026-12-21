// A clone keeps the behaviour of the version it started on. When the program has been updated since,
// its chat says so, with a Restart that keeps its conversation (instances/instances.ts `restart`).

import { semverOrder } from '../lib/core/semver-order.ts' // browser-safe: the dashboard imports this

const label = (v: string): string => (/^\d/.test(v) ? `v${v}` : v)

/** Did a clone that started on `startedOn` start before `running`? False when either is unknown or not comparable. */
export function startedOnOlder(startedOn: string | undefined, running: string | undefined): boolean {
  if (!startedOn || !running) return false
  try { return semverOrder(startedOn, running) < 0 } catch { return false }
}

/** The quiet line for a clone's chat, or null when it is not older than what runs now. */
export function staleCloneLine(startedOn: string | undefined, running: string | undefined): string | null {
  return startedOn && startedOnOlder(startedOn, running) ? `Started on ${label(startedOn)}; restart it to get newer fixes` : null
}
