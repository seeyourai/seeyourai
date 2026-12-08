// GET /api/harness/releases?from=<version>&to=<version>: what an update would bring, for the page's
// "What's new". The releases newer than `from` up to `to`, newest first, each with its notes (Markdown)
// and its GitHub page. From the same place the update check reads: GitHub's releases API for the
// project, with the mirror (SEEYOURAI_RELEASE_URL) saying nothing of its versions, so there only `to` is
// listed, without notes. The list is asked for at most every 10 minutes. A lookup that fails is
// not an error: the answer is the version and its link with `notes: false`, and the page says so.
// Never part of the Update button. Full access, from our own pages, like the update route.

import { declaredHosts, isOwnOrigin } from '../lib/access/request-guard.ts'
import { releaseSource } from '../lib/core/binary-install.ts'
import { RELEASE_TAG } from '../lib/core/release-version.ts'
import { releasesBetween, versionOnly, type ReleaseNote } from '../lib/core/release-notes.ts'
import { apiHeaders, githubToken } from './update-binary.ts'
import { no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export interface ReleaseNotesDeps {
  fetch?: typeof fetch
  env?: Record<string, string | undefined>
  /** GitHub's API for the releases; default RELEASES_API. */
  api?: string
  token?: () => Promise<{ token: string } | null>
  now?: () => number
}

const EVERY_MS = 10 * 60_000
const cache = new Map<string, { at: number; list: unknown }>()

/** The release list, from cache when asked for in the last 10 minutes. Throws when it cannot be had. */
async function releaseList(api: string, d: ReleaseNotesDeps): Promise<unknown> {
  const now = (d.now ?? Date.now)()
  const hit = cache.get(api)
  if (hit && now - hit.at < EVERY_MS) return hit.list
  const found = await (d.token ?? (() => githubToken(d.env ?? process.env)))().catch(() => null)
  const r = await (d.fetch ?? fetch)(`${api}?per_page=100`, { headers: apiHeaders(found?.token ?? null, 'application/vnd.github+json'), signal: AbortSignal.timeout(15_000) })
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`)
  const list = await r.json()
  cache.set(api, { at: now, list })
  return list
}

export async function releaseNotesRoutes(req: Request, url: URL, ctx: RouteCtx, o: { declared?: readonly string[]; deps?: ReleaseNotesDeps }): Promise<Response | null> {
  if (url.pathname !== '/api/harness/releases') return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (!isOwnOrigin(req, ctx.peerIp, o.declared ?? declaredHosts())) return no('not from this dashboard', 403)
  if (req.method !== 'GET') return no('GET only', 405)
  const from = (url.searchParams.get('from') ?? '').split('+')[0]!
  const to = (url.searchParams.get('to') ?? '').split('+')[0]!
  if (!RELEASE_TAG.test(`v${from}`) || !RELEASE_TAG.test(`v${to}`)) return no('say the range: ?from=<version>&to=<version>', 400)
  const d = o.deps ?? {}
  const source = releaseSource(d.env ?? process.env, d.api)
  if (source.kind === 'folder') return Response.json({ releases: versionOnly(to), notes: false }, nostore)
  try {
    const releases: ReleaseNote[] = releasesBetween(await releaseList(source.api, d), from, to)
    // The list did not hold `to` (more than a page behind, or not published yet): still say what is offered.
    return Response.json(releases.length ? { releases, notes: true } : { releases: versionOnly(to), notes: false }, nostore)
  } catch {
    return Response.json({ releases: versionOnly(to), notes: false }, nostore)
  }
}
