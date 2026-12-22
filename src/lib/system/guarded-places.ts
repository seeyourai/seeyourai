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

/**
 * The names of `p` by its words: lower case (as on a Mac's disk), and without the second name macOS has for the same
 * place (/System/Volumes/Data/...).
 */
const worded = (p: string): string => p.toLowerCase().replace(/^\/system\/volumes\/data(?=\/)/, '')

/** `at` (absolute) with each link read and followed by hand. `take` gives the answer for a link: `next` is where it leads. Throws on a loop. */
function follow(at: string, take: (here: string, next: string) => string): string {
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
    return take(here, next)
  }
  return walk(at)
}

/** The home may itself be a link: both of its names count. */
function homeNames(home: string): [named: string, real: string] {
  try { return [home, follow(home, (_, next) => next)] } catch { return [home, home] /* a loop: the name alone */ }
}

/** Which guarded place holds `p` (a home folder or a drive), by its words. */
function guardedArea(p: string, homes: readonly string[]): string | null {
  const at = worded(p)
  for (const h of homes) for (const f of GUARDED_HOME_FOLDERS) {
    const g = worded(join(h, f))
    if (at === g || at.startsWith(`${g}/`)) return g.slice(worded(h).length)
  }
  const drive = `${DRIVES.toLowerCase()}/`
  return at.startsWith(drive) ? drive + at.slice(drive.length).split('/')[0] : null
}

/** Is `p` a guarded place, or in one? Upper and lower case count as the same, as on a Mac's disk. */
export function isGuarded(p: string, home = homedir()): boolean {
  return guardedArea(p, homeNames(home)) !== null
}

export interface RealPathDeps { home?: string; platform?: NodeJS.Platform; /** Opens the place, so never called for a guarded one. */ realpath?: (p: string) => string; drives?: () => string[] }

/** A drive's name as the disk writes it. Listing the drives asks nothing. */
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
  return unopened(p, o, homeNames(o.home ?? homedir()))
}

/** macOS's second name for a place comes off the resolved path: its sandbox rules do not match that spelling. */
const plain = (p: string): string => p.replace(/^\/system\/volumes\/data(?=\/)/i, '')

function unopened(p: string, o: RealPathDeps, homes: readonly string[]): string {
  const mac = (o.platform ?? process.platform) === 'darwin'
  const realpath = o.realpath ?? realpathSync
  const guarded = (at: string) => mac && guardedArea(at, homes) !== null
  let out: string
  try {
    out = follow(p, (here, next) => {
      if (guarded(next)) return plain(next)
      try { return realpath(here) } catch { return here }
    })
  } catch { return p }
  if (mac) out = plain(out)
  return mac && out.toLowerCase().startsWith(`${DRIVES.toLowerCase()}/`) ? driveNamed(out, o.drives ?? (() => readdirSync(DRIVES))) : out
}

/**
 * For many paths of one home (its real path is worked out once): gives the first link on the way to `p` that leads into a
 * guarded place the way was not already in (another drive, a guarded folder), or null. Such a `p` must not be opened or
 * listed. The drive that holds the home does not count: it is in use.
 */
export function linkChecker(o: RealPathDeps = {}): (p: string) => string | null {
  if ((o.platform ?? process.platform) !== 'darwin') return () => null
  const homes = homeNames(o.home ?? homedir())
  const homeArea = guardedArea(homes[1], homes)
  return p => {
    let at = '/'
    for (const step of p.split('/').filter(Boolean)) {
      at = join(at, step)
      const area = guardedArea(unopened(at, o, homes), homes)
      if (area && area !== guardedArea(at, homes) && area !== homeArea) return at
    }
    return null
  }
}

/** `linkChecker` for one path. */
export function linkIntoGuarded(p: string, o: RealPathDeps = {}): string | null {
  return linkChecker(o)(p)
}
