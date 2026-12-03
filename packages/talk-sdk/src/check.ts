// THE INSTALL CHECK (`talk-sdk check`, run by an app's build). Fails loudly when the app is not
// running exactly what it pinned, says when the host has a newer version, and never needs the
// network to pass: a host it cannot ask is a note, not a failure.
//
//   1. package.json pins a TARBALL in the app's own repo: `file:…/seeyourai-talk-sdk-<version>.tgz`.
//      Nothing else (a bare version would come from a public registry).
//   2. The tarball is opened HERE (gzip + tar, no dependencies) and every file it holds is
//      compared with what is installed, package.json included: a file missing, different or
//      extra fails. The package's own word about itself is never trusted.
//   3. Its build.json must say it is a release (built at a release tag, nothing uncommitted).
//   4. Optional: the host (app talk API /health, or a harness checkout). It says its version and
//      the sha256 of its SDK sources: a tarball of the host's version must have been built from
//      those sources (its build.json), or the check fails. A newer host is a note. `strict`: a
//      newer host, no answer, or a host that does not say its sources, fail too.
//
// Versions are release tags without the "v": 2026.12.1, 2026.12.2-beta.1 (release-version.ts),
// all semver. The talk SDK's older versions (0.2.0, 0.3.0) pin and order too, below every release.

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { compareVersions } from '../../../src/lib/core/release-version.ts'

export { compareVersions }

export const PACKAGE_NAME = '@seeyourai/talk-sdk'

/** What the host said: its version, and the sha256 of its talk SDK sources (null: it does not say). */
export interface HostInfo {
  version: string
  sources: string | null
}

export interface CheckResult {
  ok: boolean
  /** What it says, one line each, failures first. */
  lines: string[]
  installed: string | null
  host: string | null
}

/** A version in a tarball's name: 2026.12.1, 2026.12.2-beta.1, a dev build's 2026.12.1-dev+abc1234, or an old 0.3.0. */
const VERSION = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?`
/** The tarball and version an app's dependency spec pins, or null: only `file:…-<version>.tgz` pins. */
export function pinFromSpec(spec: string): { tgz: string; version: string } | null {
  const m = new RegExp(`^file:((?:.*[/\\\\])?seeyourai-talk-sdk-(${VERSION})\\.tgz)$`).exec(spec.trim())
  return m ? { tgz: m[1]!, version: m[2]! } : null
}

/** The most a tarball may unpack to. The SDK is well under 1 MB. */
export const MAX_UNPACKED = 50 * 1024 * 1024

/**
 * The regular files in a .tgz, by path (`package/` taken off, as npm installs them). Reads ustar,
 * pax (`x`: path and size) and GNU long names, and is strict: every header's checksum is checked,
 * an entry or archive cut short throws, it unpacks to at most `maxBytes` (50 MB), and anything
 * but a plain file or a directory (a link, a device) or a path outside package/ throws, because
 * a package must not hold one.
 */
export function readTarball(gz: Uint8Array, o: { maxBytes?: number } = {}): Map<string, Uint8Array> {
  const max = o.maxBytes ?? MAX_UNPACKED
  let tar: Uint8Array
  try { tar = gunzipSync(gz, { maxOutputLength: max }) } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError) throw new Error(`the tarball unpacks to more than ${max} bytes`)
    throw new Error(`not a gzip file, or a damaged one (${e instanceof Error ? e.message : String(e)})`)
  }
  const files = new Map<string, Uint8Array>()
  const dec = new TextDecoder()
  const text = (a: number, b: number) => { const s = tar.subarray(a, b); const z = s.indexOf(0); return dec.decode(z < 0 ? s : s.subarray(0, z)) }
  const octal = (a: number, b: number, what: string) => {
    const f = text(a, b).trim()
    if (!/^[0-7]*$/.test(f)) throw new Error(`bad tar header (${what}) at byte ${a}`)
    return parseInt(f || '0', 8)
  }
  let at = 0
  let ended = false
  let next: { path?: string; size?: number } = {} // from a pax or GNU header: for the next entry only
  while (at + 512 <= tar.length) {
    const h = at
    const head = tar.subarray(h, h + 512)
    if (head.every(b => b === 0)) { ended = true; break }
    let sum = 0
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : head[i]!
    if (octal(h + 148, h + 156, 'checksum') !== sum) throw new Error(`bad tar header checksum at byte ${h}`)
    const type = String.fromCharCode(head[156] || 48)
    const meta = type === 'x' || type === 'g' || type === 'L'
    const size = meta ? octal(h + 124, h + 136, 'size') : next.size ?? octal(h + 124, h + 136, 'size')
    if (h + 512 + size > tar.length) throw new Error(`the tarball is cut short (an entry at byte ${h} needs ${size} bytes)`)
    const body = tar.subarray(h + 512, h + 512 + size)
    at = h + 512 + Math.ceil(size / 512) * 512
    if (type === 'x') { next = { ...next, ...paxRecords(body) }; continue }
    if (type === 'L') { next = { ...next, path: dec.decode(body).replace(/\0+$/, '') }; continue }
    if (type === 'g') continue
    const prefix = text(h + 345, h + 500)
    let name = next.path ?? (prefix ? `${prefix}/${text(h, h + 100)}` : text(h, h + 100))
    next = {}
    if (type === '5') continue
    if (type !== '0') throw new Error(`the tarball holds ${name}, which is not a plain file (type ${type})`)
    name = name.replace(/^\.\//, '')
    const parts = name.split('/')
    if (parts[0] !== 'package' || parts.length < 2 || parts.some(p => p === '..' || p === '' || p === '.') || name.includes('\\')) {
      throw new Error(`the tarball holds ${name}, outside package/`)
    }
    const rel = name.slice('package/'.length)
    if (files.has(rel)) throw new Error(`the tarball holds ${name} twice`)
    files.set(rel, body.slice())
  }
  if (!ended) throw new Error('the tarball is cut short (no end-of-archive block)')
  return files
}

/** A pax extended header's `path` and `size` (others are ignored). Records: `<len> key=value\n`, len in bytes. */
function paxRecords(b: Uint8Array): { path?: string; size?: number } {
  const dec = new TextDecoder()
  const out: { path?: string; size?: number } = {}
  let i = 0
  while (i < b.length) {
    const sp = b.indexOf(0x20, i)
    const len = sp < 0 ? NaN : Number(dec.decode(b.subarray(i, sp)))
    if (!Number.isInteger(len) || len <= sp - i + 1 || i + len > b.length || b[i + len - 1] !== 0x0a) throw new Error('bad pax header')
    const rec = dec.decode(b.subarray(sp + 1, i + len - 1))
    const eq = rec.indexOf('=')
    if (eq < 1) throw new Error('bad pax header')
    const key = rec.slice(0, eq), value = rec.slice(eq + 1)
    if (key === 'path') out.path = value
    if (key === 'size') {
      if (!/^\d+$/.test(value)) throw new Error('bad pax size')
      out.size = Number(value)
    }
    i += len
  }
  return out
}

/** Every file under `dir`, relative, '/' separated (`.DS_Store` ignored), and every symlink found. */
function installedFiles(dir: string): { files: string[]; links: string[] } {
  const files: string[] = [], links: string[] = []
  const walk = (p: string) => {
    for (const name of readdirSync(p)) {
      const q = join(p, name)
      const st = lstatSync(q)
      const rel = relative(dir, q).split(sep).join('/')
      if (st.isSymbolicLink()) links.push(rel)
      else if (st.isDirectory()) walk(q)
      else if (name !== '.DS_Store') files.push(rel)
    }
  }
  walk(dir)
  return { files: files.sort(), links: links.sort() }
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])
const json = (b: Uint8Array | undefined): Record<string, unknown> | null => {
  try { return b ? JSON.parse(new TextDecoder().decode(b)) as Record<string, unknown> : null } catch { return null }
}
const list = (xs: string[]) => `${xs.slice(0, 5).join(', ')}${xs.length > 5 ? `, … (${xs.length})` : ''}`

export function checkInstall(o: {
  /** The app: where its package.json is. */
  appDir: string
  /** The installed package (default <appDir>/node_modules/@seeyourai/talk-sdk). */
  pkgDir?: string
  /** What the host said; null = could not ask; 'unknown' = it answered but does not say (an older host). */
  host?: HostInfo | null | 'unknown'
  /** Fail too on a newer host, on no answer, and on a tarball the host has no record to compare with. */
  strict?: boolean
}): CheckResult {
  const fail: string[] = [], say: string[] = []
  const host = o.host ?? null
  const done = (installed: string | null): CheckResult =>
    ({ ok: fail.length === 0, lines: [...fail.map(l => `FAIL: ${l}`), ...say], installed, host: host && host !== 'unknown' ? host.version : null })
  const pkgDir = o.pkgDir ?? join(o.appDir, 'node_modules', ...PACKAGE_NAME.split('/'))

  const app = json(existsSync(join(o.appDir, 'package.json')) ? readFileSync(join(o.appDir, 'package.json')) : undefined)
  if (!app) { fail.push(`no package.json in ${o.appDir}`); return done(null) }
  const deps = { ...(app.devDependencies as Record<string, string> | undefined), ...(app.dependencies as Record<string, string> | undefined) }
  const spec = deps[PACKAGE_NAME]
  if (!spec) { fail.push(`${PACKAGE_NAME} is not a dependency of ${o.appDir}/package.json`); return done(null) }
  const pin = pinFromSpec(spec)
  if (!pin) {
    fail.push(`${PACKAGE_NAME} must be pinned to a tarball kept in the app's repo ("file:vendor/seeyourai-talk-sdk-<version>.tgz"), not "${spec}"`)
    return done(null)
  }
  const tgzPath = resolve(o.appDir, pin.tgz)
  let want: Map<string, Uint8Array>
  try {
    want = readTarball(readFileSync(tgzPath))
  } catch (e) {
    fail.push(`cannot read the pinned tarball ${pin.tgz}: ${e instanceof Error ? e.message : String(e)}`)
    return done(null)
  }
  const tpkg = json(want.get('package.json'))
  const build = json(want.get('dist/build.json'))
  if (tpkg?.name !== PACKAGE_NAME || tpkg.version !== pin.version) {
    fail.push(`${pin.tgz} is not ${PACKAGE_NAME} ${pin.version} (it says ${String(tpkg?.name)} ${String(tpkg?.version)})`)
  }
  if (!build) fail.push(`${pin.tgz} has no dist/build.json: not a build of seeyourai's`)
  // (A tarball from before release tags says `dirty: false` instead.)
  else if (build.release !== true && !(build.release === undefined && build.dirty === false)) {
    fail.push(`${pin.tgz} is not a release build (its build.json says ${String(build.version)}, release ${String(build.release)}): use a tarball built at a release tag`)
  }

  // A tarball of the host's version must be built from the host's sources, when the host says them.
  const strictly = (line: string) => { if (o.strict) fail.push(line); else say.push(`NOTE: ${line}`) }
  const built = typeof build?.sources === 'string' ? build.sources : null
  let sameSources = false
  if (host === null) strictly('could not ask the host for its version (offline or not configured), so the tarball is not compared with it')
  else if (host === 'unknown') strictly('the host does not report its talk SDK version (a host from before the talk SDK), so the tarball is not compared with it')
  else if (!host.sources) strictly(`the host (${host.version}) does not say its talk SDK sources, so the tarball is not compared with them`)
  else if (built === host.sources) {
    sameSources = true
    say.push(`${pin.tgz} is built from the host's talk SDK sources (the host is ${host.version}; sources ${host.sources.slice(0, 12)}…)`)
  } else if (host.version === pin.version) {
    fail.push(`${pin.tgz} is not the ${pin.version} release: it was built from sources ${String(built)}, the host's ${pin.version} is ${host.sources}. Copy the release tarball in again`)
  }

  // What is installed must be the tarball, file for file.
  if (!existsSync(join(pkgDir, 'package.json'))) { fail.push(`${PACKAGE_NAME} is not installed: run npm install`); return done(null) }
  const installed = json(readFileSync(join(pkgDir, 'package.json')))
  const version = typeof installed?.version === 'string' ? installed.version : null
  if (version !== pin.version) fail.push(`installed ${PACKAGE_NAME} is ${version} but package.json pins ${pin.version}: run npm install`)
  const { files: have, links } = installedFiles(pkgDir)
  const missing = [...want.keys()].filter(f => !have.includes(f)).sort()
  const changed = have.filter(f => want.has(f) && !same(want.get(f)!, readFileSync(join(pkgDir, f))))
  const extra = have.filter(f => !want.has(f))
  if (links.length) fail.push(`installed ${PACKAGE_NAME} holds symlinks, which its tarball cannot: ${list(links)}`)
  if (missing.length) fail.push(`installed ${PACKAGE_NAME} is missing ${list(missing)}: run npm install`)
  if (changed.length) fail.push(`installed ${PACKAGE_NAME} differs from ${pin.tgz} in ${list(changed)}: never edit it in the app; change it in seeyourai, release, and copy the new tarball in`)
  if (extra.length) fail.push(`installed ${PACKAGE_NAME} has files the tarball does not: ${list(extra)}`)
  if (build && fail.length === 0) say.unshift(`${PACKAGE_NAME} ${pin.version} (sources ${String(build.sources ?? '?').slice(0, 12)}), as pinned`)

  if (host && host !== 'unknown' && !sameSources) {
    // A version says when, not what changed: any newer one may need app changes.
    const c = compareVersions(host.version, pin.version)
    if (c > 0) {
      const line = `a newer ${PACKAGE_NAME} ${host.version} is on the host (this app has ${pin.version}; read its notes, it may need app changes). To upgrade: copy its tarball in and change the one line in package.json`
      if (o.strict) fail.push(line); else say.push(`NOTE: ${line}`)
    } else if (c < 0) say.push(`NOTE: the host ships ${host.version}, older than this app's ${pin.version}`)
    else if (host.version !== pin.version) say.push(`NOTE: the host runs ${host.version}, not this app's ${pin.version}, and its talk SDK sources differ`)
  }
  return done(version)
}
