// Write a whole file (or a stream) so a reader sees the old one or the new one, never half of either.
// The temp file sits beside the target (rename is only atomic within one filesystem), is
// hidden and ends in .tmp so directory readers skip it, and has a name of its own per
// call, so two writers never share one.

import { randomBytes } from 'node:crypto'
import { chmodSync, rmSync, renameSync, writeFileSync } from 'node:fs'
import { chmod, open, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

const tmpFor = (path: string) => join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`)

/** `mode`, when given, is what the file ends up with whatever the umask. `check` runs last, when only the rename is left: it throws to stop, and nothing is written. */
export async function writeFileAtomic(path: string, data: string | Uint8Array, o: { mode?: number; check?: () => Promise<void> } = {}): Promise<void> {
  const tmp = tmpFor(path)
  try {
    await writeFile(tmp, data, { mode: o.mode })
    if (o.mode !== undefined) await chmod(tmp, o.mode)
    await o.check?.()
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

/** What writeStreamAtomic asks before it keeps a stream; either may throw to refuse it. */
export interface StreamChecks {
  /** Each chunk as it arrives, with the bytes so far including it. */
  chunk?: (chunk: Uint8Array, total: number) => void
  /** The whole stream has arrived: the last word before it is put in place. */
  end?: (total: number) => void
}

/**
 * A stream written whole, the same way, without holding it in memory. A check that throws
 * refuses the stream: it is cancelled and nothing is written. Returns the bytes written.
 */
export async function writeStreamAtomic(path: string, body: ReadableStream<Uint8Array>, check: StreamChecks = {}): Promise<number> {
  const tmp = tmpFor(path)
  const reader = body.getReader()
  const fh = await open(tmp, 'wx')
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      check.chunk?.(value, total)
      await fh.write(value)
    }
    await fh.close()
    check.end?.(total)
    await rename(tmp, path)
    return total
  } catch (e) {
    await reader.cancel().catch(() => {})
    await fh.close().catch(() => {})
    await rm(tmp, { force: true }).catch(() => {})
    throw e
  }
}
