// What the Steward's watchdog repairs in its own files before each launch: its launch command's permission mode, and the old
// names and command in its instructions and permissions. Light: the watchdog loads only this of the Steward.

import { linkedPart } from '../lib/core/linked-path.ts'
import { lstatSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnvFile, setLiveEnvLine } from '../lib/core/env-file.ts'
import { instructionsFileIn } from '../brain/instructions-file.ts'
import { permissionModeOf, PERMISSIONS_KEY } from '../agent-settings/launch.ts'
import { BYPASS_BY_DASHBOARD, BYPASS_BY_KEY, isMaintainerEnv, maintainerCmdProblem, maintainerLaunchCmd, maintainerModeFor } from './role.ts'

/**
 * Rewrites a Steward's stored launch command to the mode it should run in (maintainerModeFor:
 * auto, or default on a model without auto mode). Already in that mode: left as the owner wrote it.
 * bypass, acceptEdits, the skip flag, and a mode its model does not match are repaired when the
 * result is a launch command the Steward may run; otherwise the file is left alone. Not a
 * Steward: nothing. Never throws. Returns what to tell the owner, or null.
 */
export function repairMaintainerLaunchFile(envPath: string): string | null {
  try {
    const text = readFileSync(envPath, 'utf8')
    const raw = parseEnvFile(text)
    if (!isMaintainerEnv(raw)) return null
    const cmd = raw.BOT_CMD
    if (!cmd) return null
    // The owner switched every check off themselves, on the dashboard (it records PERMISSIONS=bypass and who chose it): their choice stands. Bypass written any other way is repaired.
    if ((raw[PERMISSIONS_KEY] ?? '').trim() === 'bypass' && raw[BYPASS_BY_KEY] === BYPASS_BY_DASHBOARD && permissionModeOf(cmd).mode === 'bypass' && !maintainerCmdProblem(cmd, true)) return null
    const want = maintainerModeFor(cmd)
    const m = permissionModeOf(cmd)
    const now = m.mode === 'auto' ? 'auto' : m.mode === 'other' ? m.value : null
    if (now === want) return null
    const next = maintainerLaunchCmd(cmd)
    if (next === cmd || maintainerCmdProblem(next)) return null
    writeFileSync(envPath, setLiveEnvLine(text, 'BOT_CMD', next))
    return want === 'auto'
      ? 'The Steward now launches with --permission-mode auto.'
      : 'The Steward now launches with --permission-mode default: its model has no auto mode, so its actions ask first.'
  } catch {
    return null
  }
}

/**
 * Gives every permission entry that names an older spelling of the Steward's command (`internal host`, `maintainer`)
 * its `internal steward` twin, in the Steward's folder's two settings files: allowed stays allowed, and denied stays
 * denied. Adds only; a link or an unreadable file is left alone. Never throws. Returns what was added.
 */
export function addStewardSpellings(botDir: string): { allow: string[]; deny: string[] } {
  const added = { allow: [] as string[], deny: [] as string[] }
  for (const name of ['settings.json', 'settings.local.json']) {
    try {
      const file = join(botDir, '.claude', name)
      if (linkedPart(botDir, `.claude/${name}`)) continue
      const json = JSON.parse(readFileSync(file, 'utf8')) as { permissions?: Record<string, unknown> }
      let changed = false
      for (const kind of ['allow', 'deny', 'ask'] as const) {
        const list = json.permissions?.[kind]
        if (!Array.isArray(list)) continue
        const twins = [...new Set(list.filter((e): e is string => typeof e === 'string').map(e => e.replace(OLD_COMMAND, 'seeyourai internal steward')))].filter(e => !list.includes(e))
        if (!twins.length) continue
        json.permissions![kind] = [...list, ...twins]
        if (kind !== 'ask') added[kind].push(...twins)
        changed = true
      }
      if (changed) writeFileSync(file, JSON.stringify(json, null, 2) + '\n')
    } catch {
      // No such file, or not ours to read.
    }
  }
  return added
}

const OLD_COMMAND = /seeyourai (?:internal host|maintainer)(?=[ :)])/

/** What earlier versions wrote into the Steward's instructions, and what it says now. Exact text only: words the owner edited stay. */
const RENAMED: readonly (readonly [string, string])[] = [
  ['seeyourai maintainer ', 'seeyourai internal steward '],
  ['seeyourai internal host ', 'seeyourai internal steward '],
  ['.claude/rules/seeyourai-host.md', '.claude/rules/seeyourai-steward.md'],
  ['only through `host do delete` /', 'only through `steward do delete` /'],
  [`You are this computer's Host. A Host is like the host at a restaurant or a party: it welcomes you, makes
sure you have what you need, and keeps things running well.`, `You are this computer's Steward. A steward looks after a place for its owner: it
makes sure you have what you need, and keeps things running well.`],
  [`You are the Host, like the host at a restaurant or a party: you welcome your owner, make sure they have what they need,
and keep things running well.`, `You are the Steward: you look after this computer for your owner, make sure they have what they need,
and keep things running well.`],
  ['`host@<this computer\'s name>`', '`steward@<this computer\'s name>`'],
  [`("Host" here is your role; the word "computer" is what this machine is called.)`, `("Steward" is your role; the word "computer" is what this machine is called.)`],
]

/**
 * A Steward made before a rename has its own instructions file with the old command, rule file and name. Rewrites
 * exactly those (RENAMED), in place and atomically; running it again finds nothing. Only for the Steward's own env
 * file; a link is left alone. Never throws. Returns one line to log when it changed the file, else null.
 */
export function migrateHostInstructions(envPath: string): string | null {
  try {
    const raw = parseEnvFile(readFileSync(envPath, 'utf8'))
    if (!isMaintainerEnv(raw) || !raw.BOT_DIR) return null
    const name = instructionsFileIn(raw.BOT_DIR)
    if (!name) return null
    const file = join(raw.BOT_DIR, name)
    if (lstatSync(file).isSymbolicLink()) return null
    const text = readFileSync(file, 'utf8')
    const next = RENAMED.reduce((t, [from, to]) => t.split(from).join(to), text)
    if (next === text) return null
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, next, { mode: statSync(file).mode & 0o777 })
    renameSync(tmp, file)
    return `instructions: ${name} now says Steward, and \`seeyourai internal steward\`, where it used the older names`
  } catch {
    return null
  }
}
