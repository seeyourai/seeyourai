// A Claude Agent SDK agent's Anthropic API key, as the runner reads it. The key is a secret: a private file (mode 600, in a 700 folder),
// outside the agent's brain and outside its declaration. Nothing here gives it to a caller that shows things. Writing it, and the
// agent's other SDK settings: sdk-settings.ts.

import { chmod, readFile, stat } from 'node:fs/promises'
import { join, relative, isAbsolute, resolve } from 'node:path'
import { expandTilde } from '../../lib/core/paths.ts'
import type { EnvRecord } from '../../lib/core/env-file.ts'
import { SDK_AUTH_FILE_KEY } from './program.ts'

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

export const inside = (root: string, p: string): boolean => {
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

