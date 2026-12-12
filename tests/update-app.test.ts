// The release's Android app, fetched for the dashboard to offer (src/commands/update-app.ts):
// with injected responses for a release's API JSON and
// a folder of its files, as SEEYOURAI_RELEASE_URL names one. A temp folder is the seeyourai home
// and another the binary's; the "binaries" are shell scripts that print their version. Nothing
// here reaches the network, launchd or a real dashboard.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ANDROID_APK_ASSET, androidVersionCode } from '../src/lib/core/android-version.ts'
import { androidBuild } from '../src/commands/android-routes.ts'
import { describeAppOffer, offerCheckoutApp, offerReleaseApp, offeredApkFile, runAppFetch } from '../src/commands/update-app.ts'
import { findRelease, runBinaryUpdate, type BinaryUpdateDeps, type FoundRelease } from '../src/commands/update-binary.ts'
import { releaseSource } from '../src/lib/core/binary-install.ts'
import { EXIT } from '../src/commands/update-run.ts'
import { execCapture } from '../src/lib/system/proc.ts'
import { mkdtempSync } from './tmp'

const sha = (b: string | Uint8Array) => new Bun.CryptoHasher('sha256').update(b).digest('hex')
const script = (version: string) => `#!/bin/sh\ncase "$1" in version) echo "seeyourai ${version}" ;; *) exit 3 ;; esac\n`
const BIN = 'seeyourai-linux-x64'
/** A stand-in APK: bytes, big enough to come in several chunks. */
const apkOf = (version: string) => `PK-apk-${version}-`.repeat(40_000)

let root: string, home: string, binary: string
const base = 'https://releases.example.invalid'
/** The folder's files, by name; what is missing answers 404. */
let files: Record<string, string>
/** The API's release: its tag and which of the folder's files it lists. */
let ghTag: string
let ghAssets: string[]
let seen: string[]

const release = (version: string, o: { apk?: boolean; sums?: string } = {}) => {
  const apk = apkOf(version)
  files = { [BIN]: script(version), ...(o.apk === false ? {} : { [ANDROID_APK_ASSET]: apk }) }
  files.SHA256SUMS = o.sums ?? [`${sha(files[BIN]!)}  ${BIN}`, ...(o.apk === false ? [] : [`${sha(apk)}  ${ANDROID_APK_ASSET}`])].join('\n') + '\n'
  ghTag = `v${version}`
  ghAssets = Object.keys(files)
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-appupd-')))
  home = join(root, 'home')
  mkdirSync(join(root, 'bin'), { recursive: true })
  mkdirSync(home, { recursive: true })
  binary = join(root, 'bin', 'seeyourai')
  writeFileSync(binary, script('2026.12.1'), { mode: 0o755 })
  seen = []
  release('2026.12.2')
})
const http = Object.assign(async (url: string | URL | Request, _init?: RequestInit) => {
  const u = new URL(url instanceof Request ? url.url : url)
  seen.push(u.pathname)
  const p = u.pathname.split('/').filter(Boolean)
  if (p.slice(0, 5).join('/') === 'repos/o/r/releases/tags' || p.join('/') === 'repos/o/r/releases/latest') {
    if (p[5] && decodeURIComponent(p[5]) !== ghTag) return new Response('{"message":"Not Found"}', { status: 404 })
    return Response.json({ tag_name: ghTag, assets: ghAssets.map(n => ({ name: n, url: `${base}/api/${n}`, browser_download_url: `${base}/folder/${n}` })) })
  }
  if (p[0] === 'folder') {
    const f = files[p[1]!]
    if (f === undefined) return new Response('', { status: 404 })
    return new Response(f)
  }
  return new Response('', { status: 404 })
}, { preconnect: fetch.preconnect })
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const api = () => `${base}/repos/o/r/releases`
const folderRel = (): FoundRelease => ({ version: null, where: 'folder', file: n => ({ api: null, browser: `${base}/folder/${n}` }), token: null })
const githubRel = (tag = ghTag) => findRelease(releaseSource({}, api()), tag, { token: async () => null, fetch: http })
const androidDir = () => join(home, 'android')
const apkDownloads = () => seen.filter(s => s.endsWith(`/${ANDROID_APK_ASSET}`))
/** An offer already there, as publish-local.sh writes one. */
const offerExisting = (versionCode: number, versionName: string) => {
  mkdirSync(androidDir(), { recursive: true })
  const body = `local build ${versionName}`
  const file = offeredApkFile(versionName)
  writeFileSync(join(androidDir(), file), body)
  writeFileSync(join(androidDir(), 'latest.json'), JSON.stringify({ versionCode, versionName, sha256: sha(body), size: body.length, file }))
  return file
}

describe('offerReleaseApp', () => {
  test('the release has it: checked, put in place with a latest.json the dashboard serves', async () => {
    const r = await offerReleaseApp(folderRel(), '2026.12.2', home, { fetch: http })
    const apk = apkOf('2026.12.2')
    expect(r).toEqual({ kind: 'offered', build: { versionCode: 26120299, versionName: '2026.12.2', sha256: sha(apk), size: apk.length, file: 'seeyourai-2026.12.2.apk' } })
    expect(readdirSync(androidDir()).sort()).toEqual(['latest.json', 'seeyourai-2026.12.2.apk'])
    expect(readFileSync(join(androidDir(), 'seeyourai-2026.12.2.apk'), 'utf8')).toBe(apk)
    // Exactly what android-routes.ts reads, and the code is the function's.
    const served = await androidBuild(home)
    expect(served).toMatchObject({ build: { versionCode: androidVersionCode('2026.12.2'), versionName: '2026.12.2', sha256: sha(apk) } })
    expect(describeAppOffer(r, '2026.12.2')).toContain('is on offer')
  })

  test('through GitHub’s API too; a beta keeps its suffix', async () => {
    release('2026.12.3-beta.1')
    const r = await offerReleaseApp(await githubRel(), '2026.12.3-beta.1', home, { fetch: http })
    expect(r).toMatchObject({ kind: 'offered', build: { versionCode: 26120301, versionName: '2026.12.3-beta.1', file: 'seeyourai-2026.12.3-beta.1.apk' } })
  })

  test('a release without the app: one quiet line, nothing downloaded, the offer left as it is', async () => {
    const mine = offerExisting(7, '0.4.1')
    release('2026.12.2', { apk: false })
    const r = await offerReleaseApp(await githubRel(), '2026.12.2', home, { fetch: http })
    expect(r).toEqual({ kind: 'absent' })
    expect(describeAppOffer(r, '2026.12.2')).toBe('app: release 2026.12.2 carries no Android app; what is on offer stays as it is.')
    expect(seen.filter(s => s.startsWith('/folder/'))).toEqual([]) // GitHub lists no such asset: nothing asked for
    // A folder cannot list: its SHA256SUMS has no line for it, and the APK is never asked for.
    expect(await offerReleaseApp(folderRel(), '2026.12.2', home, { fetch: http })).toEqual({ kind: 'absent' })
    expect(apkDownloads()).toEqual([])
    expect(readdirSync(androidDir()).sort()).toEqual(['latest.json', mine])
    expect(await androidBuild(home)).toMatchObject({ build: { versionCode: 7 } })
  })

  test('a download that does not match SHA256SUMS: refused, nothing changed, no temporary file left', async () => {
    const mine = offerExisting(7, '0.4.1')
    const before = readFileSync(join(androidDir(), 'latest.json'), 'utf8')
    release('2026.12.2', { sums: `${sha('something else')}  ${ANDROID_APK_ASSET}\n` })
    const r = await offerReleaseApp(folderRel(), '2026.12.2', home, { fetch: http })
    expect(r.kind).toBe('failed')
    expect(describeAppOffer(r, '2026.12.2')).toContain(`${ANDROID_APK_ASSET} does not match SHA256SUMS`)
    expect(readdirSync(androidDir()).sort()).toEqual(['latest.json', mine])
    expect(readFileSync(join(androidDir(), 'latest.json'), 'utf8')).toBe(before)
  })

  test('a download that breaks off part way: the offer before it stays whole', async () => {
    const mine = offerExisting(7, '0.4.1')
    // The APK's body breaks off part way (the server's own stream is fine; the client's is cut).
    const cut: typeof fetch = Object.assign(async (url: string | URL | Request, init?: RequestInit) => {
      const r = await http(url, init)
      if (!String(url).endsWith(ANDROID_APK_ASSET)) return r
      const half = new Uint8Array(await r.arrayBuffer()).slice(0, 100_000)
      let sent = false
      return new Response(new ReadableStream({ pull(c) { if (!sent) { sent = true; c.enqueue(half) } else c.error(new Error('connection reset')) } }))
    }, { preconnect: fetch.preconnect })
    const r = await offerReleaseApp(folderRel(), '2026.12.2', home, { fetch: cut })
    expect(describeAppOffer(r, '2026.12.2')).toContain('connection reset')
    expect(r.kind).toBe('failed')
    expect(readdirSync(androidDir()).sort()).toEqual(['latest.json', mine])
    expect(await androidBuild(home)).toMatchObject({ build: { versionCode: 7, file: mine } })
  })

  test('an older offer is replaced and its APK kept; the same one again downloads nothing', async () => {
    const old = offerExisting(7, '0.4.1')
    expect((await offerReleaseApp(folderRel(), '2026.12.2', home, { fetch: http })).kind).toBe('offered')
    expect(readdirSync(androidDir()).sort()).toEqual(['latest.json', old, 'seeyourai-2026.12.2.apk'].sort())
    seen = []
    const again = await offerReleaseApp(folderRel(), '2026.12.2', home, { fetch: http })
    expect(again.kind).toBe('current')
    expect(apkDownloads()).toEqual([])
    // The next release replaces it.
    release('2026.12.3')
    expect((await offerReleaseApp(folderRel(), '2026.12.3', home, { fetch: http })).kind).toBe('offered')
    // The previous release's APK stays; the one before it (a release APK, by its exact name) goes; a build of your own stays.
    expect(readdirSync(androidDir()).sort()).toEqual(['latest.json', old, 'seeyourai-2026.12.2.apk', 'seeyourai-2026.12.3.apk'].sort())
    release('2026.12.4')
    writeFileSync(join(androidDir(), 'seeyourai-notes.apk'), 'mine')
    expect((await offerReleaseApp(folderRel(), '2026.12.4', home, { fetch: http })).kind).toBe('offered')
    expect(readdirSync(androidDir()).sort()).toEqual(['latest.json', old, 'seeyourai-2026.12.3.apk', 'seeyourai-2026.12.4.apk', 'seeyourai-notes.apk'].sort())
  })

  test('the versionCode mapping the offer writes is the build scheme', async () => {
    expect(androidVersionCode('2026.12.91')).toBe(26129199)
    release('2026.12.91')
    const r = await offerReleaseApp(folderRel(), '2026.12.91', home, { fetch: http })
    expect(r).toMatchObject({ kind: 'offered', build: { versionCode: 26129199, versionName: '2026.12.91' } })
    expect(JSON.parse(readFileSync(join(androidDir(), 'latest.json'), 'utf8'))).toMatchObject({ versionCode: 26129199, versionName: '2026.12.91', file: 'seeyourai-2026.12.91.apk' })
  })

  test('a checkout on a release tag offers that release app; off a release, nothing is fetched', async () => {
    const repo = join(root, 'repo')
    mkdirSync(repo)
    const g = (...a: string[]) => Bun.spawnSync(['git', '-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a])
    g('init', '-q'); g('commit', '-q', '--allow-empty', '-m', 'x'); g('tag', 'v2026.12.2')
    const line = await offerCheckoutApp(repo, home, { api: api(), fetch: http, token: async () => null })
    expect(line).toContain('2026.12.2')
    expect(line).toContain('on offer')
    expect(await androidBuild(home)).toMatchObject({ build: { versionName: '2026.12.2', versionCode: 26120299 } })
    g('commit', '-q', '--allow-empty', '-m', 'y')
    seen = []
    expect(await offerCheckoutApp(repo, home, { api: api(), fetch: http })).toContain('not on a release')
    expect(seen).toEqual([])
    // A failure is a line, not a throw.
    g('tag', 'v2026.12.9')
    expect(await offerCheckoutApp(repo, home, { api: api(), fetch: http, token: async () => null })).toContain('was not fetched')
  })

  test('a newer offer is kept without a download, unless asked to replace it', async () => {
    const mine = offerExisting(99_000_000, '9.9.9')
    const r = await offerReleaseApp(folderRel(), '2026.12.2', home, { fetch: http })
    expect(r).toMatchObject({ kind: 'kept', build: { versionCode: 99_000_000 } })
    expect(describeAppOffer(r, '2026.12.2')).toContain('newer than 2026.12.2')
    expect(seen).toEqual([])
    expect(readdirSync(androidDir()).sort()).toEqual(['latest.json', mine])
    expect(await offerReleaseApp(folderRel(), '2026.12.2', home, { replaceNewer: true, fetch: http })).toMatchObject({ kind: 'offered' })
    expect(readdirSync(androidDir()).sort()).toEqual(['latest.json', mine, 'seeyourai-2026.12.2.apk'].sort())
  })

  test('not a release (a dev build): nothing to name, nothing asked of the network', async () => {
    const r = await offerReleaseApp(folderRel(), '2026.12.2-dev+abc1234', home, { fetch: http })
    expect(r.kind).toBe('skipped')
    expect(seen).toEqual([])
    expect(existsSync(androidDir())).toBe(false)
  })
})

// --- inside `seeyourai update` ----------------------------------------------------------

const deps = (over: Partial<BinaryUpdateDeps> = {}): BinaryUpdateDeps & { lines: string[] } => {
  const lines: string[] = []
  return {
    lines,
    out: l => lines.push(l),
    env: { SEEYOURAI_RELEASE_URL: `${base}/folder` },
    api: api(),
    fetch: http,
    token: async () => null,
    exec: (cmd, x) => execCapture(cmd, x),
    platform: 'linux',
    arch: 'x64',
    daemon: async () => ({ service: false, why: 'not a service here' }),
    runningBots: async () => [],
    onSignal: () => () => {},
    app: async (rel, v, x) => describeAppOffer(await offerReleaseApp(rel, v, home, { ...x, fetch: http }), v),
    ...over,
  }
}
const update = (d: BinaryUpdateDeps, o: { current?: string; tag?: string } = {}) =>
  runBinaryUpdate({ home, dir: binary, binary, current: o.current ?? '2026.12.1', tag: o.tag }, d)

describe('seeyourai update, binary install, and the app', () => {
  test('an update offers the same release’s app', async () => {
    const d = deps()
    expect(await update(d)).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    expect(d.lines.join('\n')).toContain('app: the Android app 2026.12.2 (versionCode 26120299) is on offer')
    expect(await androidBuild(home)).toMatchObject({ build: { versionName: '2026.12.2' } })
  })

  test('the app failing cannot fail the update or roll it back', async () => {
    release('2026.12.2', { sums: `${sha(script('2026.12.2'))}  ${BIN}\n${sha('wrong')}  ${ANDROID_APK_ASSET}\n` })
    const d = deps()
    expect(await update(d)).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    expect(d.lines.join('\n')).toContain('app: the Android app was not fetched')
    expect(d.lines.join('\n')).toContain('Updated: 2026.12.1 → 2026.12.2.')
    // Even a step that throws.
    writeFileSync(binary, script('2026.12.1'))
    const t = deps({ app: async () => { throw new Error('boom') } })
    expect(await update(t)).toBe(EXIT.ok)
    expect(t.lines.join('\n')).toContain('app: the Android app was not fetched (boom)')
    expect(readdirSync(join(root, 'bin'))).toEqual(['seeyourai'])
  })

  test('a release without the app: the update is the same, with one quiet line', async () => {
    release('2026.12.2', { apk: false })
    const d = deps()
    expect(await update(d)).toBe(EXIT.ok)
    expect(d.lines.filter(l => l.startsWith('app:'))).toEqual(['app: release 2026.12.2 carries no Android app; what is on offer stays as it is.'])
  })

  test('already current: the app is still topped up, so a release whose app came late is picked up', async () => {
    writeFileSync(binary, script('2026.12.2'))
    const d = deps()
    expect(await update(d, { current: '2026.12.2' })).toBe(EXIT.ok)
    expect(d.lines.join('\n')).toContain('already v2026.12.2')
    expect(await androidBuild(home)).toMatchObject({ build: { versionName: '2026.12.2' } })
  })

  test('an already-current managed binary refuses to publish after enrollment is revoked', async () => {
    writeFileSync(binary, script('2026.12.2'))
    const d = deps({ authorize: async () => { throw new Error('example enrollment revoked') } })
    expect(await update(d, { current: '2026.12.2' })).toBe(EXIT.error)
    expect(d.lines.join('\n')).toContain('worker update authorization failed')
    expect(await androidBuild(home)).toBeNull()
    expect(seen.some(path => path.endsWith(ANDROID_APK_ASSET))).toBe(false)
  })

  test('the staged APK is discarded if enrollment is revoked before publication', async () => {
    writeFileSync(binary, script('2026.12.2'))
    let checks = 0
    const d = deps({ authorize: async () => { if (++checks === 2) throw new Error('example enrollment revoked') } })
    expect(await update(d, { current: '2026.12.2' })).toBe(EXIT.ok)
    expect(checks).toBe(2)
    expect(d.lines.join('\n')).toContain('example enrollment revoked')
    expect(await androidBuild(home)).toBeNull()
    expect(readdirSync(androidDir())).toEqual([])
  })

  test('a deliberate downgrade offers that release’s app over the newer one; an update never does', async () => {
    offerExisting(androidVersionCode('2026.12.3')!, '2026.12.3')
    writeFileSync(binary, script('2026.12.3'))
    const d = deps()
    expect(await update(d, { current: '2026.12.3', tag: 'v2026.12.2' })).toBe(EXIT.ok)
    expect(d.lines.join('\n')).toContain('Downgraded: 2026.12.3 → 2026.12.2.')
    expect(await androidBuild(home)).toMatchObject({ build: { versionName: '2026.12.2' } })
    // An update to an older release than what is offered keeps the offer.
    offerExisting(99_000_000, '9.9.9')
    writeFileSync(binary, script('2026.12.1'))
    const u = deps()
    expect(await update(u)).toBe(EXIT.ok)
    expect(u.lines.join('\n')).toContain('app: kept the Android app on offer, 9.9.9')
  })

  test('--check fetches nothing for the app', async () => {
    const d = deps()
    expect(await runBinaryUpdate({ home, dir: binary, binary, current: '2026.12.1', check: true }, d)).toBe(EXIT.ok)
    expect(apkDownloads()).toEqual([])
    expect(existsSync(androidDir())).toBe(false)
  })
})

describe('seeyourai update --app', () => {
  const fetchDeps = (env: Record<string, string>) => {
    const lines: string[] = []
    return { lines, d: { out: (l: string) => lines.push(l), env, api: api(), fetch: http, token: async () => null, exec: (cmd: string[], x?: { timeoutMs?: number }) => execCapture(cmd, x), platform: 'linux', arch: 'x64' } }
  }

  test('from GitHub: the release installed now', async () => {
    const { lines, d } = fetchDeps({})
    expect(await runAppFetch({ home, binary, current: '2026.12.2' }, d)).toBe(0)
    expect(seen).toContain('/repos/o/r/releases/tags/v2026.12.2')
    expect(lines.join('\n')).toContain('is on offer')
    expect(await androidBuild(home)).toMatchObject({ build: { versionName: '2026.12.2' } })
  })

  test('from a folder: only when it holds the release installed now', async () => {
    const { lines, d } = fetchDeps({ SEEYOURAI_RELEASE_URL: `${base}/folder` })
    expect(await runAppFetch({ home, binary, current: '2026.12.1' }, d)).toBe(1)
    expect(lines.join('\n')).toContain('the folder holds release 2026.12.2, and this is 2026.12.1')
    expect(existsSync(androidDir())).toBe(false)
    expect(await runAppFetch({ home, binary, current: '2026.12.2' }, d)).toBe(0)
    expect(await androidBuild(home)).toMatchObject({ build: { versionName: '2026.12.2' } })
    expect(readdirSync(join(root, 'bin'))).toEqual(['seeyourai']) // the binary it ran to tell is gone
  })

  test('a release without the app, a dev build, a newer offer (and --force)', async () => {
    release('2026.12.2', { apk: false })
    const a = fetchDeps({})
    expect(await runAppFetch({ home, binary, current: '2026.12.2' }, a.d)).toBe(1)
    expect(a.lines.at(-1)).toContain('carries no Android app')
    const dev = fetchDeps({})
    expect(await runAppFetch({ home, binary, current: '2026.12.2-dev+abc1234' }, dev.d)).toBe(1)
    expect(dev.lines.join('\n')).toContain('not a release')
    release('2026.12.2')
    offerExisting(99_000_000, '9.9.9')
    const k = fetchDeps({})
    expect(await runAppFetch({ home, binary, current: '2026.12.2' }, k.d)).toBe(0)
    expect(k.lines.at(-1)).toContain('kept the Android app on offer')
    expect(await runAppFetch({ home, binary, current: '2026.12.2', force: true }, k.d)).toBe(0)
    expect(await androidBuild(home)).toMatchObject({ build: { versionName: '2026.12.2' } })
  })
})
