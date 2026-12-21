// Changing a Claude Agent SDK agent's settings: its API key, written once and whole to a private file and never read back to a
// caller (sdk-auth.ts), and its workspace, model and effort, which are ordinary settings in the declaration. The dashboard
// (sdk-routes.ts) and the CLI (`agent config`) both write through here.

import { chmod, mkdir, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { configSet, configUnset } from '../../agents/index.ts'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { botEnvPath } from '../../lib/core/declared.ts'
import { type EnvRecord, parseEnvFile } from '../../lib/core/env-file.ts'
import { isWorkspaceId, SDK_AUTH_FILE_KEY, SDK_EFFORT_KEY, SDK_MODEL_KEY, SDK_WORKSPACE_KEY } from './program.ts'
import { inside, keyProblem, sdkAuthFileOf, sdkKeyConfigured, SdkSettingsError } from './key.ts'

export interface SdkPaths {
  seeyouraiHome: string
  botsDir: string
  bot: string
  /** The bot's folder: the key file may never be in it. */
  botDir?: string
}

async function declared(p: SdkPaths): Promise<EnvRecord> {
  const f = botEnvPath(p.botsDir, p.bot)
  const text = await readFile(f, 'utf8').catch(() => null)
  if (text === null) throw new SdkSettingsError(`unknown agent: ${p.bot}`, 404)
  return parseEnvFile(text)
}

/** Write the key: a private file, written whole, and named in the declaration. Never logged. */
export async function setSdkKey(p: SdkPaths, key: string): Promise<void> {
  const problem = keyProblem(key)
  if (problem) throw new SdkSettingsError(problem)
  const raw = await declared(p)
  const file = sdkAuthFileOf(p.seeyouraiHome, p.bot, raw)
  if (p.botDir && inside(p.botDir, file)) throw new SdkSettingsError(`${SDK_AUTH_FILE_KEY} may not be inside the agent folder`)
  // Written only where seeyourai keeps credentials: a hand-edited path is never overwritten.
  if (!inside(join(p.seeyouraiHome, 'credentials'), file)) throw new SdkSettingsError(`${SDK_AUTH_FILE_KEY} points outside ${join(p.seeyouraiHome, 'credentials')}; unset it to let seeyourai manage the key file`)
  const dir = resolve(file, '..')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700).catch(() => {})
  await writeFileAtomic(file, `${key.trim()}\n`, { mode: 0o600 })
  if ((raw[SDK_AUTH_FILE_KEY] ?? '') !== file) await configSet(p.botsDir, p.bot, SDK_AUTH_FILE_KEY, file)
}

/** Remove the key. The declaration keeps naming the file, which is simply not there. */
export async function removeSdkKey(p: SdkPaths): Promise<void> {
  const raw = await declared(p)
  await rm(sdkAuthFileOf(p.seeyouraiHome, p.bot, raw), { force: true })
}

export async function setSdkWorkspace(p: SdkPaths, id: string): Promise<void> {
  const v = id.trim()
  await declared(p)
  if (!v) {
    await configUnset(p.botsDir, p.bot, SDK_WORKSPACE_KEY)
    return
  }
  if (!isWorkspaceId(v)) throw new SdkSettingsError('A workspace ID is letters, digits, - and _ (as the Console shows it, wrkspc_…).')
  await configSet(p.botsDir, p.bot, SDK_WORKSPACE_KEY, v)
}

/** What may be shown about the SDK settings: never the key, only whether there is one. */
export interface SdkSettingsView {
  keyConfigured: boolean
  workspaceId: string
  model: string
  effort: string
}

export async function readSdkSettings(p: SdkPaths): Promise<SdkSettingsView> {
  const raw = await declared(p)
  return {
    keyConfigured: await sdkKeyConfigured(sdkAuthFileOf(p.seeyouraiHome, p.bot, raw)),
    workspaceId: raw[SDK_WORKSPACE_KEY] ?? '',
    model: raw[SDK_MODEL_KEY] ?? '',
    effort: raw[SDK_EFFORT_KEY] ?? '',
  }
}
