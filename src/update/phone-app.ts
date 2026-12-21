// The Android app of a release, offered by this computer's dashboard: a binary install fetches
// `seeyourai-android.apk` of the SAME release it runs, so the phone app updates itself from the
// dashboard (android-routes.ts) and More links to it.
//
//   when    after `seeyourai update` of a checkout that now sits on a release tag (offerCheckoutApp),
//           after `seeyourai update` puts a release's binary in place, and when it finds the
//           binary already current (so a release whose app came late is picked up on the next
//           run); `seeyourai update --app` on its own; install.sh --binary after a first install
//   from    the same place the binary came from: GitHub's release or the folder
//           SEEYOURAI_RELEASE_URL names
//   check   the APK's line in that release's SHA256SUMS; the download is streamed to a temporary
//           file in <home>/android/ and hashed as it goes, never held in memory
//   offer   rename the APK in under its own name, then write latest.json (temporary file +
//           rename): the offer switches in that one rename. The previous offer's APK is kept;
//           older release APKs are removed after, by exact name (pruneOlderApks)
//   version versionName = the release, versionCode = androidVersionCode(release): what the
//           release workflow built the APK with (it checks the APK says so)
//
// Never replaced: an offer with a HIGHER versionCode than this release's (a newer release, or
// your own build published with a higher code) is kept, unless `replaceNewer` (an update that
// is a deliberate downgrade of the binary, or `update --app --force`): then this release's app
// goes on offer, for phones set up from now on; a phone that already runs the newer app keeps
// it, since Android installs no lower versionCode as an update.
//
// None of this can fail an update. A release without the app (older ones, or one whose app job
// failed) is one quiet line and the offer is left as it is; any other trouble is one line too,
// with the temporary file removed. A checkout between releases (no release tag at HEAD) has no
// release app: it builds its own (apps/android/README.md).

import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ANDROID_APK_ASSET, androidVersionCode } from '../lib/core/android-version.ts'
import { noAssetFor, releaseAsset, releaseSource, sha256Of, SUMS_ASSET } from '../lib/core/binary-install.ts'
import { isReleaseVersion, repoVersion } from '../lib/core/release-version.ts'
import { ANDROID_DIR, ANDROID_LATEST_FILE, MAX_APK_BYTES, androidBuild, type AndroidBuild } from '../commands/android-routes.ts'
import { download, findRelease, stageBinary, type Exec, type FoundRelease, type ReleaseDeps } from './binary.ts'

export type AppOffer =
  /** This release's app is on offer now. */
  | { kind: 'offered'; build: AndroidBuild }
  /** It already was: nothing downloaded. */
  | { kind: 'current'; build: AndroidBuild }
  /** A newer build is on offer and stays. */
  | { kind: 'kept'; build: AndroidBuild }
  /** The release carries no app (or no checksum line for it): the offer is left as it is. */
  | { kind: 'absent' }
  /** Not a release version: no app to name. */
  | { kind: 'skipped'; why: string }
  /** Something went wrong; the offer is left as it is. */
  | { kind: 'failed'; why: string }

export interface AppOfferOpts {
  /** Offer this release's app even over one with a higher versionCode. */
  replaceNewer?: boolean
  fetch?: typeof fetch
  signal?: AbortSignal
  authorize?: () => Promise<void>
}

/** The file name of a release's APK in <home>/android/ (android-routes.ts accepts letters, digits, . _ -). */
export const offeredApkFile = (versionName: string) => `seeyourai-${versionName.replace(/[^A-Za-z0-9._-]/g, '-')}.apk`

/** One line for the output, `app: …`. */
export function describeAppOffer(r: AppOffer, version: string): string {
  switch (r.kind) {
    case 'offered': return `app: the Android app ${r.build.versionName} (versionCode ${r.build.versionCode}) is on offer: the phone app updates from it, and More links to it.`
    case 'current': return `app: the Android app ${r.build.versionName} is already on offer.`
    case 'kept': return `app: kept the Android app on offer, ${r.build.versionName} (versionCode ${r.build.versionCode}): it is newer than ${version}'s.`
    case 'absent': return `app: release ${version} carries no Android app; what is on offer stays as it is.`
    case 'skipped': return `app: ${r.why}`
    case 'failed': return `app: the Android app was not fetched (${r.why}); what is on offer stays as it is. Try again with: seeyourai update --app`
  }
}

/** Offer release `version`'s app (found in `rel`) from `home`. Never throws. */
export async function offerReleaseApp(rel: FoundRelease, version: string, home: string, o: AppOfferOpts = {}): Promise<AppOffer> {
  try {
    return await offer(rel, version, home, o)
  } catch (e) {
    return { kind: 'failed', why: e instanceof Error ? e.message : String(e) }
  }
}

async function offer(rel: FoundRelease, version: string, home: string, o: AppOfferOpts): Promise<AppOffer> {
  const http = o.fetch ?? fetch
  if (!isReleaseVersion(version)) return { kind: 'skipped', why: `${version} is not a release, so there is no release app for it` }
  const versionCode = androidVersionCode(version)
  if (versionCode === null) return { kind: 'skipped', why: `${version} has no app versionCode (src/lib/core/android-version.ts)` }
  const apkFile = rel.file(ANDROID_APK_ASSET)
  const sumsFile = rel.file(SUMS_ASSET)
  if (!apkFile || !sumsFile) return { kind: 'absent' }

  const dir = join(home, ANDROID_DIR)
  const found = await androidBuild(home)
  // A broken offer (a missing APK, a wrong size) is replaced; its files are not ours to remove.
  const prev = found && !('problem' in found) ? found.build : null
  if (prev && prev.versionCode > versionCode && !o.replaceNewer) return { kind: 'kept', build: prev }

  const s = await download(sumsFile, rel.token, http, o.signal)
  if (s.status === 404) { await s.body?.cancel().catch(() => {}); return { kind: 'absent' } }
  if (!s.ok) throw new Error(`could not download ${SUMS_ASSET} (HTTP ${s.status})`)
  const want = sha256Of(await s.text(), ANDROID_APK_ASSET)
  // An app job uploads the APK before its SHA256SUMS line: until then, the release has no app.
  if (!want) return { kind: 'absent' }
  if (prev && prev.versionCode === versionCode && prev.sha256 === want) return { kind: 'current', build: prev }

  const file = offeredApkFile(version)
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `.${file}.download.${process.pid}.${randomBytes(4).toString('hex')}`)
  const tmpJson = `${tmp}.json`
  try {
    const r = await download(apkFile, rel.token, http, o.signal)
    if (r.status === 404) { await r.body?.cancel().catch(() => {}); return { kind: 'absent' } }
    if (!r.ok || !r.body) throw new Error(`could not download ${ANDROID_APK_ASSET} (HTTP ${r.status})`)
    const length = Number(r.headers.get('content-length') ?? '0')
    if (length > MAX_APK_BYTES) { await r.body.cancel().catch(() => {}); throw new Error(`${ANDROID_APK_ASSET} is ${length} bytes, over ${MAX_APK_BYTES}`) }
    // Streamed: to the file and the hash a chunk at a time.
    const hash = new Bun.CryptoHasher('sha256')
    const sink = Bun.file(tmp).writer()
    let size = 0
    try {
      for await (const chunk of r.body) {
        size += chunk.byteLength
        if (size > MAX_APK_BYTES) throw new Error(`${ANDROID_APK_ASSET} is over ${MAX_APK_BYTES} bytes`)
        hash.update(chunk)
        sink.write(chunk)
      }
    } finally {
      await sink.end()
    }
    const got = hash.digest('hex')
    if (got !== want) throw new Error(`${ANDROID_APK_ASSET} does not match ${SUMS_ASSET} (got ${got}, expected ${want})`)
    if (size < 1) throw new Error(`${ANDROID_APK_ASSET} is empty`)
    const build: AndroidBuild = { versionCode, versionName: version, sha256: want, size, file }
    writeFileSync(tmpJson, JSON.stringify(build) + '\n')
    await o.authorize?.()
    o.signal?.throwIfAborted()
    // The APK under its own name first (nothing names it yet), then the offer switches in one rename.
    renameSync(tmp, join(dir, file))
    renameSync(tmpJson, join(dir, ANDROID_LATEST_FILE))
    pruneOlderApks(dir, file, prev?.file ?? null, versionCode)
    return { kind: 'offered', build }
  } finally {
    rmSync(tmp, { force: true })
    rmSync(tmpJson, { force: true })
  }
}

/**
 * After a new offer: keep the new APK and the one it replaced (a phone may still be fetching it),
 * and remove older release APKs, by exact name only. A name counts only when it is exactly what
 * offeredApkFile gives a release version whose versionCode is lower than this one's; anything else
 * in the folder (your own builds, other files) is never touched.
 */
function pruneOlderApks(dir: string, keepNew: string, keepPrev: string | null, newCode: number): void {
  let names: string[]
  try { names = readdirSync(dir) } catch { return }
  for (const name of names) {
    if (name === keepNew || name === keepPrev) continue
    const m = /^seeyourai-(.+)\.apk$/.exec(name)
    if (!m || !isReleaseVersion(m[1]!) || offeredApkFile(m[1]!) !== name) continue
    const code = androidVersionCode(m[1]!)
    if (code !== null && code < newCode) rmSync(join(dir, name), { force: true })
  }
}

/**
 * After a checkout install's update: offer the app of the release the checkout is now on (its
 * HEAD carries a release tag). A checkout between releases has no release app: one line, nothing
 * fetched. Never throws; the line is for the output.
 */
export async function offerCheckoutApp(dir: string, home: string, d: ReleaseDeps & { signal?: AbortSignal; authorize?: () => Promise<void> } = {}): Promise<string> {
  try {
    const v = repoVersion(dir)
    if (!v.release) return `app: this checkout (${v.version}) is not on a release, so there is no release app to offer; build it yourself (apps/android/README.md).`
    const rel = await findRelease(releaseSource(d.env ?? process.env, d.api), v.tag!, d)
    return describeAppOffer(await offerReleaseApp(rel, v.version, home, { fetch: d.fetch, signal: d.signal, authorize: d.authorize }), v.version)
  } catch (e) {
    return `app: the Android app was not fetched (${e instanceof Error ? e.message : String(e)}); what is on offer stays as it is. Try again with: seeyourai update --app`
  }
}

export interface AppFetchOpts {
  home: string
  /** The installed binary, and the version it is. */
  binary: string
  current: string
  /** Offer it even over a newer build. */
  force?: boolean
}

export interface AppFetchDeps extends ReleaseDeps {
  out: (line: string) => void
  platform?: string
  arch?: string
  exec?: Exec
}

/**
 * `seeyourai update --app` in a binary install: fetch and offer the app of the release this
 * binary is. A folder (SEEYOURAI_RELEASE_URL) says its version only through its binary, which is
 * downloaded and run to tell (as `update --check` does), and must be this one. Exit code: 0 =
 * on offer (or a newer one kept), 1 = not.
 */
export async function runAppFetch(o: AppFetchOpts, d: AppFetchDeps): Promise<number> {
  const say = d.out
  if (!isReleaseVersion(o.current)) {
    say(`app: this seeyourai is ${o.current}, not a release, so there is no release app for it. Build the app yourself (apps/android/README.md).`)
    return 1
  }
  const source = releaseSource(d.env ?? process.env, d.api)
  let rel: FoundRelease
  try {
    rel = await findRelease(source, `v${o.current}`, d, say)
    if (source.kind === 'folder') {
      const asset = releaseAsset(d.platform ?? process.platform, d.arch ?? process.arch)
      if (!asset) throw new Error(noAssetFor(d.platform ?? process.platform, d.arch ?? process.arch))
      say(`app: ${source.base} says its release through its binary: downloading it to tell…`)
      const staged = await stageBinary(rel, asset, o.binary, null, { fetch: d.fetch, exec: d.exec, platform: d.platform })
      rmSync(staged.path, { force: true })
      if (staged.version !== o.current) throw new Error(`the folder holds release ${staged.version}, and this is ${o.current}: run seeyourai update first`)
    }
  } catch (e) {
    say(`app: the Android app was not fetched: ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }
  say(`app: looking for the Android app of ${o.current} in ${rel.where}…`)
  const r = await offerReleaseApp(rel, o.current, o.home, { replaceNewer: o.force, fetch: d.fetch })
  say(describeAppOffer(r, o.current))
  return r.kind === 'offered' || r.kind === 'current' || r.kind === 'kept' ? 0 : 1
}
