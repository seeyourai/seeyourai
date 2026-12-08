// The talk SDK PACKAGE (packages/talk-sdk): its version (a release tag: src/lib/core/release-version.ts),
// the install check and its tar reader, the build (in a temp clone of this tree, tagged there),
// and the built tarball in a fresh project with no harness on the path: npm installs it, it
// imports, exposes the documented API, type-checks for an app, and `talk-sdk check` holds the app
// to the tarball. Nothing here writes into this worktree: builds go to temp dirs, edits and TAGS
// to temp clones and temp repos.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { checkInstall, MAX_UNPACKED, pinFromSpec, readTarball, type HostInfo } from '../packages/talk-sdk/src/check.ts'
import { TALK_SDK_SOURCES, TALK_SDK_VERSION } from '../packages/talk-sdk/src/version.ts'
import { SDK_SOURCES, sourceHash } from '../packages/talk-sdk/release.ts'
import { compareVersions, isReleaseVersion, PLACEHOLDER_VERSION, RELEASE_TAG, releaseTags, repoVersion, semverOrder } from '../src/lib/core/release-version.ts'
import { mkdtempSync } from './tmp'

const ROOT = join(import.meta.dir, '..')
const PKG = join(ROOT, 'packages', 'talk-sdk')
const pkgJson = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { name: string; version: string }
// macOS tar: no ._ files. No token: the CLI must not reach a real host.
const run = (cmd: string[], cwd: string) => Bun.spawnSync(cmd, { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, TALK_SDK_TOKEN: '', TALK_SDK_TOKEN_FILE: '', COPYFILE_DISABLE: '1' } })
const out = (r: ReturnType<typeof run>) => r.stdout.toString() + r.stderr.toString()
const ok = (r: ReturnType<typeof run>) => { if (r.exitCode !== 0) throw new Error(out(r)); return r.stdout.toString().trim() }
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
/** The release the temp clone is tagged as (a fixed date: the test does not depend on today). */
const TEST_VERSION = '2031.1.1'
const NEXT_VERSION = '2031.1.2' // the month's second release
const GIT_ID = ['-c', 'user.name=talk-sdk-test', '-c', 'user.email=talk-sdk-test@invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null']
/** A git repo in a temp dir with `files` committed (and tagged `tag`, if given). */
function tempRepo(files: Record<string, string>, tag?: string): { dir: string; git: (...a: string[]) => string } {
  const dir = temp('repo')
  const git = (...a: string[]) => ok(run(['git', ...GIT_ID, ...a], dir))
  git('init', '-q')
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), body) }
  git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', 'one')
  if (tag) git('tag', tag)
  return { dir, git }
}
const node = Bun.which('node')
const npm = Bun.which('npm')
/** A test that runs the package under Node: skipped, and named so, where there is no node. */
const nodeTest = (name: string, fn: () => void | Promise<void>) =>
  node ? test(name, fn) : test.skip(`${name} [SKIPPED: no \`node\` on PATH]`, fn)
const temps: string[] = []
const temp = (what: string) => { const d = mkdtempSync(join(tmpdir(), `talk-sdk-${what}-`)); temps.push(d); return d }
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }) })

describe('versions', () => {
  test('nothing in the tree holds a version: package.json and src/version.ts say the placeholder', () => {
    expect(pkgJson.version).toBe(PLACEHOLDER_VERSION)
    expect(TALK_SDK_VERSION).toBe(PLACEHOLDER_VERSION) // not built: build.ts puts the version in
    expect(TALK_SDK_SOURCES).toBe('source')
    expect(pkgJson.name).toBe('@seeyourai/talk-sdk')
    expect(existsSync(join(PKG, 'releases.json'))).toBe(false)
  })

  test('a release tag is vYYYY.M.N or vYYYY.M.N-beta.K; nothing else is', () => {
    for (const t of ['v2026.12.1', 'v2026.12.2', 'v2026.12.10', 'v2027.1.1', 'v2031.9.123', 'v2026.12.2-beta.1', 'v2026.12.2-beta.12']) {
      expect([t, RELEASE_TAG.test(t)]).toEqual([t, true])
    }
    for (const t of ['2026.12.1', 'v2026.01.1', 'v2026.13.1', 'v2026.0.1', 'v2026.12.0', 'v2026.12.01', 'v1999.12.1', 'v26.12.1', 'v2026.12', 'v2026.12.1.1',
      'v2026.12.02' /* the old date form */, 'v2026.12.1-beta', 'v2026.12.1-beta.0', 'v2026.12.1-rc.1', 'v2026.12.1-beta.1+x', 'v0.3.0', 'v1.2', 'V2026.12.1', ' v2026.12.1']) {
      expect([t, RELEASE_TAG.test(t)]).toEqual([t, false])
    }
    expect(isReleaseVersion('2026.12.2-beta.1')).toBe(true)
    for (const v of ['v2026.12.1', '0.3.0', '2026.12.1-dev+abc1234', PLACEHOLDER_VERSION]) expect([v, isReleaseVersion(v)]).toEqual([v, false])
  })

  const ORDER = ['0.0.0-dev', '0.2.0', '0.3.0', '0.10.0', '2026.12.1-beta.1', '2026.12.1-beta.2', '2026.12.1-beta.10', '2026.12.1-dev+abc1234',
    '2026.12.1', '2026.12.2-beta.1', '2026.12.2', '2026.12.10', '2027.1.1']
  test('compareVersions: semver order, a beta below its release, the old 0.x below every release, a dev build just below its tag', () => {
    const shuffled = [...ORDER].reverse()
    shuffled.push(shuffled.shift()!)
    expect(shuffled.sort(compareVersions)).toEqual(ORDER)
    for (let i = 1; i < ORDER.length; i++) {
      expect([ORDER[i - 1], ORDER[i], compareVersions(ORDER[i - 1]!, ORDER[i]!)]).toEqual([ORDER[i - 1], ORDER[i], -1])
      expect(compareVersions(ORDER[i]!, ORDER[i - 1]!)).toBe(1)
    }
    expect(compareVersions('2026.12.1+abc', '2026.12.1')).toBe(0) // build metadata is ignored
  })

  test('semverOrder (the comparator under Node, where Bun.semver is not) agrees with Bun.semver.order', () => {
    const more = [...ORDER, '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '2026.12.1-beta.1-dev+x']
    for (const a of more) for (const b of more) expect([a, b, semverOrder(a, b)]).toEqual([a, b, Bun.semver.order(a, b)])
  })

  test('releaseTags (what update --latest picks from): final releases only, newest first in semver order', () => {
    const tags = ['', 'v3000.1.1', 'v1.0.0', 'v2031.1.9', 'v2031.1.10-beta.1', 'v2031.1.10', 'v2031.2.1-beta.1', 'v2031.1.2', 'nightly']
    expect(releaseTags(tags)).toEqual(['v2031.1.10', 'v2031.1.9', 'v2031.1.2'])
    // git's --sort=-v:refname puts a beta above its own release; releaseTags never offers it.
    expect(releaseTags(['v2031.1.2', 'v2031.1.2-beta.1'])).toEqual(['v2031.1.2'])
    expect(releaseTags(['v2031.1.2-beta.1'])).toEqual([])
  })

  test('repoVersion: the tag at HEAD, else <last tag>-dev+<sha>, else 0.0.0', () => {
    expect(repoVersion(temp('nogit'))).toEqual({ version: PLACEHOLDER_VERSION, release: false, tag: null, malformed: [] })
    const r = tempRepo({ 'a.txt': 'a' })
    const sha = () => r.git('rev-parse', '--short', 'HEAD')
    expect(repoVersion(r.dir)).toEqual({ version: `0.0.0-dev+${sha()}`, release: false, tag: null, malformed: [] })
    r.git('tag', 'v2031.1.1-beta.1')
    expect(repoVersion(r.dir)).toEqual({ version: '2031.1.1-beta.1', release: true, tag: 'v2031.1.1-beta.1', malformed: [] })
    r.git('tag', 'v2031.1.1') // two at HEAD: the higher
    expect(repoVersion(r.dir)).toEqual({ version: '2031.1.1', release: true, tag: 'v2031.1.1', malformed: [] })
    r.git('commit', '-q', '--allow-empty', '-m', 'two')
    expect(repoVersion(r.dir)).toEqual({ version: `2031.1.1-dev+${sha()}`, release: false, tag: 'v2031.1.1', malformed: [] })
    r.git('tag', 'v1.2'); r.git('tag', 'v2031.01.02') // not release tags: never the version, and named
    expect(repoVersion(r.dir)).toEqual({ version: `2031.1.1-dev+${sha()}`, release: false, tag: 'v2031.1.1', malformed: ['v1.2', 'v2031.01.02'] })
    // A tag on another branch is not "before HEAD".
    r.git('checkout', '-q', '-b', 'side'); r.git('commit', '-q', '--allow-empty', '-m', 'side'); r.git('tag', 'v2099.1.1'); r.git('checkout', '-q', '-')
    expect(repoVersion(r.dir).tag).toBe('v2031.1.1')
  })
})

describe('check logic', () => {
  test('pinFromSpec: only a tarball file pins', () => {
    expect(pinFromSpec('file:vendor/seeyourai-talk-sdk-0.1.0.tgz')).toEqual({ tgz: 'vendor/seeyourai-talk-sdk-0.1.0.tgz', version: '0.1.0' })
    expect(pinFromSpec('file:seeyourai-talk-sdk-1.2.3-rc.1.tgz')).toEqual({ tgz: 'seeyourai-talk-sdk-1.2.3-rc.1.tgz', version: '1.2.3-rc.1' })
    expect(pinFromSpec('file:vendor/seeyourai-talk-sdk-2026.12.1.tgz')).toEqual({ tgz: 'vendor/seeyourai-talk-sdk-2026.12.1.tgz', version: '2026.12.1' })
    expect(pinFromSpec('file:vendor/seeyourai-talk-sdk-2026.12.2-beta.1.tgz')).toEqual({ tgz: 'vendor/seeyourai-talk-sdk-2026.12.2-beta.1.tgz', version: '2026.12.2-beta.1' })
    expect(pinFromSpec('file:seeyourai-talk-sdk-2026.12.1-dev+abc1234.tgz')?.version).toBe('2026.12.1-dev+abc1234')
    for (const s of ['0.1.0', 'v0.1.0', '^0.1.0', 'latest', 'github:x/y#main', 'file:../seeyourai/packages/talk-sdk', 'file:vendor/other-0.1.0.tgz', 'https://x/seeyourai-talk-sdk-0.1.0.tgz']) {
      expect(pinFromSpec(s)).toBeNull()
    }
  })
  const SRC = 'abcdef1234567890'.repeat(4)
  /** A tarball (made by the system's tar) and an app with it installed, file for file. */
  function fakeApp(o: { release?: boolean; legacy?: boolean; version?: string; spec?: string; core?: string; sources?: string } = {}) {
    const v = o.version ?? '2026.12.1'
    const src = temp('src')
    const files: Record<string, string> = {
      'package.json': JSON.stringify({ name: '@seeyourai/talk-sdk', version: v }),
      'dist/core.js': o.core ?? 'export const x = 1\n',
      // A tarball from before release tags said `dirty: false`, not `release: true` (`legacy`).
      'dist/build.json': JSON.stringify({ name: '@seeyourai/talk-sdk', version: v, sources: o.sources ?? SRC, ...(o.legacy ? { dirty: false } : { release: o.release ?? true }) }),
    }
    for (const [f, body] of Object.entries(files)) { mkdirSync(join(src, 'package', dirname(f)), { recursive: true }); writeFileSync(join(src, 'package', f), body) }
    const app = temp('app')
    mkdirSync(join(app, 'vendor'))
    const tgz = join(app, 'vendor', `seeyourai-talk-sdk-${v}.tgz`)
    ok(run(['tar', '-czf', tgz, 'package'], src))
    writeFileSync(join(app, 'package.json'), JSON.stringify({ dependencies: { '@seeyourai/talk-sdk': o.spec ?? `file:vendor/seeyourai-talk-sdk-${v}.tgz` } }))
    const pkgDir = join(app, 'node_modules', '@seeyourai', 'talk-sdk')
    cpSync(join(src, 'package'), pkgDir, { recursive: true })
    const check = (host: HostInfo | null | 'unknown' = null, strict = false) => checkInstall({ appDir: app, host, strict })
    const fails = (host: HostInfo | null | 'unknown' = null, strict = false) => check(host, strict).lines.filter(l => l.startsWith('FAIL'))
    return { app, pkgDir, tgz, sha: sha256(readFileSync(tgz)), check, fails }
  }

  test('readTarball reads what the system tar wrote', () => {
    const a = fakeApp()
    const got = readTarball(readFileSync(a.tgz))
    expect([...got.keys()].sort()).toEqual(['dist/build.json', 'dist/core.js', 'package.json'])
    expect(new TextDecoder().decode(got.get('dist/core.js'))).toBe('export const x = 1\n')
  })

  test('installed exactly as the tarball: passes', () => {
    const r = fakeApp().check()
    expect(r.ok).toBe(true)
    expect(r.lines[0]).toBe('@seeyourai/talk-sdk 2026.12.1 (sources abcdef123456), as pinned')
  })

  test('fails: an edited file, an edited package.json, an extra file, a missing file, a symlink; a .DS_Store is no file', () => {
    const edit = fakeApp()
    writeFileSync(join(edit.pkgDir, 'dist', 'core.js'), 'export const x = 2\n')
    expect(edit.fails().join()).toContain('differs from vendor/seeyourai-talk-sdk-2026.12.1.tgz in dist/core.js')
    const pj = fakeApp()
    writeFileSync(join(pj.pkgDir, 'package.json'), JSON.stringify({ name: '@seeyourai/talk-sdk', version: '2026.12.1', exports: { '.': './evil.js' } }))
    expect(pj.fails().join()).toContain('in package.json')
    const extra = fakeApp()
    writeFileSync(join(extra.pkgDir, 'dist', 'evil.js'), '')
    expect(extra.fails().join()).toContain('files the tarball does not: dist/evil.js')
    const gone = fakeApp()
    rmSync(join(gone.pkgDir, 'dist', 'core.js'))
    expect(gone.fails().join()).toContain('missing dist/core.js')
    const link = fakeApp()
    symlinkSync('/etc', join(link.pkgDir, 'dist', 'etc'))
    expect(link.fails().join()).toContain('holds symlinks, which its tarball cannot: dist/etc')
    const finder = fakeApp()
    writeFileSync(join(finder.pkgDir, 'dist', '.DS_Store'), 'x')
    expect(finder.fails()).toEqual([])
  })

  test('fails: a build that is not a release, a bare version, a pin that is not there; a pre-tag release passes', () => {
    expect(fakeApp({ release: false, version: '2026.12.1-dev+abc1234' }).fails().join()).toContain('is not a release build (its build.json says 2026.12.1-dev+abc1234, release false)')
    expect(fakeApp({ release: false }).fails().join()).toContain('is not a release build')
    expect(fakeApp({ spec: '2026.12.1' }).fails().join()).toContain('must be pinned to a tarball kept in the app\'s repo')
    expect(fakeApp({ spec: 'file:vendor/seeyourai-talk-sdk-2026.11.9.tgz' }).fails().join()).toContain('cannot read the pinned tarball')
    expect(fakeApp({ version: '0.3.0', legacy: true }).fails()).toEqual([]) // an app pinned to 0.3.0 can still check its pin
    expect(fakeApp({ version: '2026.12.2-beta.1' }).fails()).toEqual([])
  })

  test('the host: a tarball of its version must be built from its sources', () => {
    const real = fakeApp()
    const other = fakeApp({ sources: 'e'.repeat(64) }) // same version, other sources: consistent with itself
    expect(other.fails()).toEqual([])
    const host: HostInfo = { version: '2026.12.1', sources: SRC }
    expect(other.fails(host).join()).toContain(`is not the 2026.12.1 release: it was built from sources ${'e'.repeat(64)}, the host's 2026.12.1 is ${SRC}`)
    expect(real.fails(host)).toEqual([])
    expect(real.check(host).lines.join('\n')).toContain('is built from the host\'s talk SDK sources (the host is 2026.12.1')
    // The same sources under another version (a dev build of the host): no "newer" note.
    expect(real.check({ version: '2026.12.1-dev+abc1234', sources: SRC }).lines.join()).not.toContain('NOTE')
  })

  test('the host: newer is a note; strict fails on newer, on no answer, and on no sources to compare', () => {
    const a = fakeApp()
    for (const v of ['2026.12.2', '2027.1.1', '2026.12.2-beta.1']) {
      const newer: HostInfo = { version: v, sources: 'f'.repeat(64) }
      expect(a.fails(newer)).toEqual([])
      expect(a.check(newer).lines.join()).toContain(`a newer @seeyourai/talk-sdk ${v} is on the host (this app has 2026.12.1; read its notes`)
      expect(a.fails(newer, true).join()).toContain(`a newer @seeyourai/talk-sdk ${v}`)
    }
    const old = fakeApp({ version: '0.3.0', legacy: true }) // the old 0.x is below every release
    expect(old.check({ version: '2026.12.1', sources: 'f'.repeat(64) }).lines.join()).toContain('a newer @seeyourai/talk-sdk 2026.12.1 is on the host (this app has 0.3.0')
    expect(a.check({ version: '0.3.0', sources: 'f'.repeat(64) }).lines.join()).toContain('the host ships 0.3.0, older than this app\'s 2026.12.1')
    expect(a.check({ version: '2026.12.1-beta.1', sources: 'f'.repeat(64) }).lines.join()).toContain('the host ships 2026.12.1-beta.1, older than this app\'s 2026.12.1')
    expect(a.check({ version: '2026.12.1+abc1234', sources: 'f'.repeat(64) }).lines.join()).toContain('the host runs 2026.12.1+abc1234, not this app\'s 2026.12.1, and its talk SDK sources differ')
    expect(a.fails(null)).toEqual([])
    expect(a.check(null).lines.join()).toContain('could not ask the host')
    expect(a.fails(null, true).join()).toContain('could not ask the host')
    expect(a.check('unknown').lines.join()).toContain('does not report its talk SDK version')
    expect(a.fails('unknown', true).join()).toContain('does not report its talk SDK version')
    const nosources: HostInfo = { version: '2026.12.1', sources: null }
    expect(a.fails(nosources)).toEqual([])
    expect(a.fails(nosources, true).join()).toContain('does not say its talk SDK sources')
    expect(a.fails({ version: '2026.12.1', sources: SRC }, true)).toEqual([])
  })
})

// ---- the tar reader, on tarballs made here byte by byte

const enc = new TextEncoder()
interface Entry { name: string; body?: string | Uint8Array; type?: string; link?: string; sizeField?: number; badSum?: boolean }
function header(e: Entry, size: number): Uint8Array {
  const h = new Uint8Array(512)
  const put = (s: string, at: number, len: number) => h.set(enc.encode(s).subarray(0, len), at)
  put(e.name, 0, 100)
  put('0000644\0', 100, 8); put('0000000\0', 108, 8); put('0000000\0', 116, 8)
  put(`${(e.sizeField ?? size).toString(8).padStart(11, '0')}\0`, 124, 12)
  put('00000000000\0', 136, 12)
  h.fill(32, 148, 156)
  h[156] = (e.type ?? '0').charCodeAt(0)
  if (e.link) put(e.link, 157, 100)
  put('ustar\0', 257, 6); put('00', 263, 2)
  const sum = h.reduce((a, b) => a + b, 0) + (e.badSum ? 1 : 0)
  put(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8)
  return h
}
function tarOf(entries: Entry[], o: { end?: boolean } = {}): Uint8Array {
  const parts: Uint8Array[] = []
  for (const e of entries) {
    const body = typeof e.body === 'string' ? enc.encode(e.body) : e.body ?? new Uint8Array()
    parts.push(header(e, body.length), body, new Uint8Array((512 - (body.length % 512)) % 512))
  }
  if (o.end !== false) parts.push(new Uint8Array(1024))
  return Buffer.concat(parts)
}
/** A pax record: `<len> key=value\n`, len counting itself. */
function pax(key: string, value: string): string {
  const rest = ` ${key}=${value}\n`
  let n = rest.length + 1
  while (String(n).length + rest.length !== n) n = String(n).length + rest.length
  return `${n}${rest}`
}
const PJ: Entry = { name: 'package/package.json', body: '{"name":"@seeyourai/talk-sdk","version":"2026.12.1"}' }
const read = (t: Uint8Array) => readTarball(gzipSync(t))

describe('readTarball, crafted tarballs', () => {
  test('a good one, with a GNU long name and a pax path', () => {
    const long = `package/${'d/'.repeat(60)}x.js`
    const got = read(tarOf([PJ, { name: 'package/dist', type: '5' }, { name: '././@LongLink', type: 'L', body: `${long}\0` }, { name: 'trunc', body: 'a' },
      { name: 'pax', type: 'x', body: pax('path', 'package/dist/p.js') }, { name: 'ignored', body: 'p' }]))
    expect([...got.keys()]).toEqual(['package.json', long.slice('package/'.length), 'dist/p.js'])
  })
  test('a pax size is honoured', () => {
    const got = read(tarOf([{ name: 'pax', type: 'x', body: pax('size', '5') }, { name: 'package/a.txt', body: 'hello', sizeField: 0 }]))
    expect(new TextDecoder().decode(got.get('a.txt'))).toBe('hello')
  })
  const bad: [string, () => Uint8Array, string][] = [
    ['../', () => tarOf([PJ, { name: 'package/../evil.js', body: 'x' }]), 'outside package/'],
    ['an absolute path', () => tarOf([PJ, { name: '/etc/evil', body: 'x' }]), 'outside package/'],
    ['a path outside package/', () => tarOf([PJ, { name: 'other/x.js', body: 'x' }]), 'outside package/'],
    ['a symlink', () => tarOf([PJ, { name: 'package/dist/l', type: '2', link: '/etc/passwd' }]), 'not a plain file (type 2)'],
    ['a hardlink', () => tarOf([PJ, { name: 'package/dist/h', type: '1', link: 'package/package.json' }]), 'not a plain file (type 1)'],
    ['an entry cut short', () => tarOf([PJ, { name: 'package/a.js', body: 'x'.repeat(600) }]).subarray(0, 512 * 3 + 100), 'cut short'],
    ['no end-of-archive block', () => tarOf([PJ], { end: false }), 'no end-of-archive block'],
    ['a bad header checksum', () => tarOf([PJ, { name: 'package/a.js', body: 'x', badSum: true }]), 'bad tar header checksum'],
    ['a pax size past the end', () => tarOf([{ name: 'pax', type: 'x', body: pax('size', '99999') }, { name: 'package/a.txt', body: 'hello', sizeField: 0 }]), 'cut short'],
    ['a file twice', () => tarOf([PJ, PJ]), 'twice'],
  ]
  for (const [what, make, msg] of bad) test(`refuses ${what}`, () => { expect(() => read(make())).toThrow(msg) })
  test('refuses a damaged gzip', () => {
    const gz = gzipSync(tarOf([PJ]))
    expect(() => readTarball(gz.subarray(0, gz.length - 20))).toThrow('damaged')
  })
  test(`refuses one that unpacks past ${MAX_UNPACKED / 1024 / 1024} MB`, () => {
    expect(MAX_UNPACKED).toBe(50 * 1024 * 1024)
    const gz = gzipSync(new Uint8Array(MAX_UNPACKED + 1024)) // ~50 KB packed
    expect(gz.length).toBeLessThan(1024 * 1024)
    expect(() => readTarball(gz)).toThrow('unpacks to more than')
  })
})

// ---- the build, in a temp clone of this tree (its uncommitted changes committed there, and
// tagged v<TEST_VERSION> there: never in this worktree)

let clone = ''
let tgz = ''
let tgzSha = ''
let commitA = ''
let SOURCES = '' // the clone's at the tag
const git = (args: string[]) => ok(run(['git', ...GIT_ID, ...args], clone))
const build = (outDir: string, ...flags: string[]) => run(['bun', join(clone, 'packages', 'talk-sdk', 'build.ts'), '--out-dir', outDir, ...flags], clone)
const shaOf = (r: ReturnType<typeof run>) => /sha256 ([0-9a-f]{64})/.exec(out(r))?.[1] ?? ''
const buildJsonOf = (file: string) => JSON.parse(new TextDecoder().decode(readTarball(readFileSync(file)).get('dist/build.json'))) as Record<string, unknown>

beforeAll(() => {
  clone = join(temp('clone'), 'harness')
  ok(run(['git', 'clone', '-q', '--shared', '--no-checkout', ROOT, clone], ROOT))
  git(['checkout', '-q', '--detach', ok(run(['git', 'rev-parse', 'HEAD'], ROOT))])
  // Everything that differs from HEAD (staged or not, deleted too), and what is untracked.
  const changed = [
    ...ok(run(['git', 'diff', '-z', '--name-only', 'HEAD'], ROOT)).split('\0'),
    ...ok(run(['git', 'ls-files', '-z', '-o', '--exclude-standard'], ROOT)).split('\0'),
  ].filter(Boolean)
  for (const f of changed) {
    if (!existsSync(join(ROOT, f))) { rmSync(join(clone, f), { force: true }); continue }
    mkdirSync(dirname(join(clone, f)), { recursive: true })
    // A folder in HEAD may be a link now (`.claude/skills`): replace, and keep links as links.
    rmSync(join(clone, f), { recursive: true, force: true })
    cpSync(join(ROOT, f), join(clone, f), { verbatimSymlinks: true })
  }
  symlinkSync(join(ROOT, 'node_modules'), join(clone, 'node_modules'))
  writeFileSync(join(clone, '.git', 'info', 'exclude'), 'node_modules\n')
  git(['add', '-A'])
  git(['commit', '-q', '--allow-empty', '-m', 'A: this tree'])
  commitA = git(['rev-parse', 'HEAD'])
  SOURCES = sourceHash(clone)
  git(['tag', `v${TEST_VERSION}`])
  const outDir = temp('out')
  const b = build(outDir) // a release: no flag
  if (b.exitCode !== 0) throw new Error(`build failed:\n${out(b)}`)
  expect(out(b)).toContain(`built @seeyourai/talk-sdk ${TEST_VERSION} (sources ${SOURCES.slice(0, 12)}, a release)`)
  tgz = join(outDir, `seeyourai-talk-sdk-${TEST_VERSION}.tgz`)
  tgzSha = sha256(readFileSync(tgz))
  expect(shaOf(b)).toBe(tgzSha)
}, 180_000)

describe('build.ts', () => {
  test('the version is the release tag at HEAD; the same release built again is the same bytes', () => {
    expect(buildJsonOf(tgz)).toEqual({ name: '@seeyourai/talk-sdk', version: TEST_VERSION, sources: SOURCES, release: true })
    expect(JSON.parse(new TextDecoder().decode(readTarball(readFileSync(tgz)).get('package.json'))).version).toBe(TEST_VERSION)
    expect(readFileSync(join(clone, 'packages', 'talk-sdk', 'package.json'), 'utf8')).toContain(`"version": "${PLACEHOLDER_VERSION}"`) // only the packed one
    const again = build(temp('out'))
    expect(again.exitCode, out(again)).toBe(0)
    expect(shaOf(again)).toBe(tgzSha) // no commit, no time
  }, 120_000)

  test('off a release tag: refused without --dev; with it, <tag>-dev+<sha> and not a release; the next tag is the next release', () => {
    writeFileSync(join(clone, 'README.md'), `${readFileSync(join(clone, 'README.md'), 'utf8')}\nB\n`) // outside the SDK
    git(['commit', '-q', '-am', 'B: a later commit'])
    const sha = git(['rev-parse', '--short', 'HEAD'])
    const refused = build(temp('out'), '--no-pack')
    expect(refused.exitCode).toBe(1)
    expect(out(refused)).toContain(`refusing a dev build: HEAD is not on a release tag (vYYYY.M.N), so this is ${TEST_VERSION}-dev+${sha}`)
    const dir = temp('out')
    const dev = build(dir, '--dev', '--no-pack')
    expect(dev.exitCode, out(dev)).toBe(0)
    expect(out(dev)).toContain('NOT a release')
    expect(JSON.parse(readFileSync(join(dir, 'stage', 'dist', 'build.json'), 'utf8'))).toEqual({ name: '@seeyourai/talk-sdk', version: `${TEST_VERSION}-dev+${sha}`, sources: SOURCES, release: false })
    // --version names a version, but no tag says so: still a dev build.
    const named = build(temp('out'), '--version', '2031.1.3', '--no-pack')
    expect(named.exitCode).toBe(1)
    expect(out(named)).toContain('--version 2031.1.3 is not a release tag at HEAD')
    const bad = build(temp('out'), '--dev', '--version', '2031.01.3', '--no-pack')
    expect(bad.exitCode).toBe(1)
    expect(out(bad)).toContain('--version 2031.01.3 is not YYYY.M.N or YYYY.M.N-beta.K')
    git(['tag', `v${NEXT_VERSION}`])
    const dir1 = temp('out')
    const second = build(dir1, '--no-pack')
    expect(second.exitCode, out(second)).toBe(0)
    expect(JSON.parse(readFileSync(join(dir1, 'stage', 'dist', 'build.json'), 'utf8'))).toMatchObject({ version: NEXT_VERSION, release: true })
    expect(JSON.parse(readFileSync(join(dir1, 'stage', 'package.json'), 'utf8')).version).toBe(NEXT_VERSION)
    git(['checkout', '-q', '--detach', commitA])
  }, 120_000)

  test('refuses uncommitted SDK changes even at a release tag, and a malformed v-tag at HEAD', () => {
    const probe = join(clone, 'packages', 'talk-sdk', 'src', '.dirty-probe.ts')
    writeFileSync(probe, '')
    const dir = temp('refuse')
    const r = build(dir, '--no-pack')
    expect(r.exitCode).toBe(1)
    expect(out(r)).toContain('refusing a dev build: uncommitted changes to the SDK')
    expect(existsSync(join(dir, 'stage'))).toBe(false)
    rmSync(probe)
    git(['tag', 'v1.2.3'])
    const typo = build(temp('out'), '--dev', '--no-pack')
    expect(typo.exitCode).toBe(1)
    expect(out(typo)).toContain('HEAD is tagged v1.2.3, which is not a release tag (vYYYY.M.N or vYYYY.M.N-beta.K): fix the tag')
    git(['tag', '-d', 'v1.2.3'])
    expect(build(temp('out'), '--no-pack').exitCode).toBe(0)
  }, 120_000)
})

// ---- the built package, in a project that knows nothing of the harness

let app = ''
let pkgDir = ''

beforeAll(() => {
  app = temp('app')
  mkdirSync(join(app, 'vendor'))
  writeFileSync(join(app, 'vendor', `seeyourai-talk-sdk-${TEST_VERSION}.tgz`), readFileSync(tgz))
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    name: 'fresh-app', private: true, type: 'module',
    dependencies: { '@seeyourai/talk-sdk': `file:vendor/seeyourai-talk-sdk-${TEST_VERSION}.tgz` },
  }))
  pkgDir = join(app, 'node_modules', '@seeyourai', 'talk-sdk')
  if (npm) {
    // The real install: npm unpacks the tarball (nothing to fetch: the package has no dependencies).
    ok(run([npm, 'install', '--offline', '--no-audit', '--no-fund', '--ignore-scripts'], app))
  } else {
    mkdirSync(pkgDir, { recursive: true })
    ok(run(['tar', '-xzf', tgz, '-C', pkgDir, '--strip-components=1'], app))
  }
  // Third-party only: React (a peer) and its types. Nothing of the harness.
  mkdirSync(join(app, 'node_modules', '@types'), { recursive: true })
  for (const m of ['react', 'react-dom', '@types/react']) symlinkSync(join(ROOT, 'node_modules', m), join(app, 'node_modules', m))
}, 120_000)

describe('the built package in a fresh project', () => {
  test('the tarball holds package.json and dist only, with build.json; every bundled module is an SDK source', () => {
    const inTgz = readTarball(readFileSync(tgz))
    const files = [...inTgz.keys()]
    expect(files.every(f => f === 'package.json' || f.startsWith('dist/'))).toBe(true)
    for (const f of ['core.js', 'ui.js', 'server.js', 'cli.js', 'ui.css', 'README.md', 'build.json']) expect(files).toContain(`dist/${f}`)
    const build = JSON.parse(readFileSync(join(pkgDir, 'dist', 'build.json'), 'utf8'))
    expect(build).toEqual({ name: '@seeyourai/talk-sdk', version: TEST_VERSION, sources: SOURCES, release: true })
    // Bun marks each module it bundles with `// <path>`: all of them must be in SDK_SOURCES,
    // or a change there could slip past the release record.
    const mods = new Set<string>()
    for (const f of files.filter(f => f.endsWith('.js'))) {
      for (const m of new TextDecoder().decode(inTgz.get(f)).matchAll(/^\/\/ ((?:src|packages)\/\S+\.tsx?)$/gm)) mods.add(m[1]!)
    }
    expect(mods.size).toBeGreaterThan(20)
    for (const m of mods) expect([m, SDK_SOURCES.some(s => m === s || m.startsWith(`${s}/`))]).toEqual([m, true])
  })

  test('the install check holds the real npm install to the tarball, and to the host\'s sources', () => {
    const r = checkInstall({ appDir: app, host: { version: TEST_VERSION, sources: SOURCES } })
    expect(r.lines.filter(l => l.startsWith('FAIL'))).toEqual([])
    expect(r.lines[0]).toBe(`@seeyourai/talk-sdk ${TEST_VERSION} (sources ${SOURCES.slice(0, 12)}), as pinned`)
    expect(r.lines.join('\n')).toContain(`is built from the host's talk SDK sources (the host is ${TEST_VERSION}`)
  })

  test('the real tarball re-packed from other sources under the same version fails against the host', () => {
    const src = temp('repack')
    for (const [f, body] of readTarball(readFileSync(tgz))) { mkdirSync(join(src, 'package', dirname(f)), { recursive: true }); writeFileSync(join(src, 'package', f), body) }
    const bj = join(src, 'package', 'dist', 'build.json')
    writeFileSync(bj, JSON.stringify({ ...JSON.parse(readFileSync(bj, 'utf8')), sources: 'e'.repeat(64) }))
    const other = temp('app2')
    mkdirSync(join(other, 'vendor'))
    ok(run(['tar', '-czf', join(other, 'vendor', `seeyourai-talk-sdk-${TEST_VERSION}.tgz`), 'package'], src))
    cpSync(join(app, 'package.json'), join(other, 'package.json'))
    cpSync(join(src, 'package'), join(other, 'node_modules', '@seeyourai', 'talk-sdk'), { recursive: true })
    const fails = (host: HostInfo | null) => checkInstall({ appDir: other, host }).lines.filter(l => l.startsWith('FAIL'))
    expect(fails(null)).toEqual([]) // consistent with itself: only the host catches it
    expect(fails({ version: TEST_VERSION, sources: SOURCES })).toEqual([expect.stringContaining(`is not the ${TEST_VERSION} release: it was built from sources ${'e'.repeat(64)}`)])
  })

  nodeTest('Node imports core, ui and server and finds the documented API', () => {
    writeFileSync(join(app, 'probe.mjs'), `
      const core = await import('@seeyourai/talk-sdk')
      const sub = await import('@seeyourai/talk-sdk/core')
      const ui = await import('@seeyourai/talk-sdk/ui')
      const server = await import('@seeyourai/talk-sdk/server')
      const build = (await import('@seeyourai/talk-sdk/build.json', { with: { type: 'json' } })).default
      const pick = (m, names) => Object.fromEntries(names.map(n => [n, typeof m[n]]))
      console.log(JSON.stringify({
        same: core.createConverse === sub.createConverse,
        sources: server.TALK_SDK_SOURCES, buildSources: build.sources, buildCommit: build.commit, version: core.TALK_SDK_VERSION, uiVersion: ui.TALK_SDK_VERSION, serverVersion: server.TALK_SDK_VERSION, build: build.version,
        core: pick(core, ['createConverse', 'createPageSDK', 'appTransport', 'followThread', 'browserDeps', 'createDomSpeech', 'domRecorder', 'domMeter', 'createRecorder', 'createLive', 'createTurnNews', 'createLevelTracker', 'splitSpeech', 'PROFILES']),
        ui: pick(ui, ['TalkStage', 'Orb', 'HoldButton', 'Conversation', 'MicLevel', 'useSdkState', 'LiveButton']),
        server: pick(server, ['createAppTalkClient', 'AppTalkError', 'checkInstall', 'readTarball', 'pinFromSpec', 'APP_TALK_BASE', 'BOT_NAME', 'TALK_SDK_SOURCES']),
      }))
    `)
    const r = run([node!, 'probe.mjs'], app)
    expect(r.exitCode, out(r)).toBe(0)
    const got = JSON.parse(r.stdout.toString())
    expect(got.same).toBe(true)
    expect(got.sources).toBe(got.buildSources) // the bundle carries its sources hash (a release: no +dev)
    expect(got.buildCommit).toBeUndefined() // no commit: a clean build is the same at any commit
    expect([got.version, got.uiVersion, got.serverVersion, got.build]).toEqual(Array(4).fill(TEST_VERSION))
    for (const part of ['core', 'ui', 'server'] as const) for (const [k, v] of Object.entries(got[part])) expect(`${k}: ${v}`).not.toEndWith('undefined')
    expect(got.ui.TalkStage).toBe('function')
    expect(got.ui.Orb).toBe('function')
  })

  test('an app type-checks against it (bundler resolution, like a Vite app; and nodenext)', () => {
    writeFileSync(join(app, 'consumer.ts'), `
      import { createConverse, type ConverseIO, type ConverseReply, type TurnNews, appTransport, followThread, createPageSDK, browserDeps, domRecorder, TALK_SDK_VERSION } from '@seeyourai/talk-sdk'
      import { TalkStage } from '@seeyourai/talk-sdk/ui'
      import { createAppTalkClient, AppTalkError, type ThreadLine } from '@seeyourai/talk-sdk/server'
      interface Mine extends ConverseReply { mood: 'glad' | 'sad' }
      declare const io: ConverseIO<Mine>
      const c = createConverse<Mine>(io, { recorder: domRecorder() })
      c.on('reply', (r: Mine) => r.mood)
      c.on('turn', (n: TurnNews) => n.step)
      const client = createAppTalkClient({ token: () => 'x' })
      const v: string = TALK_SDK_VERSION
      async function f(): Promise<ThreadLine | null> { try { return await client.waitForReply('alphabot', '1') } catch (e) { if (e instanceof AppTalkError) e.code; return null } }
      const t = appTransport({ transcribe: async () => ({ text: '' }), send: async () => ({ id: '1' }) })
      const { sdk } = createPageSDK({ ...browserDeps({ transport: t, render: async () => { throw new Error('no voice') } }), profile: 'app', bot: 'alphabot', spokenSuffix: '' })
      followThread(async () => [], () => {})
      export { c, v, f, sdk, TalkStage }
    `)
    const base = { strict: true, target: 'ES2022', module: 'ESNext', lib: ['ES2022', 'DOM', 'DOM.Iterable'], jsx: 'react-jsx', noEmit: true, types: [], skipLibCheck: false }
    for (const [name, opts] of [['bundler', { moduleResolution: 'bundler', verbatimModuleSyntax: true }], ['nodenext', { module: 'NodeNext', moduleResolution: 'NodeNext' }]] as const) {
      writeFileSync(join(app, `tsconfig.${name}.json`), JSON.stringify({ compilerOptions: { ...base, ...opts }, files: ['consumer.ts'] }))
      const r = run([join(ROOT, 'node_modules', '.bin', 'tsc'), '-p', `tsconfig.${name}.json`], app)
      expect(out(r), name).toBe('')
    }
  }, 60_000)

  nodeTest('talk-sdk check (the CLI): the host via a harness checkout, and an edit or a wrong pin fails', () => {
    const cli = join(pkgDir, 'dist', 'cli.js')
    const check = (...a: string[]) => run([node!, cli, 'check', '--app', app, ...a], app)
    const plain = check()
    expect(plain.exitCode, out(plain)).toBe(0)
    expect(out(plain)).toContain('could not ask the host')
    expect(check('--strict').exitCode).toBe(1) // strict: no answer fails
    expect(check('--harness', temp('notgit'), '--strict').exitCode).toBe(1) // not a checkout: no answer
    // A harness checkout: its release tag and its SDK files. The temp clone, at the tag:
    git(['checkout', '-q', '--detach', `v${TEST_VERSION}`])
    const same = check('--harness', clone)
    expect(same.exitCode, out(same)).toBe(0)
    expect(out(same)).toContain(`is built from the host's talk SDK sources (the host is ${TEST_VERSION}`)
    expect(check('--harness', clone, '--strict').exitCode).toBe(0)
    // A checkout tagged with this version whose SDK sources are other ones.
    const wrong = check('--harness', tempRepo({ 'docs/talk-sdk.md': 'other' }, `v${TEST_VERSION}`).dir)
    expect(wrong.exitCode).toBe(1)
    expect(out(wrong)).toContain(`is not the ${TEST_VERSION} release`)
    const newer = check('--harness', tempRepo({ 'docs/talk-sdk.md': 'later' }, `v${NEXT_VERSION}`).dir)
    expect(newer.exitCode, out(newer)).toBe(0)
    expect(out(newer)).toContain(`a newer @seeyourai/talk-sdk ${NEXT_VERSION} is on the host`)
    expect(check('--harness', tempRepo({ 'docs/talk-sdk.md': 'later' }, 'v2031.1.3').dir, '--strict').exitCode).toBe(1)
    // Pinned to a tarball that is not there.
    const pj = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'))
    writeFileSync(join(app, 'package.json'), JSON.stringify({ ...pj, dependencies: { '@seeyourai/talk-sdk': 'file:vendor/seeyourai-talk-sdk-0.0.9.tgz' } }))
    const pin = run([node!, cli, 'check', '--app', app], app)
    expect(pin.exitCode).toBe(1)
    expect(out(pin)).toContain('cannot read the pinned tarball vendor/seeyourai-talk-sdk-0.0.9.tgz')
    writeFileSync(join(app, 'package.json'), JSON.stringify(pj))
    // Edited in the app's tree.
    const core = join(pkgDir, 'dist', 'core.js')
    writeFileSync(core, readFileSync(core, 'utf8') + '\n// a local fix\n')
    const edited = run([node!, cli, 'check', '--app', app], app)
    expect(edited.exitCode).toBe(1)
    expect(out(edited)).toContain('in dist/core.js')
  })
})
