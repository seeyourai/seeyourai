// May this browser call a route? Asked of the daemon's own table (lib/access/scope-policy), so a page offers only what
// this device's level lets it do, and does not poll a read that would be refused. Pure, so the tests compile it.

import { scopeAllows } from '../lib/access/scope-policy.ts'
import type { AccessState } from './access-state.ts'

/**
 * True for the owner, and until /api/access has answered (every page is shown as before, ACCESS_UNKNOWN). With no session
 * (sign-in off, or this computer) the gate applies no level, so true too. A member's list is not this table: false.
 */
export function mayCall(a: Pick<AccessState, 'loaded' | 'owner' | 'session' | 'scope'>, method: string, path: string): boolean {
  if (!a.loaded || a.owner || !a.session) return true
  if (a.scope === 'member') return false
  return scopeAllows(a.scope, method, path)
}
