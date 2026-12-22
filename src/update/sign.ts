// Sign the installed binary with this Mac's identity (lib/system/macos-signing.ts). The running
// file is never signed: a copy is, in a private folder beside it, then renamed over it in one step.

import { chmodSync, constants, copyFileSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { signForThisMac, type SignDeps } from '../lib/system/macos-signing.ts'
import { lockHolderMe, takeUpdateLocks } from './lock.ts'

/** `self`: the installed binary; `home`: the seeyourai home. Under the update's lock. Throws, leaving the binary as it was,
 *  also when the signed copy does not run (signForThisMac checks that). */
export async function signInstalled(o: { self: string; home: string; deps?: SignDeps }): Promise<void> {
  const real = realpathSync(o.self)
  const locks = takeUpdateLocks(o.home, real, lockHolderMe(`sign-${process.pid}`))
  if (!locks.ok) throw new Error('an update is running; try again when it has finished')
  try {
    const work = mkdtempSync(join(dirname(real), `.${basename(real)}.sign-`))
    try {
      const copy = join(work, basename(real))
      copyFileSync(real, copy, constants.COPYFILE_EXCL)
      chmodSync(copy, statSync(real).mode & 0o7777)
      await signForThisMac(copy, { dir: join(o.home, 'signing'), ...o.deps })
      chmodSync(copy, statSync(real).mode & 0o7777)
      renameSync(copy, real)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  } finally {
    locks.release()
  }
}
