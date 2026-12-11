// The owner's one-time "yes, trust this folder" for a tool that keeps no trust file we can write
// (Grok Build). It is kept in the agent's state under the seeyourai home, NEVER in the agent's own
// folder, which the agent can write. Only the owner route writes it. The watchdog answers that
// tool's trust screen with yes only while a grant for the same tool and folder exists and is
// fresh, and the grant is used up by the answer. Anything else is left to a person.

import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../core/atomic-write.ts'

export const TRUST_GRANT_NAME = 'trust-grant.json'
/** How long after the switch a grant is honoured: the launch that follows it is in this time. */
export const TRUST_GRANT_MINUTES = 10

export interface TrustGrant { harness: string; dir: string; at: number }

const real = (dir: string): string => { try { return realpathSync(dir) } catch { return dir } }

/** Save the grant for `harness`, for the folder `botDir` the tool is started in. `stateDir` is the agent's state under the seeyourai home. */
export function writeTrustGrant(stateDir: string, botDir: string, harness: string, at: number = Date.now()): TrustGrant {
  const grant: TrustGrant = { harness, dir: real(botDir), at }
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  if (lstatSync(stateDir).isSymbolicLink()) throw new Error('The agent state folder is a link.')
  writeFileAtomicSync(join(stateDir, TRUST_GRANT_NAME), `${JSON.stringify(grant)}\n`, { mode: 0o600 })
  return grant
}

/** Remove any grant: on any switch, and when one has answered. */
export function clearTrustGrant(stateDir: string): void {
  const path = join(stateDir, TRUST_GRANT_NAME)
  if (existsSync(path) || lstatExists(path)) rmSync(path, { force: true })
}
const lstatExists = (p: string): boolean => { try { lstatSync(p); return true } catch { return false } }

/** Is there a fresh grant for exactly this tool and this folder? Anything unreadable, old or different is no. */
export function hasTrustGrant(stateDir: string, botDir: string, harness: string, now: number = Date.now()): boolean {
  try {
    const path = join(stateDir, TRUST_GRANT_NAME)
    if (!lstatSync(path).isFile()) return false
    const g = JSON.parse(readFileSync(path, 'utf8')) as Partial<TrustGrant> | null
    return !!g && g.harness === harness && typeof g.dir === 'string' && g.dir === real(botDir) &&
      typeof g.at === 'number' && now >= g.at && now - g.at <= TRUST_GRANT_MINUTES * 60_000
  } catch { return false }
}
