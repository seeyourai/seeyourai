// What the Host's watchdog repairs in its own files before each launch: its launch command's permission mode, and the old
// `seeyourai maintainer` verb in its instructions. Light: the watchdog loads only this of the Host.

import { lstatSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnvFile, setLiveEnvLine } from '../lib/core/env-file.ts'
import { instructionsFileIn } from '../brain/instructions-file.ts'
import { permissionModeOf, PERMISSIONS_KEY } from '../agent-settings/launch.ts'
import { BYPASS_BY_DASHBOARD, BYPASS_BY_KEY, isMaintainerEnv, maintainerCmdProblem, maintainerLaunchCmd, maintainerModeFor } from './role.ts'

/**
 * Rewrites a Host's stored launch command to the mode it should run in (maintainerModeFor:
 * auto, or default on a model without auto mode). Already in that mode: left as the owner wrote it.
 * bypass, acceptEdits, the skip flag, and a mode its model does not match are repaired when the
 * result is a launch command the Host may run; otherwise the file is left alone. Not a
 * Host: nothing. Never throws. Returns what to tell the owner, or null.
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
      ? 'The Host now launches with --permission-mode auto.'
      : 'The Host now launches with --permission-mode default: its model has no auto mode, so its actions ask first.'
  } catch {
    return null
  }
}

const OLD_VERB_PREFIX = 'seeyourai maintainer '
const NEW_VERB_PREFIX = 'seeyourai internal host '

/**
 * A Host made before the rename has its own instructions file telling it to run `seeyourai maintainer <verb>`,
 * which now only points to the dashboard. Rewrites exactly that command prefix to `seeyourai internal host `,
 * in place and atomically; running it again finds nothing. Only for the Host's own env file; a link is left
 * alone. Never throws. Returns one line to log when it changed the file, else null.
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
    if (!text.includes(OLD_VERB_PREFIX)) return null
    const tmp = `${file}.tmp-${process.pid}`
    writeFileSync(tmp, text.split(OLD_VERB_PREFIX).join(NEW_VERB_PREFIX), { mode: statSync(file).mode & 0o777 })
    renameSync(tmp, file)
    return `instructions: ${name} now says \`${NEW_VERB_PREFIX.trim()}\` where it said \`${OLD_VERB_PREFIX.trim()}\``
  } catch {
    return null
  }
}
