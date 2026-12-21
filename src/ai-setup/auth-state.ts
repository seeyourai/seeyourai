// What an agent's sign-in check (answering-check.ts) last wrote down: whether its AI program answers, and whether the owner was
// told it does not. Read by the schedules and the session before they act; light, so they load nothing of the check itself.

import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import { authWatchEnabled, type AuthState } from './answering.ts'

export const statePath = (ctx: Pick<BotContext, 'stateDir'>) => join(ctx.stateDir, 'auth-health.json')

/** Has the owner been told that this agent's sign-in failed, and it still has? One that was already failing at the first look is never told. */
export function authOutageTold(ctx: Pick<BotContext, 'stateDir' | 'raw'>): boolean {
  try {
    const { outage } = JSON.parse(readFileSync(statePath(ctx), 'utf8'))
    return authWatchEnabled(ctx.raw) && !!outage && !outage.seeded
  } catch {
    return false
  }
}

export async function readAuthState(ctx: Pick<BotContext, 'stateDir'>): Promise<AuthState | null> {
  try {
    const s = JSON.parse(await readFile(statePath(ctx), 'utf8'))
    if (s && s.v === 1) return { v: 1, outage: s.outage ?? null, pendingRecovery: s.pendingRecovery ?? null, ...(s.usageLimit ? { usageLimit: s.usageLimit } : {}) }
  } catch {}
  return null
}
