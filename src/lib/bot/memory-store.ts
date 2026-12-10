// A bot's memory folder, <BOT_DIR>/memory/, as text by (bot, relative path). Callers never build
// paths, which keeps every escape and symlink check here: a path that leaves the folder or
// passes through a symlink is refused, because the text written is not trusted.

import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, open, readdir, readFile, realpath, rename, unlink } from 'node:fs/promises'
import { join, sep } from 'node:path'

export interface MemoryStore {
  /** The file's WHOLE text, or null when there is no such file. Too big to read whole is an error, never a part of it. */
  read(bot: string, relPath: string): Promise<string | null>
  /** Replace the file's whole text, atomically. */
  write(bot: string, relPath: string, text: string): Promise<void>
  /** The names in a folder (dotfiles left out), sorted; none when there is no such folder. */
  list(bot: string, relDir: string): Promise<string[]>
  /** Move a file out of the folder, to a path that must not exist yet. Not every store can. */
  moveOut?(bot: string, relPath: string, dest: string): Promise<void>
  /** Move one back in, where there must be no such file. */
  moveIn?(bot: string, src: string, relPath: string): Promise<void>
}

export class MemoryPathError extends Error {}
export class MemoryTooLargeError extends Error {}

/** The biggest file this reads or writes. A partial read that is then written back would lose the rest. */
export const MAX_MEMORY_READ_BYTES = 64 * 1024

const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/** Relative, forward slashes, plain segments only: no dotfiles, no `..`, no absolute paths. */
export function memorySegments(relPath: string): string[] {
  const segs = relPath.split('/')
  if (!segs.length || segs.some(s => !SEGMENT_RE.test(s))) throw new MemoryPathError(`bad memory path '${relPath}'`)
  return segs
}

const lstatOrNull = (p: string) =>
  lstat(p).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw err
  })

/** Rename, or across disks: copy, compare, and only then remove the source. Never replaces anything. */
async function moveFile(from: string, to: string): Promise<void> {
  if (await lstatOrNull(to)) throw new MemoryPathError(`${to} exists — refusing to replace it`)
  try {
    await rename(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    await copyFile(from, to, constants.COPYFILE_EXCL)
    if (!(await readFile(from)).equals(await readFile(to))) throw new Error(`copying ${from} to ${to} went wrong — both are kept`)
    await unlink(from)
  }
}

/** The filesystem store. `dirOf` maps a bot name to its BOT_DIR. */
export class FsMemoryStore implements MemoryStore {
  constructor(private readonly dirOf: (bot: string) => string | undefined) {}

  /** The folder <BOT_DIR>/memory/<segs…>, every step checked. null = it does not exist. */
  private async folder(bot: string, segs: string[], create: boolean): Promise<string | null> {
    const botDir = this.dirOf(bot)
    if (!botDir) throw new MemoryPathError(`no folder known for agent '${bot}'`)
    // BOT_DIR itself may be reached through a symlink (the operator's choice);
    // nothing below it may be.
    const root = await realpath(botDir)
    let dir = root
    for (const seg of ['memory', ...segs]) {
      dir = join(dir, seg)
      let st = await lstatOrNull(dir)
      if (!st) {
        if (!create) return null
        await mkdir(dir).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'EEXIST') throw err
        })
        st = await lstat(dir)
      }
      if (st.isSymbolicLink() || !st.isDirectory()) throw new MemoryPathError(`${dir} is not a plain directory — refusing`)
    }
    if ((await realpath(dir)) !== dir || !dir.startsWith(root + sep)) throw new MemoryPathError(`${dir} leaves the agent's folder — refusing`)
    return dir
  }

  private async resolve(bot: string, relPath: string, create: boolean): Promise<{ dir: string; target: string } | null> {
    const segs = memorySegments(relPath)
    const dir = await this.folder(bot, segs.slice(0, -1), create)
    if (!dir) return null
    const target = join(dir, segs.at(-1)!)
    const st = await lstatOrNull(target)
    // A hard link is another name for some other file: the atomic replace below
    // would be harmless, but a READ through it would not be.
    if (st && (!st.isFile() || st.nlink > 1)) throw new MemoryPathError(`${target} is not a plain file — refusing`)
    return { dir, target }
  }

  async read(bot: string, relPath: string): Promise<string | null> {
    const at = await this.resolve(bot, relPath, false)
    if (!at) return null
    let fh
    try {
      fh = await open(at.target, constants.O_RDONLY | constants.O_NOFOLLOW)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
    try {
      const buf = Buffer.alloc(MAX_MEMORY_READ_BYTES + 1)
      let n = 0
      while (n < buf.length) {
        const { bytesRead } = await fh.read(buf, n, buf.length - n, n)
        if (!bytesRead) break
        n += bytesRead
      }
      if (n > MAX_MEMORY_READ_BYTES) throw new MemoryTooLargeError(`memory/${relPath} is over ${MAX_MEMORY_READ_BYTES} bytes — refusing to read part of it`)
      return buf.subarray(0, n).toString('utf8')
    } finally {
      await fh.close()
    }
  }

  async write(bot: string, relPath: string, text: string): Promise<void> {
    if (Buffer.byteLength(text) > MAX_MEMORY_READ_BYTES) throw new MemoryTooLargeError(`memory/${relPath} would be over ${MAX_MEMORY_READ_BYTES} bytes — refusing to write it`)
    const { dir, target } = (await this.resolve(bot, relPath, true))!
    // Same directory as the target, so the rename is atomic. O_EXCL|O_NOFOLLOW:
    // never write through something already sitting at the temp name.
    const tmp = join(dir, `.${randomBytes(6).toString('hex')}.tmp`)
    const fh = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
    try {
      await fh.writeFile(text)
      await fh.sync()
      await fh.close()
      await rename(tmp, target)
    } catch (err) {
      await fh.close().catch(() => {})
      await unlink(tmp).catch(() => {})
      throw err
    }
  }

  async list(bot: string, relDir: string): Promise<string[]> {
    const dir = await this.folder(bot, memorySegments(relDir), false)
    return dir ? (await readdir(dir)).filter(f => !f.startsWith('.')).sort() : []
  }

  async moveOut(bot: string, relPath: string, dest: string): Promise<void> {
    const at = await this.resolve(bot, relPath, false)
    if (!at) throw new MemoryPathError(`no memory/${relPath}`)
    await moveFile(at.target, dest)
  }

  async moveIn(bot: string, src: string, relPath: string): Promise<void> {
    await moveFile(src, (await this.resolve(bot, relPath, true))!.target)
  }
}
