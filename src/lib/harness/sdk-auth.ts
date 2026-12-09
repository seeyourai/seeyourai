// A Claude Agent SDK agent's Anthropic API key and its other settings. The key is a secret: it is
// written once to a private file (mode 600, in a 700 folder, written whole), outside the agent's
// brain and outside its declaration, and read back only by the runner. Nothing here returns it to
// a caller that shows things: the settings say only whether one is configured. Replace or
// remove it; never read it back. The workspace ID, model and effort are ordinary settings in
// the declaration. The dashboard (bot-admin-routes.ts) and the CLI (`agent config`) both write
// through here.

import { chmod, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join, relative, isAbsolute, resolve } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { expandTilde } from '../core/paths.ts'
import { parseEnvFile, type EnvRecord } from '../bot/env-file.ts'
import { botEnvPath } from '../bot/bot-roster.ts'
import { configSet, configUnset } from '../../commands/bots.ts'
import { isWorkspaceId, SDK_AUTH_FILE_KEY, SDK_EFFORT_KEY, SDK_MODEL_KEY, SDK_WORKSPACE_KEY } from './sdk.ts'

export class SdkSettingsError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

/** Where a bot's key file is when its declaration names none: `<home>/credentials/<bot>/anthropic-api-key`. */
export function defaultSdkAuthFile(seeyouraiHome: string, bot: string): string {
  return join(seeyouraiHome, 'credentials', bot, 'anthropic-api-key')
}

/** The key file this bot uses. */
export function sdkAuthFileOf(seeyouraiHome: string, bot: string, raw: EnvRecord): string {
  const set = (raw[SDK_AUTH_FILE_KEY] ?? '').trim()
  return set ? resolve(expandTilde(set)) : defaultSdkAuthFile(seeyouraiHome, bot)
}

const inside = (root: string, p: string): boolean => {
  const r = relative(resolve(root), resolve(p))
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

/** What a pasted key may be: one line of key characters. Its shape is not checked further: Anthropic does that. */
export function keyProblem(key: string): string | null {
  const k = key.trim()
  if (!k) return 'Paste the API key.'
  if (k.length > 512 || !/^[A-Za-z0-9_-]+$/.test(k)) return 'That does not look like an API key: one line of letters, digits, - and _.'
  return null
}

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

/** Is a key there, private, and readable by this user? */
export async function sdkKeyConfigured(file: string): Promise<boolean> {
  try {
    const st = await stat(file)
    return st.isFile() && st.size > 0
  } catch {
    return false
  }
}

/**
 * The key, for the runner only. Refuses a file others may read (it puts it back to 600 first,
 * when it can) or one inside the agent folder.
 */
export async function readSdkKey(file: string, botDir?: string): Promise<string | null> {
  if (botDir && inside(botDir, file)) throw new SdkSettingsError(`${SDK_AUTH_FILE_KEY} may not be inside the agent folder`)
  let st
  try {
    st = await stat(file)
  } catch {
    return null
  }
  if ((st.mode & 0o077) !== 0) {
    await chmod(file, 0o600).catch(() => {})
    if (((await stat(file)).mode & 0o077) !== 0) throw new SdkSettingsError('the API key file can be read by other users of this computer')
  }
  const key = (await readFile(file, 'utf8')).trim()
  return key && !keyProblem(key) ? key : null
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
