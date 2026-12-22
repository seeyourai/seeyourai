// How a change moves a note's text on disk. Two rules, for every write here:
// - The brain never holds a copy of a note under another name, not even a temp file for a moment: whether git leaves a note out, or
//   encrypts it, goes by its exact path, and a copy beside it is under no such rule. Copies are made in the agent's data folder.
// - Nothing is read or written through a link.

import { randomBytes } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { chmod, lstat, mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { agentDataDir } from '../../lib/core/data-dir.ts'
import { Fail } from '../types.ts'

const { O_CREAT, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_WRONLY } = constants

/** Where an agent's changes are kept for undo, in its data folder; null when it is not there (and not to be made). */
export async function changesDir(home: string, agent: string, make: boolean): Promise<string | null> {
  const dir = join(agentDataDir(home, agent), 'owner-changes')
  if (make) await mkdir(agentDataDir(home, agent), { recursive: true, mode: 0o700 })
  if (make) await mkdir(dir, { mode: 0o700 }).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'EEXIST') throw e })
  const st = await lstat(dir).catch(() => null)
  if (st && !st.isDirectory()) throw new Fail('rejected', 'the place where this agent\'s changes are kept is not a plain folder', 'look at its data folder first')
  return st ? dir : null
}

/** A plain file's text; null when there is none, it is a link or something else, or it is over `max` bytes. */
export async function readPlainText(path: string, max: number): Promise<string | null> {
  const fh = await open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK).catch(() => null)
  try {
    const st = await fh?.stat()
    return fh && st?.isFile() && st.size <= max ? await fh.readFile('utf8') : null
  } finally { await fh?.close() }
}

/** Copies a plain file, byte for byte and with its time, to a name that must be free (EEXIST). Null: `from` is no plain file. What it was when read. */
export async function copyPlain(from: string, to: string, mode: number): Promise<Stats | null> {
  const src = await open(from, O_RDONLY | O_NOFOLLOW | O_NONBLOCK).catch(() => null)
  if (!src) return null
  try {
    const st = await src.stat()
    if (!st.isFile()) return null
    const dest = await open(to, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode)
    try {
      const buf = Buffer.alloc(1024 * 1024)
      for (;;) {
        const { bytesRead } = await src.read(buf, 0, buf.length, null)
        if (!bytesRead) break
        await dest.writeFile(buf.subarray(0, bytesRead))
      }
      await dest.chmod(mode)
      await dest.utimes(st.atime, st.mtime)
      // The other copy goes next: this one has to be on the disk.
      await dest.sync()
    } catch (e) { await rm(to, { force: true }); throw e } finally { await dest.close() }
    return st
  } finally { await src.close() }
}

/** Puts `text` in place of a file of the brain, whole or not at all. `store`: changesDir, where the temp file goes. */
export async function putText(store: string, target: string, text: string, move: typeof rename = rename): Promise<void> {
  const mode = ((await lstat(target)).mode ?? 0o644) & 0o777
  const tmp = join(store, `${randomBytes(6).toString('hex')}.tmp`)
  try {
    await writeFile(tmp, text, { flag: 'wx', mode: 0o600 })
    await chmod(tmp, mode)
    await move(tmp, target)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    // The data folder is on another disk: written in place. A reader may see half of it for a moment; the text before is kept.
    const fh = await open(target, O_WRONLY | O_NOFOLLOW)
    try {
      const bytes = Buffer.from(text)
      await fh.writeFile(bytes)
      await fh.truncate(bytes.length)
    } finally { await fh.close() }
  } finally { await rm(tmp, { force: true }) }
}
