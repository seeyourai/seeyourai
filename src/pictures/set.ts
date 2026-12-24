// Setting a bot's picture (BOT_PICTURE in its declaration), in ONE place: the dashboard's picker
// (POST /api/bot/<name>/picture, pictures/routes.ts) and `seeyourai picture set`
// (pictures/cli.ts) both call applyPicture, so the same rules check what they send and the
// same write keeps it. The kinds and the palette are pictures/view.ts's. applyPictureFile is the
// command's `--file`: it stores the file as the dashboard's upload does (pictures/image.ts) and then
// sets the kind. Nothing here takes a URL.

import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { checkPicture, MAX_PICTURE_IMAGE_BYTES, formatPicture, parsePicture, type PictureSetting } from './view.ts'
import { customAvatar } from './avatar.ts'
import { holdPictureImages, savePictureImage } from './image.ts'
import { botEnvPath } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { configSet, configUnset } from '../agents/index.ts'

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

/**
 * Keep the still at `path` as the agent's picture and set the kind to `image`. When either part
 * fails, the picture and the setting stay as they were.
 */
export async function applyPictureFile(botsDir: string, name: string, botDir: string, path: string): Promise<string> {
  // O_NONBLOCK: a named pipe must not hang the command.
  const fh = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch((e: NodeJS.ErrnoException) => {
    throw new PictureError(e.code === 'ENOENT' ? `no file at '${path}'` : `cannot read '${path}': ${e.message}`)
  })
  let size: number
  let bytes: Uint8Array<ArrayBuffer> | null
  try {
    const st = await fh.stat()
    if (!st.isFile()) throw new PictureError(`'${path}' is not a file`)
    if (st.size === 0) throw new PictureError(`'${path}' is empty`)
    size = st.size
    // Over the limit nothing is read: the upload's own check refuses it by its size.
    bytes = size > MAX_PICTURE_IMAGE_BYTES ? null : new Uint8Array(await fh.readFile())
  } finally {
    await fh.close()
  }
  const restore = await holdPictureImages(botDir)
  try {
    await savePictureImage(botDir, bytes && new Blob([bytes]).stream(), size)
    return await applyPicture(botsDir, name, { kind: 'image' })
  } catch (e) {
    await restore()
    throw e
  }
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
