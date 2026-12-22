// Nothing seeyourai writes inside a `.claude` or `.codex` folder goes through a link that leads out of the folder it
// is in: the write would land in someone else's files (a person's own settings, another folder's config). Every writer
// asks here first. Only what is BELOW the given folder counts: an agent folder or a brain reached through a link works
// as before.

import { lstatSync, realpathSync } from 'node:fs'
import { join, sep } from 'node:path'

export class LinkedPathError extends Error {}

/** Where the whole chain of links ends is inside `root`. A link that leads nowhere does not count as inside. */
function staysInside(root: string, link: string): boolean {
  try {
    return realpathSync(link).startsWith(realpathSync(root) + sep)
  } catch {
    return false
  }
}

/** The first part of `rel` under `root` that is a link out of `root` (as a full path), or null. `root` itself may be reached through links. */
export function linkedPart(root: string, rel: string): string | null {
  let at = root
  for (const part of rel.split(/[\\/]+/).filter(Boolean)) {
    at = join(at, part)
    try {
      if (lstatSync(at).isSymbolicLink() && !staysInside(root, at)) return at
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') return null // nothing there yet
      throw e
    }
  }
  return null
}

/** The one line that names a link and what to do; the caller says what follows from it. */
export const linkedSays = (path: string): string => `${path} is a link, so seeyourai will not write through it: put a real folder or file there instead`
