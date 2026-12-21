// The Android app's newest build, served by this dashboard so the app can update itself from it,
// and so a person can download it from a link on the dashboard.
//
//   GET /api/android/latest   the build on offer: {versionCode, versionName, sha256, size, file},
//                             or 404 when there is none (the feature is off)
//   GET /api/android/apk      that APK, streamed (never read whole: the daemon's memory budget),
//                             with its length and a download name `seeyourai-<versionName>.apk`
//
// What is on offer is whatever a builder put in `<seeyourai home>/android/`: the APK and a
// `latest.json` beside it (apps/android/README.md, apps/android/publish-local.sh). Nothing here
// builds or signs anything, and nothing in that folder is trusted as written: the JSON's shape is
// checked, `file` must be a plain file name in that very folder (not a path, not a link), and its
// size must be the size the JSON says. Android itself refuses an update that is not signed with
// the installed app's key; the app checks the SHA-256 before installing.
//
// Behind the daemon's gate, for a signed-in device (full access): the app sends its web view's
// session cookie, so it gets in exactly as its page does.

import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homeOf } from './route-kit.ts'
import { requireFull, type RouteCtx } from '../access/index.ts'
import { no, nostore } from '../lib/core/refusal.ts'

export const ANDROID_LATEST_PATH = '/api/android/latest'
export const ANDROID_APK_PATH = '/api/android/apk'
/** The folder in the seeyourai home that holds the build. */
export const ANDROID_DIR = 'android'
export const ANDROID_LATEST_FILE = 'latest.json'
/** No app is this big; a larger `size` is a mistake, not a build. */
export const MAX_APK_BYTES = 200 * 1024 * 1024

export interface AndroidBuild {
  versionCode: number
  versionName: string
  sha256: string
  size: number
  file: string
}

const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.apk$/
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/
const SHA_RE = /^[0-9a-f]{64}$/

/** A `latest.json` that is exactly what it should be, else why not. */
export function readAndroidBuild(data: unknown): AndroidBuild | { problem: string } {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { problem: 'not a JSON object' }
  const d = data as Record<string, unknown>
  const { versionCode, versionName, sha256, size, file } = d
  if (typeof versionCode !== 'number' || !Number.isSafeInteger(versionCode) || versionCode < 1) return { problem: 'versionCode is not a positive whole number' }
  if (typeof versionName !== 'string' || !NAME_RE.test(versionName)) return { problem: 'versionName is not a plain version (letters, digits, . _ + -)' }
  if (typeof sha256 !== 'string' || !SHA_RE.test(sha256)) return { problem: 'sha256 is not 64 lowercase hex digits' }
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || size > MAX_APK_BYTES) return { problem: `size is not a whole number of bytes up to ${MAX_APK_BYTES}` }
  if (typeof file !== 'string' || !FILE_RE.test(file) || file.includes('..')) return { problem: 'file is not a plain .apk file name' }
  return { versionCode, versionName, sha256, size, file }
}

/** The build on offer in `home`, with the APK's path; null = none; `problem` = there is one but it is wrong. */
export async function androidBuild(home: string): Promise<{ build: AndroidBuild; path: string } | null | { problem: string }> {
  const dir = join(home, ANDROID_DIR)
  let raw: string
  try { raw = await readFile(join(dir, ANDROID_LATEST_FILE), 'utf8') } catch { return null }
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return { problem: `${ANDROID_LATEST_FILE} is not JSON` } }
  const b = readAndroidBuild(parsed)
  if ('problem' in b) return b
  const path = join(dir, b.file)
  // lstat, not stat: a link could point anywhere on this machine.
  const st = await lstat(path).catch(() => null)
  if (!st || !st.isFile()) return { problem: `${b.file} is not a file in the android folder` }
  if (st.size !== b.size) return { problem: `${b.file} is ${st.size} bytes, ${ANDROID_LATEST_FILE} says ${b.size}` }
  return { build: b, path }
}

export async function androidRoutes(req: Request, url: URL, ctx: RouteCtx, o: { seeyouraiHome?: string }): Promise<Response | null> {
  if (url.pathname !== ANDROID_LATEST_PATH && url.pathname !== ANDROID_APK_PATH) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  if (req.method !== 'GET' && req.method !== 'HEAD') return no('GET only', 405)
  const found = await androidBuild(homeOf(o))
  if (!found) return no('no Android build is offered here', 404)
  if ('problem' in found) return no(`the Android build on offer is not usable: ${found.problem}`, 500)
  const { build, path } = found
  if (url.pathname === ANDROID_LATEST_PATH) return Response.json(build, nostore)
  return new Response(req.method === 'HEAD' ? null : Bun.file(path), {
    headers: {
      'content-type': 'application/vnd.android.package-archive',
      'content-length': String(build.size),
      'content-disposition': `attachment; filename="seeyourai-${build.versionName}.apk"`,
      'cache-control': 'no-store',
    },
  })
}
