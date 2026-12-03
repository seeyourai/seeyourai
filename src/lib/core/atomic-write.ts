// Write a whole file so a reader sees the old one or the new one, never half of either.
// The temp file sits beside the target (rename is only atomic within one filesystem), is
// hidden and ends in .tmp so directory readers skip it, and has a name of its own per
// call, so two writers never share one.

import { randomBytes } from 'node:crypto'
import { chmodSync, rmSync, renameSync, writeFileSync } from 'node:fs'
import { chmod, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

const tmpFor = (path: string) => join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`)

/** `mode`, when given, is what the file ends up with whatever the umask. */
export async function writeFileAtomic(path: string, data: string, o: { mode?: number } = {}): Promise<void> {
  const tmp = tmpFor(path)
  try {
    await writeFile(tmp, data, { mode: o.mode })
    if (o.mode !== undefined) await chmod(tmp, o.mode)
    await rename(tmp, path)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {})
    throw e
  }
}

export function writeFileAtomicSync(path: string, data: string, o: { mode?: number } = {}): void {
  const tmp = tmpFor(path)
  try {
    writeFileSync(tmp, data, { mode: o.mode })
    if (o.mode !== undefined) chmodSync(tmp, o.mode)
    renameSync(tmp, path)
  } catch (e) {
    try { rmSync(tmp, { force: true }) } catch {}
    throw e
  }
}
