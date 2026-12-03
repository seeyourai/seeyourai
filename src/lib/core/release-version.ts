// THE VERSION, FROM A GIT TAG. A release of seeyourai is a tag on main: `vYYYY.M.N`, the N-th
// release of month M (unpadded) of year YYYY: v2026.12.1, then v2026.12.2, and v2027.1.1 for the
// first in January. A pre-release is `vYYYY.M.N-beta.K`. One tag for the whole repo: the harness
// and the talk SDK are released together. No file holds the version; nobody bumps one.
//
//   HEAD exactly on a release tag        -> that tag without the "v" (2026.12.1), a release
//   anything else                        -> <last release tag before HEAD, or 0.0.0>-dev+<short sha>
//   not a git checkout (or no git)       -> 0.0.0-dev
//
// Every one of these is a semver version, and they order as semver does: 0.3.0 < 2026.12.1-beta.1
// < 2026.12.1 < 2026.12.2 < 2026.12.10 < 2027.1.1 (the talk SDK's old 0.2.0 and 0.3.0 below every
// release). A dev build is a semver pre-release, so it sorts just BELOW the tag it names.
//
// Node APIs only: the talk SDK's `talk-sdk check` command runs this under Node, in an app.

import { spawnSync } from 'node:child_process'

/** A release tag. Anything else that starts `v<digit>` is not one. */
export const RELEASE_TAG = /^v(20[0-9]{2})\.([1-9]|1[0-2])\.([1-9][0-9]*)(-beta\.[1-9][0-9]*)?$/
/** The version of a tree that is not a git checkout. */
export const PLACEHOLDER_VERSION = '0.0.0-dev'

/** Is `v` a release version (a release tag without its "v")? */
export const isReleaseVersion = (v: string): boolean => RELEASE_TAG.test(`v${v}`)

/**
 * Semver precedence (semver.org §11), for where Bun is not: under Node, in an app. Build
 * metadata (`+…`) is ignored; a pre-release is below its release; pre-release identifiers
 * compare numerically when both are numbers, a number below a word, words by ASCII.
 */
export function semverOrder(a: string, b: string): -1 | 0 | 1 {
  const split = (v: string) => {
    const s = v.split('+')[0]!
    const dash = s.indexOf('-')
    return { core: (dash < 0 ? s : s.slice(0, dash)).split('.').map(Number), pre: dash < 0 ? null : s.slice(dash + 1).split('.') }
  }
  const sign = (d: number): -1 | 0 | 1 => (d < 0 ? -1 : d > 0 ? 1 : 0)
  const x = split(a), y = split(b)
  for (let i = 0; i < 3; i++) if ((x.core[i] ?? 0) !== (y.core[i] ?? 0)) return sign((x.core[i] ?? 0) - (y.core[i] ?? 0))
  if (!x.pre || !y.pre) return x.pre ? -1 : y.pre ? 1 : 0
  const num = /^[0-9]+$/
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i]
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1
    if (p === q) continue
    if (num.test(p) && num.test(q)) return sign(Number(p) - Number(q))
    if (num.test(p) || num.test(q)) return num.test(p) ? -1 : 1
    return p < q ? -1 : 1
  }
  return 0
}

const bunSemver = (globalThis as { Bun?: { semver: { order(a: string, b: string): -1 | 0 | 1 } } }).Bun?.semver
/** -1, 0 or 1 in semver order: Bun's own where it runs, semverOrder under Node. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  return bunSemver ? bunSemver.order(a, b) : semverOrder(a, b)
}

/**
 * The final release tags among `tags`, newest first: what `update --latest` and auto-update
 * pick from. Betas are left out (a beta is installed by naming it), and so is anything that
 * is not a release tag. Ordered by compareVersions, not git's v:refname, which ranks
 * v2026.12.2-beta.1 above v2026.12.2.
 */
export function releaseTags(tags: string[]): string[] {
  return tags
    .filter(t => RELEASE_TAG.test(t) && !t.includes('-beta.'))
    .sort((a, b) => compareVersions(b.slice(1), a.slice(1)))
}

export interface RepoVersion {
  /** What to report: see the top of this file. */
  version: string
  /** HEAD is exactly on a release tag (says nothing about uncommitted changes). */
  release: boolean
  /** The release tag at HEAD, or the last one before it; null if none. */
  tag: string | null
  /** Tags at HEAD that start `v<digit>` and are not release tags (a typo, or an old-style tag). */
  malformed: string[]
}

const git = (dir: string, args: string[]): string | null => {
  try {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 })
    return r.status === 0 ? r.stdout.trim() : null
  } catch { return null }
}
const highest = (tags: string[]) => tags.filter(t => RELEASE_TAG.test(t)).sort((a, b) => compareVersions(a.slice(1), b.slice(1))).at(-1) ?? null

/** The version of the git checkout at `dir`, from its release tags. */
export function repoVersion(dir: string): RepoVersion {
  const sha = git(dir, ['rev-parse', '--short', 'HEAD'])
  if (!sha) return { version: PLACEHOLDER_VERSION, release: false, tag: null, malformed: [] }
  const atHead = (git(dir, ['tag', '--points-at', 'HEAD', '--list', 'v[0-9]*']) ?? '').split('\n').filter(Boolean)
  const malformed = atHead.filter(t => !RELEASE_TAG.test(t))
  const exact = highest(atHead)
  if (exact) return { version: exact.slice(1), release: true, tag: exact, malformed }
  const last = highest((git(dir, ['tag', '--merged', 'HEAD', '--list', 'v[0-9]*']) ?? '').split('\n'))
  return { version: `${last ? last.slice(1) : '0.0.0'}-dev+${sha}`, release: false, tag: last, malformed }
}
