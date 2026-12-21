// Renaming a bot: its display name (agents/display-name.ts), the one thing a rename changes. The ID
// (the name it was created with: its folder, .env, mail address, logs, board) stays as it is, so
// nothing is moved and nothing restarts; pages show the new name on their next read of the list.
// `seeyourai bot rename` and the Settings tab's Name field (./name-routes.ts) both come here.

import { botEnvPath } from '../lib/core/declared.ts'
import { checkDisplayName, DISPLAY_NAME_KEY } from './display-name.ts'
import { configSet, configUnset } from './declaration.ts'

export class RenameError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/** Set (or, with an empty name, clear) a bot's display name in its declaration. Answers the name kept, '' = none. */
export async function renameBot(botsDir: string, id: string, raw: unknown): Promise<string> {
  if (!id || id.startsWith('.') || /[/\\]/.test(id)) throw new RenameError('invalid agent name', 400)
  if (!(await Bun.file(botEnvPath(botsDir, id)).exists())) throw new RenameError(`unknown agent: ${id}`, 404)
  const r = checkDisplayName(raw)
  if (!r.ok) throw new RenameError(r.error, 400)
  // The ID itself is no display name: keeping it would only hide a later change of the default.
  if (r.name === null || r.name === id) {
    await configUnset(botsDir, id, DISPLAY_NAME_KEY)
    return ''
  }
  await configSet(botsDir, id, DISPLAY_NAME_KEY, r.name)
  return r.name
}
