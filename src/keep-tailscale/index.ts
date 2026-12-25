// Keeps this computer reachable: reconnects Tailscale when it comes back switched off, and tells the owner when it can't.
//
//   startTailscaleKeeper({ home, tell, log })   the look every minute, in the service of every computer; returns stop()
//   keepTailscaleStatus(home)                   the setting, whether Tailscale is here and connected, the last time it acted
//   chooseKeep(home, 'always')                  the owner's choice (the caller made sure it is the owner)
//   reconnectedAt(home)                         when it was reconnected, for the activity feed
//
// The values and their words are in ./view.ts (no files, for the page). The rules are in ./keeper.ts.

import { hostname } from 'node:os'
import { startPeriodic } from '../lib/core/periodic.ts'
import { sleep } from '../lib/core/proc.ts'
import { type KeeperDeps, keepOnce } from './keeper.ts'
import { readKeep } from './setting.ts'
import { readState } from './store.ts'
import { look, realParts, type TailscaleParts } from './tailscale.ts'
import type { KeepTailscale, KeepTailscaleStatus } from './view.ts'

export { chooseKeep } from './setting.ts'
export type { TailscaleParts } from './tailscale.ts'
export { RECONNECTED } from './view.ts'

const EVERY_MS = 60_000

export function startTailscaleKeeper(o: Pick<KeeperDeps, 'home' | 'tell' | 'log'>): () => void {
  const deps: KeeperDeps = { ...realParts, computer: hostname().split('.')[0] || 'this computer', platform: process.platform, now: Date.now, sleep, ...o }
  return startPeriodic(() => keepOnce(deps), EVERY_MS, line => o.log(line))
}

/** Is Tailscale on this computer? */
export const tailscaleHere = (t: Pick<TailscaleParts, 'command'> = realParts): boolean => t.command() !== null

/** The setting as it is; null = not decided yet (or a word this release does not know). */
export function keepSetting(home: string): KeepTailscale | null {
  const v = readKeep(home)
  return v === 'unknown' ? null : v
}

export async function keepTailscaleStatus(home: string, t: TailscaleParts = realParts): Promise<KeepTailscaleStatus> {
  const command = t.command()
  const seen = command ? await look(t, command) : 'unsure'
  return { here: command !== null, setting: keepSetting(home), connected: seen === 'unsure' ? null : seen === 'connected', last: readState(home).last }
}

export const reconnectedAt = (home: string): number[] => readState(home).reconnected
