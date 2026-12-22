// The places macOS guards: the first program that opens one is held until the owner answers a question on the screen. In the
// dashboard nothing else runs while it waits, so a path that leads there is worked out by its words and never opened.

import { lstatSync, readdirSync, readlinkSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

/** The home folders macOS guards. */
export const GUARDED_HOME_FOLDERS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Movies', 'Library', 'Public'] as const
/** Where other drives are: USB drives and network shares are guarded too. */
const DRIVES = '/Volumes'
/** More links than this on one way is a loop (the limit of macOS itself is 32, of Linux 40). */
const MAX_LINKS = 40

/** Is `p` a guarded place, or in one? Upper and lower case count as the same, as on a Mac's disk. */
export function isGuarded(p: string, home = homedir()): boolean {
  const at = p.toLowerCase()
  return [DRIVES, ...GUARDED_HOME_FOLDERS.map(f => join(home, f))].some(g => at.startsWith(`${g.toLowerCase()}/`))
    || GUARDED_HOME_FOLDERS.some(f => at === join(home, f).toLowerCase())
}

export interface RealPathDeps { home?: string; platform?: NodeJS.Platform; /** Opens the place, so never called for a guarded one. */ realpath?: (p: string) => string; drives?: () => string[] }

/** A drive's name as the disk writes it: a sandbox rule must match it letter by letter. Listing the drives asks nothing. */
function driveNamed(p: string, drives: () => string[]): string {
  const [, , name, ...rest] = p.split('/')
  if (!name) return p
  let names: string[] = []
  try { names = drives() } catch { /* no such folder: keep the words */ }
  const on = names.includes(name) ? name : names.find(n => n.toLowerCase() === name.toLowerCase()) ?? name
  return [DRIVES, on, ...rest].join('/')
}

/**
 * The real path of `p` (absolute), without opening a guarded place: a link is read, not followed by the system. A place that is
 * no link is never opened at all, and looking at one (lstat, readlink) asks nothing. When a link leads somewhere unguarded, the system's own answer is taken (it also gives the
 * names as the disk writes them). A place that is not there, or a loop, stays as it was named.
 */
export function realPathUnopened(p: string, o: RealPathDeps = {}): string {
  const mac = (o.platform ?? process.platform) === 'darwin'
  const home = o.home ?? homedir()
  const realpath = o.realpath ?? realpathSync
  const guarded = (at: string) => mac && isGuarded(at, home)
  let left = MAX_LINKS
  const walk = (at: string): string => {
    const up = dirname(at)
    if (up === at) return at
    const here = join(walk(up), basename(at))
    let to: string
    try { if (!lstatSync(here).isSymbolicLink()) return here; to = readlinkSync(here) } catch { return here }
    if (left-- <= 0) throw new Error('too many links')
    // Step by step, so `..` in a link is taken from where the way really is by then.
    let next = to.startsWith('/') ? '/' : dirname(here)
    for (const step of to.split('/')) {
      if (step === '' || step === '.') continue
      next = step === '..' ? dirname(next) : walk(join(next, step))
    }
    if (guarded(next)) return next
    try { return realpath(here) } catch { return here }
  }
  let out: string
  try { out = walk(p) } catch { return p }
  return mac && out.toLowerCase().startsWith(`${DRIVES.toLowerCase()}/`) ? driveNamed(out, o.drives ?? (() => readdirSync(DRIVES))) : out
}
