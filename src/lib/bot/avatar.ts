// A bot's own avatar: `avatar.vrm` in the bot's folder, a VRM model (a glTF binary) that the
// talk page shows in place of the default, Eye-bot. Set from the bot's page (saveAvatar) or by
// putting the file there; "Use default" moves it aside to `avatar.vrm.bak` (resetAvatar), so a
// model is never deleted from here.
//
// A file is only ever served as a well-formed glTF binary under the size cap (customAvatar):
// anything else, the page shows Eye-bot.

import { open, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { writeStreamAtomic } from '../core/atomic-write.ts'

export const AVATAR_FILE = 'avatar.vrm'
/** Where "Use default" moves the bot's own avatar (one, the last). */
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
    return { size }
  } catch (e) {
    if (e instanceof AvatarError) throw e
    throw new AvatarError(e instanceof Error ? e.message : String(e), 500)
  }
}

/** "Use default": move the bot's own avatar aside. false when it had none. */
export async function resetAvatar(botDir: string): Promise<boolean> {
  try {
    await rename(join(botDir, AVATAR_FILE), join(botDir, AVATAR_ASIDE))
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw e
  }
}
