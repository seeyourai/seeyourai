// "What's new": the releases between the version a computer runs and the one it is offered, newest
// first, each with its notes and its page on GitHub. Pure: commands/release-notes-routes.ts fetches
// the list and this reads it. Nothing here throws on a strange list; an entry that is not a release is skipped.

import { RELEASES } from './binary-install.ts'
import { RELEASE_TAG } from './release-version.ts'
import { semverOrder } from './semver-order.ts'

/** One release in the range. `notes` null = not known (could not be fetched, or the release has none). */
export interface ReleaseNote { version: string; date: string | null; notes: string | null; url: string }

/** The GitHub page of a release. */
export const releasePage = (version: string): string => `${RELEASES}/tag/v${version}`

const NOTES_MAX = 20_000

/**
 * The releases of GitHub's list (GET /releases) that are newer than `from` and no newer than `to`
 * (versions, no "v"), newest first. Drafts and pre-releases are left out, unless they are `to` itself.
 */
export function releasesBetween(list: unknown, from: string, to: string): ReleaseNote[] {
  const out: ReleaseNote[] = []
  for (const x of Array.isArray(list) ? list : []) {
    const j = x as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; body?: unknown; published_at?: unknown }
    if (typeof j.tag_name !== 'string' || !RELEASE_TAG.test(j.tag_name) || j.draft === true) continue
    const version = j.tag_name.slice(1)
    if (j.prerelease === true && version !== to) continue
    if (semverOrder(version, from) <= 0 || semverOrder(version, to) > 0) continue
    const body = typeof j.body === 'string' ? j.body.trim() : ''
    out.push({ version, date: typeof j.published_at === 'string' ? j.published_at.slice(0, 10) : null, notes: body ? body.slice(0, NOTES_MAX) : null, url: releasePage(version) })
  }
  return out.sort((a, b) => semverOrder(b.version, a.version))
}

/** When the list cannot be read: just the version offered, with its link and no notes. */
export const versionOnly = (to: string): ReleaseNote[] => [{ version: to, date: null, notes: null, url: releasePage(to) }]
