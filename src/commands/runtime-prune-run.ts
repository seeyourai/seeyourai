// Plan or run the removal of old builds for this install: finds the agents' skills folders and the
// running processes, then asks lib/system/runtime-prune.ts.

import { join } from 'node:path'
import { botsDirOf } from '../lib/core/declared.ts'
import { assets } from '../lib/core/assets.ts'
import { applyPrune, buildsInUseByProcesses, buildsLinkedFrom, planPrune, type PrunePlan } from '../lib/system/runtime-prune.ts'
import { listBots } from '../agents/index.ts'

export async function planOldBuilds(home: string, o: { inUse?: ReadonlySet<string> } = {}): Promise<PrunePlan> {
  const bots = await listBots(botsDirOf(home), home, async () => false).catch(() => [])
  const dirs = bots.flatMap(b => ['.claude', '.agents', '.codex', '.gemini'].map(d => join(b.dir, d, 'skills')))
  const inUse = new Set(o.inUse ?? buildsInUseByProcesses(home))
  const own = assets().build()?.build
  if (own) inUse.add(own) // this very process
  return planPrune({ home, inUse, linked: await buildsLinkedFrom(home, dirs) })
}

/** Removes what a fresh plan lists (never a plan from before: a build may have started since). */
export async function removeOldBuilds(home: string, o: { inUse?: ReadonlySet<string> } = {}): Promise<{ removed: string[]; bytes: number }> {
  return applyPrune(home, await planOldBuilds(home, o))
}
