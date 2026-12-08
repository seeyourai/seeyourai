// "What's new": which releases an update brings (pure), and the route that serves them. The list
// is a stub with invented versions and notes: nothing is fetched from the network.

import { describe, expect, test } from 'bun:test'
import { releasesBetween, versionOnly } from '../src/lib/core/release-notes.ts'
import { releaseNotesRoutes, type ReleaseNotesDeps } from '../src/commands/release-notes-routes.ts'
import { whatsNewLabel } from '../src/ui/update-home.ts'

const rel = (v: string, body: string | null, o: Record<string, unknown> = {}) => ({ tag_name: `v${v}`, body, published_at: '2030-02-03T10:00:00Z', draft: false, prerelease: false, ...o })
const LIST = [
  rel('2030.1.4', 'Fourth: **faster** thing'),
  rel('2030.1.3', ''),
  rel('2030.1.5-beta.1', 'beta', { prerelease: true }),
  rel('2030.1.2', 'Second', { draft: true }),
  rel('2030.1.1', 'First'),
  rel('2029.12.9', 'Old'),
  { tag_name: 'nightly', body: 'x' },
]

describe('releasesBetween', () => {
  test('newer than from, up to to, newest first; drafts, betas and non-releases left out', () => {
    const r = releasesBetween(LIST, '2029.12.9', '2030.1.4')
    expect(r.map(x => x.version)).toEqual(['2030.1.4', '2030.1.3', '2030.1.1'])
    expect(r[0]).toEqual({ version: '2030.1.4', date: '2030-02-03', notes: 'Fourth: **faster** thing', url: 'https://github.com/seeyourai/seeyourai/releases/tag/v2030.1.4' })
    expect(r[1]!.notes).toBeNull()
  })
  test('a range that holds nothing, and a list that is not a list', () => {
    expect(releasesBetween(LIST, '2030.1.4', '2030.1.4')).toEqual([])
    expect(releasesBetween({ message: 'rate limited' }, '2029.12.9', '2030.1.4')).toEqual([])
  })
  test('versionOnly is the offered version with its link', () => {
    expect(versionOnly('2030.1.4')).toEqual([{ version: '2030.1.4', date: null, notes: null, url: 'https://github.com/seeyourai/seeyourai/releases/tag/v2030.1.4' }])
  })
})

test('the button says how many versions', () => {
  expect(whatsNewLabel(null)).toBe("What's new")
  expect(whatsNewLabel(1)).toBe("What's new (1 version)")
  expect(whatsNewLabel(3)).toBe("What's new (3 versions)")
})

describe('GET /api/harness/releases', () => {
  let n = 0
  const get = async (q: string, d: ReleaseNotesDeps, access: 'full' | 'login' = 'full') => {
    const url = new URL(`http://127.0.0.1/api/harness/releases${q}`)
    const r = await releaseNotesRoutes(new Request(url.href, { headers: { host: '127.0.0.1' } }), url, { access }, { deps: { env: {}, token: async () => null, ...d } })
    return r!
  }
  const api = () => `https://releases.example/${++n}`

  test('serves the range from the list, asking once within ten minutes', async () => {
    const asked: string[] = []
    let t = 1_000
    const d: ReleaseNotesDeps = { api: api(), now: () => t, fetch: (async (u: string) => { asked.push(u); return Response.json(LIST) }) as unknown as typeof fetch }
    const a = await (await get('?from=2029.12.9&to=2030.1.4', d)).json() as { releases: { version: string }[]; notes: boolean }
    expect(a.notes).toBe(true)
    expect(a.releases.map(r => r.version)).toEqual(['2030.1.4', '2030.1.3', '2030.1.1'])
    await get('?from=2030.1.1&to=2030.1.4', d)
    expect(asked).toHaveLength(1)
    t += 11 * 60_000
    await get('?from=2030.1.1&to=2030.1.4', d)
    expect(asked).toHaveLength(2)
  })

  test('a list that cannot be had still gives the version and its link, never an error', async () => {
    const d: ReleaseNotesDeps = { api: api(), fetch: (async () => { throw new Error('offline') }) as unknown as typeof fetch }
    const r = await get('?from=2029.12.9&to=2030.1.4', d)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ releases: versionOnly('2030.1.4'), notes: false })
    const limited: ReleaseNotesDeps = { api: api(), fetch: (async () => new Response('no', { status: 403 })) as unknown as typeof fetch }
    expect(((await (await get('?from=2029.12.9&to=2030.1.4', limited)).json()) as { notes: boolean }).notes).toBe(false)
  })

  test('a mirror (SEEYOURAI_RELEASE_URL) lists only the version offered, and fetches nothing', async () => {
    const d: ReleaseNotesDeps = { env: { SEEYOURAI_RELEASE_URL: 'https://mirror.example/r' }, fetch: (async () => { throw new Error('no network') }) as unknown as typeof fetch }
    expect(await (await get('?from=2029.12.9&to=2030.1.4', d)).json()).toEqual({ releases: versionOnly('2030.1.4'), notes: false })
  })

  test('needs full access and a real range', async () => {
    const d: ReleaseNotesDeps = { api: api(), fetch: (async () => Response.json(LIST)) as unknown as typeof fetch }
    expect((await get('?from=2029.12.9&to=2030.1.4', d, 'login')).status).toBe(403)
    expect((await get('?from=x&to=2030.1.4', d)).status).toBe(400)
    expect((await get('', d)).status).toBe(400)
  })
})
