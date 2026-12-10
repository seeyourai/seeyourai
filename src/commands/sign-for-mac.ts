// `seeyourai internal sign-for-mac <file> | --installed`: give a binary this Mac's code identity
// (lib/system/macos-signing.ts), so macOS keeps the privacy answers it was given across updates.

import { chmodSync, constants, copyFileSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { signForThisMac, type SignDeps } from '../lib/system/macos-signing.ts'
import { lockHolderMe, takeUpdateLocks } from './update-lock.ts'

export const SIGNED_SAYS = "signed with this Mac's seeyourai identity (privacy answers carry over to updates)"

export interface SignCmdOpts {
  /** The file to sign (never the one that runs). */
  file?: string
  /** Sign a copy of the installed binary and rename it over the original. */
  installed?: boolean
  /** This process's own binary (a compiled install). */
  self?: string | null
  /** The seeyourai home, for the update lock --installed takes. */
  home?: string
  platform?: string
  deps?: SignDeps
  say?: (line: string) => void
}

/** Returns the exit code: 0 signed, or nothing to do (not a Mac); 1 could not. */
export async function runSignForMac(o: SignCmdOpts): Promise<number> {
  const say = o.say ?? (() => {})
  if ((o.platform ?? process.platform) !== 'darwin') {
    say('sign-for-mac: only on macOS; nothing to do')
    return 0
  }
  const same = (a: string, b: string) => { try { return realpathSync(a) === realpathSync(b) } catch { return a === b } }
  try {
    if (o.installed) {
      if (!o.self) throw new Error('this seeyourai is not an installed binary')
      const real = realpathSync(o.self)
      // The same lock as `seeyourai update`: not while one runs.
      const locks = o.home ? takeUpdateLocks(o.home, real, lockHolderMe(`sign-${process.pid}`)) : null
      if (locks && !locks.ok) throw new Error('an update is running; try again when it has finished')
      // The running file is never signed: a copy is, in a private folder beside it, then renamed over it in one step.
      const work = mkdtempSync(join(dirname(real), `.${basename(real)}.sign-`))
      try {
        const copy = join(work, basename(real))
        copyFileSync(real, copy, constants.COPYFILE_EXCL)
        chmodSync(copy, statSync(real).mode & 0o7777)
        await signForThisMac(copy, o.deps)
        renameSync(copy, real)
      } finally {
        rmSync(work, { recursive: true, force: true })
        if (locks?.ok) locks.release()
      }
    } else {
      if (!o.file) throw new Error('usage: seeyourai internal sign-for-mac <file> | --installed')
      if (o.self && same(o.file, o.self)) throw new Error('that is the running binary; use --installed')
      await signForThisMac(o.file, o.deps)
    }
    say(SIGNED_SAYS)
    return 0
  } catch (e) {
    say(`sign-for-mac: ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }
}
