// Keeping the answer to "do channels work on this computer" (the rules are in ./check.ts, finding out is ./probe.ts), and the
// delivery default for ALL agents on this computer (DELIVERY_DEFAULT in ~/.seeyourai/config).

import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { setLiveEnvLine } from '../lib/core/env-file.ts'
import { globalConfigPath, loadGlobalConfig } from '../lib/core/global-config.ts'
import { checkStands, checkText, computerDefault, DELIVERY_DEFAULT_KEY, type ChannelsCheck } from './check.ts'
import type { DeliverySetting } from './delivery.ts'

export const channelsCheckPath = (seeyouraiHome: string) => join(seeyouraiHome, 'channels-check.json')

export function readChannelsCheck(seeyouraiHome: string): ChannelsCheck | null {
  try {
    const r = JSON.parse(readFileSync(channelsCheckPath(seeyouraiHome), 'utf8'))
    return r && ['allowed', 'off', 'unknown'].includes(r.state) && typeof r.at === 'string' ? r : null
  } catch {
    return null
  }
}

export function writeChannelsCheck(seeyouraiHome: string, c: ChannelsCheck): void {
  writeFileAtomicSync(channelsCheckPath(seeyouraiHome), `${JSON.stringify(c, null, 2)}\n`)
}

/** What an Auto launch needs: the check, when it says off and still stands. */
export function standingOff(seeyouraiHome: string, o: { claudeVersion?: string; now: number }): { reason: string; at: string } | undefined {
  const c = readChannelsCheck(seeyouraiHome)
  return c && checkStands(c, o) ? { reason: c.reason ?? 'turned off', at: c.at } : undefined
}

/** The delivery default for every agent on this computer that sets none of its own. */
export const readComputerDelivery = (seeyouraiHome: string): DeliverySetting => computerDefault(loadGlobalConfig(seeyouraiHome))

export async function writeComputerDelivery(seeyouraiHome: string, setting: DeliverySetting): Promise<void> {
  const p = globalConfigPath(seeyouraiHome)
  const text = existsSync(p) ? await readFile(p, 'utf8') : ''
  await mkdir(join(p, '..'), { recursive: true })
  await writeFile(p, setLiveEnvLine(text, DELIVERY_DEFAULT_KEY, setting === 'auto' ? null : setting), { mode: 0o600 })
}

/** A launch that saw Claude Code skip channels (or register them) tells the computer too. */
export function noteFromLaunch(seeyouraiHome: string, found: { state: 'allowed' } | { state: 'off'; kind: ChannelsCheck['kind']; reason: string }, o: { claudeVersion?: string; now: number }): void {
  // Only the organisation's policy is a fact about the whole computer. A provider, an old Claude Code or an
  // agent's own settings are that agent's record (delivery.ts) and must not turn every Auto agent to typed.
  if (found.state === 'off' && found.kind !== 'policy') return
  const before = readChannelsCheck(seeyouraiHome)
  if (before?.state === found.state && (found.state === 'allowed' || before.kind === found.kind)) return
  writeChannelsCheck(seeyouraiHome, { ...found, at: new Date(o.now).toISOString(), ...(o.claudeVersion ? { claudeVersion: o.claudeVersion } : {}) })
}

/** This computer: what Claude Code said about channels here, and how its agents get their messages by default. */
export interface ComputerChannels {
  check(): ChannelsCheck | null
  /** The check in plain words. */
  text(now?: number): string
  /** The check, when it says channels are off and that still counts: the same Claude Code, under a week old. */
  off(o: { claudeVersion?: string; now: number }): ChannelsCheck | undefined
  /** How every agent here that sets no BOT_DELIVERY of its own gets its messages. */
  delivery(): DeliverySetting
  setDelivery(setting: DeliverySetting): Promise<void>
}

export function channelsOn(seeyouraiHome: string): ComputerChannels {
  const check = () => readChannelsCheck(seeyouraiHome)
  return {
    check,
    text: (now = Date.now()) => checkText(check(), now),
    off(o) {
      const c = check()
      return c && checkStands(c, o) ? c : undefined
    },
    delivery: () => readComputerDelivery(seeyouraiHome),
    setDelivery: setting => writeComputerDelivery(seeyouraiHome, setting),
  }
}
