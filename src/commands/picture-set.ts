// Setting a bot's picture (BOT_PICTURE in its declaration), in ONE place: the dashboard's picker
// (POST /api/bot/<name>/picture, commands/avatar-routes.ts) and `seeyourai picture set`
// (commands/picture-cli.ts) both call applyPicture, so the same rules check what they send and the
// same write keeps it. The kinds and the palette are lib/bot/picture.ts's. Nothing here takes a file,
// a path or a URL.

import { checkPicture, formatPicture, parsePicture, type PictureSetting } from '../lib/bot/picture.ts'
import { customAvatar } from '../lib/bot/avatar.ts'
import { botEnvPath } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { configSet, configUnset } from './bots.ts'

/** A picture that is not allowed or not valid; `status` is what the dashboard answers. */
export class PictureError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

/** Check and keep a picture: `{ kind: 'none' }` clears it. The BOT_PICTURE value kept ('' when cleared). A bad picture changes nothing. */
export async function applyPicture(botsDir: string, name: string, body: unknown): Promise<string> {
  if (body && typeof body === 'object' && (body as { kind?: unknown }).kind === 'none') {
    await configUnset(botsDir, name, 'BOT_PICTURE')
    return ''
  }
  const r = checkPicture(body)
  if (!r.ok) throw new PictureError(r.error)
  const picture = formatPicture(r.picture)
  await configSet(botsDir, name, 'BOT_PICTURE', picture)
  return picture
}

/** The avatars that can be chosen: the one the Talk page draws for this agent. Its own model when it has one, else Eye-bot. */
export async function avatarChoices(botDir: string): Promise<{ id: 'eyebot' | 'own'; about: string }[]> {
  return (await customAvatar(botDir))
    ? [{ id: 'own', about: "this agent's own 3D model (avatar.vrm), as the Talk page shows it" }]
    : [{ id: 'eyebot', about: 'Eye-bot, the default 3D avatar, drawn in this agent\'s colour' }]
}

/** The picture a name or an `--avatar` id stands for, or an error that lists what is installed. */
export async function avatarPicture(botDir: string, id: string): Promise<{ kind: 'avatar' }> {
  const choices = await avatarChoices(botDir)
  if (!choices.some(c => c.id === id)) throw new PictureError(`unknown avatar '${id}': the installed ones are ${choices.map(c => c.id).join(', ')}`)
  return { kind: 'avatar' }
}

/** What is kept now, as BOT_PICTURE words, or '' for none. */
export async function currentPicture(botsDir: string, name: string): Promise<{ raw: string; picture: PictureSetting | null }> {
  const raw = parseEnvFile(await Bun.file(botEnvPath(botsDir, name)).text()).BOT_PICTURE ?? ''
  return { raw, picture: parsePicture(raw) }
}
