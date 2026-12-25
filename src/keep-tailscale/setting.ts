// The setting, in computer-settings.json. Absent = nobody chose and it is not decided yet (keeper.ts decides once, from use).

import { existsSync, readFileSync } from 'node:fs'
import { computerSettingsPath, readComputerSettings, writeComputerSetting } from '../lib/bot/own-responsibility.ts'
import { isKeepTailscale, type KeepTailscale } from './view.ts'

const KEY = 'keepTailscale'

/** `unknown`: something is there that this release cannot read (a newer one's word, a damaged file). It is left alone. */
export function readKeep(home: string): KeepTailscale | null | 'unknown' {
  const v = readComputerSettings(home)[KEY]
  if (isKeepTailscale(v)) return v
  return v === undefined && settingsReadable(home) ? null : 'unknown'
}

/** The owner's choice. The caller has made sure it is the owner. */
export const chooseKeep = (home: string, keep: KeepTailscale): void => writeComputerSetting(home, KEY, keep)

/** The default, saved once: never over anything that is there. */
export function saveDefaultKeep(home: string, keep: KeepTailscale): boolean {
  if (readKeep(home) !== null) return false
  writeComputerSetting(home, KEY, keep)
  return true
}

function settingsReadable(home: string): boolean {
  const file = computerSettingsPath(home)
  if (!existsSync(file)) return true
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return !!v && typeof v === 'object' && !Array.isArray(v)
  } catch { return false }
}
