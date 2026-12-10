// A bot's own avatar: `avatar.vrm` in the bot's folder, a VRM model (a glTF binary) that the
// talk page shows in place of the default, Eye-bot. Set from the bot's page (saveAvatar) or by
// putting the file there; "Remove your own model" moves it aside to `avatar.vrm.bak` (resetAvatar), so a
// model is never deleted from here.
//
// A file is only ever served as a well-formed glTF binary under the size cap (customAvatar):
// anything else, the page shows Eye-bot.
//
// Beside it, its STILL: a small picture of the model's head and shoulders (avatar-still.webp, or
// .png from a browser that cannot write WebP), which every page draws for the bot instead of a 3D
// canvas (BotPicture). The page makes it, from the model, and sends it (saveStill); it counts only
// while it is newer than the model (ownStill), so a model swapped by hand is never shown with the
// old one's picture. A new model drops the old still; "Remove your own model" moves it aside with the model.
//
// And its LOOP: a couple of seconds of the model at rest, breathing and blinking, as a strip of
// frames in one WebP (avatar-loop.webp, lib/bot/avatar-loop.ts). Same rules as the still: made by
// the page, checked here by its bytes and size, counted only while newer than the model, dropped
// with a new model and moved aside with a removed one. A bot without one shows its still.

import { open, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { writeStreamAtomic } from '../core/atomic-write.ts'
import { LOOP_HEAD_BYTES, loopProblem, MAX_LOOP_BYTES } from './avatar-loop.ts'

export const AVATAR_FILE = 'avatar.vrm'
/** Where "Remove your own model" moves the bot's own avatar (one, the last). */
export const AVATAR_ASIDE = 'avatar.vrm.bak'
/** The biggest avatar taken or served: a phone downloads it. */
export const MAX_AVATAR_BYTES = 30 * 1024 * 1024

/** A glTF binary starts with these 4 bytes, then its version (2) and its whole length (little-endian). */
const GLB_MAGIC = 0x46546c67 // 'glTF'
export const GLB_HEAD_BYTES = 12

/**
 * What is wrong with a file whose first bytes are `head` and whose length is `size`, as a glTF
 * binary: null when nothing is. Only the 12-byte header is read: the magic, version 2, and a
 * declared length that is the file's own (a cut-off upload fails here). `size` null: not known
 * yet, so the length is not checked.
 */
export function glbProblem(head: Uint8Array, size: number | null): string | null {
  if (head.byteLength < GLB_HEAD_BYTES) return 'it is too short to be a .vrm (glTF binary) file'
  const v = new DataView(head.buffer, head.byteOffset, GLB_HEAD_BYTES)
  if (v.getUint32(0, true) !== GLB_MAGIC) return 'it is not a .vrm (glTF binary) file'
  if (v.getUint32(4, true) !== 2) return 'it is not glTF 2.0'
  if (size !== null && v.getUint32(8, true) !== size) return `it says it is ${v.getUint32(8, true)} bytes long but is ${size}`
  return null
}

export class AvatarError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export interface CustomAvatar { path: string; size: number; mtimeMs: number }

/**
 * Which model a file is: its size and time, the same as its ETag (without the quotes). A page that
 * draws a still or a loop says which model it drew (`?model=`), so a picture of a model that has
 * since been replaced is refused rather than kept as the new one's.
 */
export const modelVersion = (m: { size: number; mtimeMs: number }) => `${m.size}-${Math.round(m.mtimeMs)}`

/**
 * Write `bytes` as `name` only if the model is still the one `model` names, checked before and
 * after the write: a model replaced in between drops what was written (409).
 */
async function keepForModel(botDir: string, name: string, bytes: Uint8Array, model: string | null, what: string): Promise<void> {
  const stale = () => new AvatarError(`the ${what} was drawn from a model that has since been replaced`, 409)
  if (!model) throw new AvatarError(`say which model the ${what} was drawn from (?model=)`, 400)
  const before = await customAvatar(botDir)
  if (!before) throw new AvatarError(`this agent has no avatar of its own to make a ${what} of`, 409)
  if (modelVersion(before) !== model) throw stale()
  try {
    await writeStreamAtomic(join(botDir, name), new Blob([bytes]).stream())
  } catch (e) {
    throw new AvatarError(e instanceof Error ? e.message : String(e), 500)
  }
  const after = await customAvatar(botDir)
  if (!after || modelVersion(after) !== model) {
    await rm(join(botDir, name), { force: true }).catch(() => {})
    throw stale()
  }
}

/** The bot's own avatar, when it has one that may be served; null otherwise (none, unreadable, too big, not a glTF binary). */
export async function customAvatar(botDir: string): Promise<CustomAvatar | null> {
  const path = join(botDir, AVATAR_FILE)
  try {
    const st = await stat(path)
    if (!st.isFile() || st.size > MAX_AVATAR_BYTES) return null
    const fh = await open(path, 'r')
    try {
      const head = new Uint8Array(GLB_HEAD_BYTES)
      const { bytesRead } = await fh.read(head, 0, GLB_HEAD_BYTES, 0)
      if (glbProblem(head.subarray(0, bytesRead), st.size)) return null
    } finally {
      await fh.close()
    }
    return { path, size: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return null
  }
}

/**
 * Write an uploaded avatar to the bot's folder, whole or not at all. Refused (AvatarError) over
 * MAX_AVATAR_BYTES, by its Content-Length (`declared`) or as it arrives; when its first bytes
 * are not a glTF binary's, before the rest of it is read; and when it is cut short.
 */
export async function saveAvatar(botDir: string, body: ReadableStream<Uint8Array> | null, declared: number | null): Promise<{ size: number }> {
  const tooBig = () => new AvatarError(`an avatar can be at most ${MAX_AVATAR_BYTES / 1024 / 1024} MB`, 413)
  const notVrm = (why: string) => new AvatarError(`that is not a .vrm file: ${why}`, 400)
  if (declared !== null && declared > MAX_AVATAR_BYTES) throw tooBig()
  if (!body) throw notVrm('no file was sent')
  const head = new Uint8Array(GLB_HEAD_BYTES)
  let got = 0
  try {
    const size = await writeStreamAtomic(join(botDir, AVATAR_FILE), body, {
      chunk: (chunk, total) => {
        if (total > MAX_AVATAR_BYTES) throw tooBig()
        if (got === GLB_HEAD_BYTES) return
        const take = chunk.subarray(0, GLB_HEAD_BYTES - got)
        head.set(take, got)
        got += take.byteLength
        const why = got === GLB_HEAD_BYTES ? glbProblem(head, null) : null
        if (why) throw notVrm(why)
      },
      end: total => {
        const why = glbProblem(head.subarray(0, got), total)
        if (why) throw notVrm(why)
      },
    })
    // The old model's still and loop are not pictures of this one.
    await dropStill(botDir)
    await rm(join(botDir, LOOP_FILE), { force: true })
    return { size }
  } catch (e) {
    if (e instanceof AvatarError) throw e
    throw new AvatarError(e instanceof Error ? e.message : String(e), 500)
  }
}

/** "Use default": move the bot's own avatar (and its still) aside. false when it had no avatar. */
export async function resetAvatar(botDir: string): Promise<boolean> {
  await stillAside(botDir)
  try {
    await rename(join(botDir, AVATAR_FILE), join(botDir, AVATAR_ASIDE))
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw e
  }
}

/** The still of the bot's own model, by its picture type. */
export const STILL_FILES = { 'image/webp': 'avatar-still.webp', 'image/png': 'avatar-still.png' } as const
export type StillType = keyof typeof STILL_FILES
/** The biggest still taken or served: a small picture, drawn in every list. */
export const MAX_STILL_BYTES = 512 * 1024

/** The picture type of a file that starts with `head`: a WebP or a PNG, by their magic; null for anything else. */
export function stillType(head: Uint8Array): StillType | null {
  const at = (i: number, s: string) => [...s].every((c, k) => head[i + k] === c.charCodeAt(0))
  if (head.byteLength >= 16 && at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp'
  if (head.byteLength >= 16 && head[0] === 0x89 && at(1, 'PNG\r\n\x1a\n')) return 'image/png'
  return null
}

export interface OwnStill { path: string; type: StillType; size: number; mtimeMs: number; version: string }

/** A still's version: its time and size, short, for a URL that changes with it. */
const versionOf = (mtimeMs: number, size: number) => `${Math.round(mtimeMs).toString(36)}-${size.toString(36)}`

/**
 * The still of the bot's own model, when there is one that may be shown: the bot has its own
 * avatar (customAvatar), and the still is a picture under the cap made at or after that model.
 * The newest of the two names, when both are there.
 */
export async function ownStill(botDir: string): Promise<OwnStill | null> {
  const model = await customAvatar(botDir)
  if (!model) return null
  let best: OwnStill | null = null
  for (const [type, name] of Object.entries(STILL_FILES) as [StillType, string][]) {
    const path = join(botDir, name)
    try {
      const st = await stat(path)
      if (!st.isFile() || st.size > MAX_STILL_BYTES || st.size < 16 || st.mtimeMs < model.mtimeMs) continue
      const fh = await open(path, 'r')
      try {
        const head = new Uint8Array(16)
        await fh.read(head, 0, 16, 0)
        if (stillType(head) !== type) continue
      } finally {
        await fh.close()
      }
      if (!best || st.mtimeMs > best.mtimeMs) best = { path, type, size: st.size, mtimeMs: st.mtimeMs, version: versionOf(st.mtimeMs, st.size) }
    } catch { /* none of this name */ }
  }
  return best
}

/**
 * Keep a still of the bot's own model, sent by a page that drew it: a WebP or a PNG (by its
 * bytes, not by what it is called) under MAX_STILL_BYTES. Refused (AvatarError) when the bot
 * has no model of its own to be a still of (409).
 */
export async function saveStill(botDir: string, body: ReadableStream<Uint8Array> | null, declared: number | null, model: string | null = null): Promise<OwnStill> {
  const tooBig = () => new AvatarError(`a still can be at most ${MAX_STILL_BYTES / 1024} KB`, 413)
  if (declared !== null && declared > MAX_STILL_BYTES) throw tooBig()
  if (!(await customAvatar(botDir))) throw new AvatarError('this agent has no avatar of its own to make a still of', 409)
  if (!body) throw new AvatarError('no picture was sent', 400)
  const bytes = await readUpTo(body, MAX_STILL_BYTES, tooBig)
  const type = stillType(bytes)
  if (!type) throw new AvatarError('a still must be a WebP or PNG picture', 400)
  const name = STILL_FILES[type]
  await keepForModel(botDir, name, bytes, model, 'still')
  // The other kind, from an earlier browser, goes: one still at a time.
  for (const other of Object.values(STILL_FILES)) if (other !== name) await rm(join(botDir, other), { force: true }).catch(() => {})
  const still = await ownStill(botDir)
  if (!still) throw new AvatarError('the still was saved but cannot be read back', 500)
  return still
}

/** A whole body, refused with `tooBig()` as soon as it passes `max` bytes. */
async function readUpTo(body: ReadableStream<Uint8Array>, max: number, tooBig: () => Error): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) { await reader.cancel().catch(() => {}); throw tooBig() }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength }
  return bytes
}

/** The idle loop of the bot's own model (lib/bot/avatar-loop.ts). */
export const LOOP_FILE = 'avatar-loop.webp'

export interface OwnLoop { path: string; type: 'image/webp'; size: number; mtimeMs: number; version: string }

/**
 * The loop of the bot's own model, when there is one that may be shown: the bot has its own avatar,
 * and the loop is a strip of the right shape under the cap, made at or after that model.
 */
export async function ownLoop(botDir: string): Promise<OwnLoop | null> {
  const model = await customAvatar(botDir)
  if (!model) return null
  const path = join(botDir, LOOP_FILE)
  try {
    const st = await stat(path)
    if (!st.isFile() || st.size > MAX_LOOP_BYTES || st.size < LOOP_HEAD_BYTES || st.mtimeMs < model.mtimeMs) return null
    const fh = await open(path, 'r')
    try {
      const head = new Uint8Array(LOOP_HEAD_BYTES)
      await fh.read(head, 0, LOOP_HEAD_BYTES, 0)
      if (loopProblem(head)) return null
    } finally {
      await fh.close()
    }
    return { path, type: 'image/webp', size: st.size, mtimeMs: st.mtimeMs, version: versionOf(st.mtimeMs, st.size) }
  } catch {
    return null
  }
}

/**
 * Keep the loop of the bot's own model, sent by a page that drew it: a still WebP strip of
 * LOOP_FRAMES square frames (by its bytes) under MAX_LOOP_BYTES. Refused (AvatarError) when the
 * bot has no model of its own (409).
 */
export async function saveLoop(botDir: string, body: ReadableStream<Uint8Array> | null, declared: number | null, model: string | null = null): Promise<OwnLoop> {
  const tooBig = () => new AvatarError(`a loop can be at most ${MAX_LOOP_BYTES / 1024} KB`, 413)
  if (declared !== null && declared > MAX_LOOP_BYTES) throw tooBig()
  if (!(await customAvatar(botDir))) throw new AvatarError('this agent has no avatar of its own to make a loop of', 409)
  if (!body) throw new AvatarError('no loop was sent', 400)
  const bytes = await readUpTo(body, MAX_LOOP_BYTES, tooBig)
  const why = loopProblem(bytes.subarray(0, LOOP_HEAD_BYTES))
  if (why) throw new AvatarError(why, 400)
  await keepForModel(botDir, LOOP_FILE, bytes, model, 'loop')
  const loop = await ownLoop(botDir)
  if (!loop) throw new AvatarError('the loop was saved but cannot be read back', 500)
  return loop
}

/** Drop the still of a model that is being replaced. */
export async function dropStill(botDir: string): Promise<void> {
  for (const name of Object.values(STILL_FILES)) await rm(join(botDir, name), { force: true })
}

/** "Use default" for the still and the loop: moved aside with the model (`<name>.bak`), never deleted. */
async function stillAside(botDir: string): Promise<void> {
  const names = new Set(await readdir(botDir).catch(() => [] as string[]))
  for (const name of [...Object.values(STILL_FILES), LOOP_FILE]) if (names.has(name)) await rename(join(botDir, name), join(botDir, `${name}.bak`))
}
