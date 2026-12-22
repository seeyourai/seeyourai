// `seeyourai update` in a binary install: the rules (lib/core/binary-install.ts), then the
// whole update with an injected GitHub and release folder, serving the API,
// an authenticated asset download with its signed redirect, and a folder of release files. The
// "binary" is a small shell script that prints `seeyourai <version>`; a temp folder stands in
// for the binary's. Nothing here reaches the network, launchd or a real dashboard.

import { SIGN_IDENTIFIER, SIGNED_SAYS, writeSigningChoice, type SignExec } from '../src/lib/system/macos-signing.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  compressedAsset, describeBinaryPlan, parseGithubRelease, pickBinaryDownload, planBinaryUpdate, printedVersion, releaseAsset, releaseSource, releaseTag, sha256Of,
} from '../src/lib/core/binary-install.ts'
import { findRelease, runBinaryUpdate, type BinaryUpdateDeps, type BinaryUpdateOpts, type Exec } from '../src/update/binary.ts'
import { githubToken } from '../src/lib/core/github.ts'
import { lockHolderMe, takeUpdateLocks, updateLockHolder } from '../src/update/lock.ts'
import { readUpdateState, updateFiles } from '../src/update/state.ts'
import { EXIT } from '../src/update/run.ts'
import type { DaemonControl, HealthWant } from '../src/update/apply.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { mkdtempSync } from './tmp'
import { scheduleCheck } from '../src/schedules/update-check.ts'
import { updateAgentHooks } from '../src/session/restart-pending.ts'
import { RESTART_PENDING_FILE } from '../src/session/restart-after-update.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { globalConfigPath } from '../src/lib/core/global-config.ts'

describe('the rules', () => {
  test("this machine's release file", () => {
    expect(releaseAsset('darwin', 'arm64')).toBe('seeyourai-darwin-arm64')
    expect(releaseAsset('linux', 'x64')).toBe('seeyourai-linux-x64')
    expect(releaseAsset('darwin', 'x64')).toBeNull()
    expect(releaseAsset('linux', 'arm64')).toBeNull()
    expect(releaseAsset('win32', 'x64')).toBeNull()
  })

  test('--version takes a release with or without its v, a beta when named, nothing else', () => {
    expect(releaseTag('v2026.12.1')).toBe('v2026.12.1')
    expect(releaseTag('2026.12.1')).toBe('v2026.12.1')
    expect(releaseTag(' 2026.12.1 ')).toBe('v2026.12.1')
    expect(releaseTag('v2026.12.2-beta.1')).toBe('v2026.12.2-beta.1')
    expect(releaseTag('2026.12.2-beta.1')).toBe('v2026.12.2-beta.1')
    for (const bad of ['', 'latest', 'v2026.13.1', '2026.12', 'v1.2.3', 'vv2026.12.1', '2026.12.01', 'v2026.12.1-rc.1']) expect(releaseTag(bad)).toBeNull()
  })

  test("SHA256SUMS: sha256sum's two forms; only the exact name", () => {
    const a = 'a'.repeat(64), b = 'B'.repeat(64), c = 'c'.repeat(64)
    const sums = `${c}  seeyourai-darwin-arm64.sig\n${a}  seeyourai-darwin-arm64\n${b} *seeyourai-linux-x64\n`
    expect(sha256Of(sums, 'seeyourai-darwin-arm64')).toBe(a)
    expect(sha256Of(sums, 'seeyourai-linux-x64')).toBe('b'.repeat(64))
    expect(sha256Of(sums, 'install.sh')).toBeNull()
    expect(sha256Of('not a sums file', 'seeyourai-linux-x64')).toBeNull()
  })

  test('which file to download: the gzip copy when the release has it and SHA256SUMS a line for it, else the binary', () => {
    const a = 'a'.repeat(64), g = 'f'.repeat(64)
    const bin = 'seeyourai-linux-x64'
    expect(compressedAsset(bin)).toBe('seeyourai-linux-x64.gz')
    const all = () => true
    const both = `${a}  ${bin}\n${g}  ${bin}.gz\n`
    expect(pickBinaryDownload(both, bin, all)).toEqual({ name: `${bin}.gz`, sha256: g, gzip: true, binarySha256: a })
    // An older release: no copy, or a copy SHA256SUMS does not name.
    expect(pickBinaryDownload(both, bin, n => n === bin)).toEqual({ name: bin, sha256: a, gzip: false, binarySha256: a })
    expect(pickBinaryDownload(`${a}  ${bin}\n`, bin, all)).toEqual({ name: bin, sha256: a, gzip: false, binarySha256: a })
    // The copy alone: its own line is the check.
    expect(pickBinaryDownload(`${g}  ${bin}.gz\n`, bin, all)).toEqual({ name: `${bin}.gz`, sha256: g, gzip: true, binarySha256: null })
    // Another machine's copy is not this one's.
    expect(pickBinaryDownload(`${g}  seeyourai-darwin-arm64.gz\n`, bin, all)).toBeNull()
    expect(pickBinaryDownload(both, bin, () => false)).toBeNull()
  })

  test("what `version` printed", () => {
    expect(printedVersion('seeyourai 2026.12.2\n')).toBe('2026.12.2')
    expect(printedVersion('note: something\nseeyourai 2026.12.2-dev+abc1234\n')).toBe('2026.12.2-dev+abc1234')
    expect(printedVersion('2026.12.2\n')).toBeNull()
    expect(printedVersion('')).toBeNull()
  })

  test('newer is an update, older a downgrade that says so, the same nothing unless forced', () => {
    expect(planBinaryUpdate('2026.12.1', '2026.12.2')).toEqual({ kind: 'change', current: '2026.12.1', target: '2026.12.2', direction: 'update' })
    expect(planBinaryUpdate('2026.12.2', '2026.12.1')).toMatchObject({ kind: 'change', direction: 'downgrade' })
    expect(planBinaryUpdate('2026.12.2', '2026.12.2')).toMatchObject({ kind: 'current' })
    expect(planBinaryUpdate('2026.12.2', '2026.12.2', { force: true })).toMatchObject({ kind: 'change', direction: 'reinstall' })
    // A dev build sorts below the release it names; a beta below its release.
    expect(planBinaryUpdate('2026.12.2-dev+abc1234', '2026.12.2')).toMatchObject({ direction: 'update' })
    expect(planBinaryUpdate('2026.12.2', '2026.12.3-beta.1')).toMatchObject({ direction: 'update' })
    expect(planBinaryUpdate('2026.12.10', '2026.12.9')).toMatchObject({ direction: 'downgrade' })
    expect(describeBinaryPlan(planBinaryUpdate('2026.12.2', '2026.12.1'))).toContain('downgrade from 2026.12.2 to 2026.12.1')
  })

  test('where releases come from: GitHub, or the folder install.sh reads', () => {
    expect(releaseSource({})).toEqual({ kind: 'github', api: 'https://api.github.com/repos/seeyourai/seeyourai/releases' })
    expect(releaseSource({ SEEYOURAI_RELEASE_URL: '' })).toMatchObject({ kind: 'github' })
    expect(releaseSource({ SEEYOURAI_RELEASE_URL: 'http://x/rel/' })).toEqual({ kind: 'folder', base: 'http://x/rel' })
    expect(releaseSource({ SEEYOURAI_RELEASE_URL: 'file:///tmp/rel' })).toEqual({ kind: 'folder', base: 'file:///tmp/rel' })
  })

  test("GitHub's release JSON", () => {
    const r = parseGithubRelease({ tag_name: 'v2026.12.2', assets: [{ name: 'SHA256SUMS', url: 'https://api/a/1', browser_download_url: 'https://dl/SHA256SUMS' }, { name: 'x' }] })
    expect(r).toEqual({ tag: 'v2026.12.2', version: '2026.12.2', files: { SHA256SUMS: { api: 'https://api/a/1', browser: 'https://dl/SHA256SUMS' } } })
    expect(() => parseGithubRelease({ tag_name: 'nightly' })).toThrow('not a release tag')
    expect(() => parseGithubRelease(null)).toThrow()
  })
})

// --- the stand-in for GitHub -------------------------------------------------------------

const ASSET = 'seeyourai-linux-x64'
const MAC = 'seeyourai-darwin-arm64'
const TOKEN = 'ghp_SECRETtoken1234567890'
const script = (version: string) => `#!/bin/sh\ncase "$1" in version) echo "seeyourai ${version}" ;; *) exit 3 ;; esac\n`
const sha = (s: string | Uint8Array) => new Bun.CryptoHasher('sha256').update(s).digest('hex')
const gzOf = (r: FakeRelease) => r.gzBytes ?? Bun.gzipSync(new TextEncoder().encode(r.body))
const names = (r: FakeRelease) => [
  ...(r.gzOnly ? [] : [ASSET, MAC]),
  ...(r.gz && !r.gzMissing ? [`${ASSET}.gz`, `${MAC}.gz`] : []),
  'SHA256SUMS',
]

/**
 * A release. `gz`: it carries each binary's gzip copy (`gzBytes` instead of the real one), with its
 * SHA256SUMS line; `gzOnly`: and not the binaries; `gzMissing`: the line, but no file.
 */
interface FakeRelease { tag: string; body: string; sums?: string; prerelease?: boolean; gz?: boolean; gzBytes?: Uint8Array; gzOnly?: boolean; gzMissing?: boolean }
let root: string
let home: string
let binary: string
const base = 'https://releases.example.invalid'
let http: typeof fetch
let releases: FakeRelease[]
/** Requests the stand-in got: path, and whether it carried a token. */
let seen: { path: string; auth: string | null }[]
/** When anonymous release lookup is refused, serve assets through the API. */
let requiresToken: boolean
let out: string[]

const OLD = script('2026.12.1')

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-binupd-')))
  home = join(root, 'home')
  mkdirSync(join(root, 'bin'), { recursive: true })
  mkdirSync(home, { recursive: true })
  binary = join(root, 'bin', 'seeyourai')
  writeFileSync(binary, OLD, { mode: 0o755 })
  releases = [
    { tag: 'v2026.12.1', body: script('2026.12.1') },
    { tag: 'v2026.12.2', body: script('2026.12.2') },
    { tag: 'v2026.12.3-beta.1', body: script('2026.12.3-beta.1'), prerelease: true },
  ]
  seen = []
  requiresToken = false
  out = []
  const json = (r: FakeRelease) => ({
    tag_name: r.tag,
    prerelease: !!r.prerelease,
    assets: names(r).map(n => ({ name: n, url: `${base}/api/assets/${r.tag}/${n}`, browser_download_url: `${base}/dl/${r.tag}/${n}` })),
  })
  // Both machines' files are the same script here.
  const file = (r: FakeRelease, name: string): string | Uint8Array | null => {
    if (!names(r).includes(name)) return null
    if (name === ASSET || name === MAC) return r.body
    if (name === `${ASSET}.gz` || name === `${MAC}.gz`) return gzOf(r)
    if (name === 'SHA256SUMS') {
      if (r.sums !== undefined) return r.sums
      const lines = r.gzOnly ? [] : [`${sha(r.body)}  ${ASSET}`, `${sha(r.body)}  ${MAC}`]
      if (r.gz) lines.push(`${sha(gzOf(r))}  ${ASSET}.gz`, `${sha(gzOf(r))}  ${MAC}.gz`)
      return lines.join('\n') + '\n'
    }
    return null
  }
  http = Object.assign(async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(url instanceof Request ? url.url : url)
    const headers = new Headers(init?.headers ?? (url instanceof Request ? url.headers : undefined))
    const auth = headers.get('authorization')
    seen.push({ path: u.pathname, auth })
    const p = u.pathname.split('/').filter(Boolean)
    const authed = auth === `Bearer ${TOKEN}`
    if (requiresToken && p[0] !== 'signed' && p[0] !== 'dl' && p[0] !== 'folder' && !authed) return new Response('{"message":"Not Found"}', { status: 404 })
    // GET /repos/o/r/releases/latest: the newest that is not a pre-release.
    if (p.join('/') === 'repos/o/r/releases/latest') {
      const r = releases.filter(x => !x.prerelease).at(-1)
      return r ? Response.json(json(r)) : new Response('{"message":"Not Found"}', { status: 404 })
    }
    if (p.slice(0, 5).join('/') === 'repos/o/r/releases/tags') {
      const r = releases.find(x => x.tag === decodeURIComponent(p[5]!))
      return r ? Response.json(json(r)) : new Response('{"message":"Not Found"}', { status: 404 })
    }
    // An asset through the API: a redirect to a signed URL, as GitHub answers.
    if (p[0] === 'api' && p[1] === 'assets') {
      if (headers.get('accept') !== 'application/octet-stream') return new Response('{"message":"json"}', { status: 415 })
      return new Response(null, { status: 302, headers: { location: `${base}/signed/${p[2]}/${p[3]}?X-Amz-Signature=abc` } })
    }
    // The signed URL refuses a second credential, as S3 does.
    if (p[0] === 'signed') {
      if (auth) return new Response('Only one auth mechanism allowed', { status: 400 })
      const r = releases.find(x => x.tag === p[1])
      const f = r && file(r, p[2]!)
      return f === null || f === undefined ? new Response('', { status: 404 }) : new Response(f)
    }
    if (p[0] === 'dl') {
      if (requiresToken) return new Response('Not Found', { status: 404 })
      const r = releases.find(x => x.tag === p[1])
      const f = r && file(r, p[2]!)
      return f === null || f === undefined ? new Response('', { status: 404 }) : new Response(f)
    }
    // A folder of one release's files, as install.sh reads SEEYOURAI_RELEASE_URL.
    if (p[0] === 'folder') {
      const r = releases.find(x => x.tag === 'v2026.12.2')!
      const f = file(r, p[1]!)
      return f === null ? new Response('', { status: 404 }) : new Response(f)
    }
    return new Response('', { status: 404 })
  }, { preconnect: fetch.preconnect })
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** codesign is never really run here: recorded and answered. Everything else (the staged file's `version`) runs. */
const codesigned: string[][] = []
const exec = (o: { codesignOk?: boolean } = {}): Exec => async (cmd, x) => {
  if (cmd[0] === 'codesign') { codesigned.push(cmd); return { code: cmd[1] === '-v' ? (o.codesignOk ? 0 : 1) : 0, stdout: '', stderr: '' } }
  return execCapture(cmd, x)
}

const restarts: string[] = []
const service = (health: boolean[] = [true]): DaemonControl => ({
  service: true,
  describe: 'fake service',
  status: async () => ({ pid: 111, sha: null, version: '2026.12.1' }),
  restart: async () => { restarts.push('restart') },
  healthy: async (want: HealthWant) => { restarts.push(`healthy ${'version' in want ? want.version : '?'}`); return health.shift() ?? true ? { ok: true, pid: 222 } : { ok: false, why: 'nothing answered on /healthz' } },
})

const deps = (over: Partial<BinaryUpdateDeps> = {}): BinaryUpdateDeps => ({
  out: l => out.push(l),
  env: {},
  fetch: http,
  api: `${base}/repos/o/r/releases`,
  token: async () => null,
  exec: exec(),
  platform: 'linux',
  arch: 'x64',
  daemon: async () => ({ service: false, why: 'not a service here' }),
  runningBots: async () => [],
  onSignal: () => () => {},
  ...over,
})
const run = (o: Partial<BinaryUpdateOpts> = {}, d: Partial<BinaryUpdateDeps> = {}) =>
  runBinaryUpdate({ home, dir: binary, binary, current: '2026.12.1', ...o }, deps(d))

/** The binary's folder holds the binary and nothing else: no temporary file, no kept copy, no lock left. */
const onlyTheBinary = () => expect(readdirSync(join(root, 'bin'))).toEqual(['seeyourai'])
const assetDownloads = () => seen.filter(s => /seeyourai-(linux-x64|darwin-arm64)(\.gz)?$/.test(s.path))
const text = () => out.join('\n')

describe('seeyourai update, binary install', () => {
  test('the latest release: downloaded, checked, put in place in one step', async () => {
    expect(await run()).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    expect(statSync(binary).mode & 0o777).toBe(0o755)
    onlyTheBinary()
    expect(text()).toContain(`checksum: ok (${sha(script('2026.12.2'))})`)
    expect(text()).toContain('Updated: 2026.12.1 → 2026.12.2.')
    expect(text()).toContain(`${join(home, 'runtime')}/ can be deleted`)
    const s = readUpdateState(home)!
    expect(s).toMatchObject({ state: 'done', outcome: 'updated', oldVersion: '2026.12.1', newVersion: '2026.12.2', target: 'v2026.12.2', dir: binary })
    expect(updateLockHolder(home)).toBeNull()
    // The latest, not the beta after it: a beta is only installed by naming it.
    expect(seen.map(x => x.path)).toContain('/repos/o/r/releases/latest')
    expect(codesigned).toEqual([]) // not on Linux
  })

  test('worker revocation during staging prevents the binary swap', async () => {
    const authorize = async () => {
      expect(assetDownloads().length).toBeGreaterThan(0)
      throw new Error('worker revoked')
    }
    expect(await run({}, { authorize })).toBe(EXIT.error)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.1'))
    expect(text()).toContain('worker update authorization failed')
    onlyTheBinary()
  })

  test('--version, with or without its v; an older one is a downgrade and says so', async () => {
    writeFileSync(binary, script('2026.12.2'))
    expect(await run({ current: '2026.12.2', tag: releaseTag('2026.12.1')! })).toBe(EXIT.ok)
    expect(text()).toContain('downgrade from 2026.12.2 to 2026.12.1')
    expect(text()).toContain('Downgraded: 2026.12.2 → 2026.12.1.')
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.1'))
    expect(seen.map(x => x.path)).toContain('/repos/o/r/releases/tags/v2026.12.1')
    out = []
    expect(await run({ tag: releaseTag('v2026.12.2')! })).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
  })

  test('a beta is installed when it is named', async () => {
    expect(await run({ tag: 'v2026.12.3-beta.1' })).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.3-beta.1'))
  })

  test('an unknown version: a clear error, nothing changed; --check says it does not exist', async () => {
    expect(await run({ tag: 'v2026.12.9', check: true })).toBe(EXIT.error)
    expect(text()).toContain('there is no release v2026.12.9')
    expect(existsSync(updateFiles(home).state)).toBe(false) // --check records nothing
    out = []
    expect(await run({ tag: 'v2026.12.9' })).toBe(EXIT.error)
    expect(text()).toContain('there is no release v2026.12.9')
    expect(text()).toContain('Nothing was changed')
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    expect(readUpdateState(home)).toMatchObject({ outcome: 'failed', target: 'v2026.12.9' })
    onlyTheBinary()
  })

  test('--check: says current and latest, changes nothing, downloads nothing, records nothing', async () => {
    expect(await run({ check: true })).toBe(EXIT.ok)
    expect(text()).toContain('update available: 2026.12.1 → 2026.12.2')
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    expect(assetDownloads()).toEqual([])
    expect(existsSync(updateFiles(home).state)).toBe(false)
    expect(existsSync(updateFiles(home).lock)).toBe(false)
    onlyTheBinary()
    out = []
    expect(await run({ check: true, tag: 'v2026.12.1', current: '2026.12.2' })).toBe(EXIT.ok)
    expect(text()).toContain('downgrade from 2026.12.2 to 2026.12.1')
    expect(text()).toContain('No newer update available.')
  })

  test('already on it: says so and downloads nothing; --force reinstalls', async () => {
    const told: unknown[] = []
    const recorded = (outcome: unknown) => { told.push(outcome) }
    expect(await run({ current: '2026.12.2' }, { recorded })).toBe(EXIT.ok)
    expect(text()).toContain('already v2026.12.2')
    expect(assetDownloads()).toEqual([])
    expect(readUpdateState(home)?.outcome).toBe('up-to-date')
    expect(await run({ current: '2026.12.2', force: true }, { recorded })).toBe(EXIT.ok)
    expect(told).toEqual(['up-to-date', 'updated'])
    expect(text()).toContain('Reinstalled: 2026.12.2.')
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
  })

  test('a download that does not match SHA256SUMS is refused: the old binary stays, the download goes', async () => {
    releases[1]!.sums = `${sha('something else')}  ${ASSET}\n`
    expect(await run()).toBe(EXIT.error)
    expect(text()).toContain(`${ASSET} does not match SHA256SUMS`)
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    onlyTheBinary()
    expect(readUpdateState(home)).toMatchObject({ outcome: 'failed' })
  })

  test('SHA256SUMS without a line for this machine: refused', async () => {
    releases[1]!.sums = `${sha(releases[1]!.body)}  seeyourai-darwin-arm64\n`
    expect(await run()).toBe(EXIT.error)
    expect(text()).toContain(`SHA256SUMS has no line for ${ASSET}`)
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    onlyTheBinary()
  })

  test('a binary that says another version than its release is refused; one that does not run too', async () => {
    releases[1]!.body = script('2026.12.3')
    expect(await run()).toBe(EXIT.error)
    expect(text()).toContain('says it is 2026.12.3, not 2026.12.2')
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    onlyTheBinary()
    releases[1]!.body = '#!/bin/sh\nexit 4\n'
    out = []
    expect(await run()).toBe(EXIT.error)
    expect(text()).toContain('did not run')
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    onlyTheBinary()
  })

  test('a machine no release is built for: a clear error, nothing asked of the network', async () => {
    expect(await run({}, { platform: 'win32', arch: 'x64' })).toBe(EXIT.error)
    expect(text()).toContain('no release binary is built for win32 x64')
    expect(seen).toEqual([])
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
  })

  test('macOS: signing is on but its identity is gone: the update goes on and says it is not signed', async () => {
    writeSigningChoice(home, true)
    expect(await run({}, { platform: 'darwin', arch: 'arm64', exec: exec({ codesignOk: true }) })).toBe(EXIT.ok)
    expect(text()).toContain('missing or incomplete: this update is not signed')
    writeSigningChoice(home, false)
    expect(await run({}, { platform: 'darwin', arch: 'arm64', exec: exec({ codesignOk: true }) })).toBe(EXIT.ok)
    expect(text().split('this update is not signed')).toHaveLength(2)
  })

  test('macOS: its own file, and an ad-hoc signature when the one it has does not hold', async () => {
    codesigned.length = 0
    expect(await run({}, { platform: 'darwin', arch: 'arm64', exec: exec({ codesignOk: false }) })).toBe(EXIT.ok)
    expect(assetDownloads().map(s => s.path)).toEqual([`/dl/v2026.12.2/${MAC}`])
    expect(codesigned.map(c => c.slice(0, 2).join(' '))).toEqual(['codesign -v', 'codesign -s'])
    expect(codesigned[1]).toEqual(['codesign', '-s', '-', '-f', expect.stringContaining('.seeyourai.download.')])
    expect(text()).toContain('signed: ad hoc')
    onlyTheBinary()
    // A signature that holds is left alone.
    codesigned.length = 0
    expect(await run({ force: true, current: '2026.12.2' }, { platform: 'darwin', arch: 'arm64', exec: exec({ codesignOk: true }) })).toBe(EXIT.ok)
    expect(codesigned.map(c => c[1])).toEqual(['-v'])
  })

  const SHA = 'AB'.repeat(20)
  /** An identity that looks whole, and every signing command answered by a stub (`security` is never run). */
  const identity = (o: { fail?: boolean; wontRun?: boolean } = {}) => {
    writeSigningChoice(home, true)
    mkdirSync(join(home, 'signing'), { recursive: true })
    for (const n of ['identity.p12', 'p12-pass', 'cert.pem']) writeFileSync(join(home, 'signing', n), 'demo\n')
    const signed: string[] = []
    const stub: SignExec = async cmd => {
      const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' })
      if (cmd[1] === 'x509') return ok(`SHA1 Fingerprint=${SHA.match(/../g)!.join(':')}`)
      if (cmd[1] === 'list-keychains') return ok('    "/tmp/demo/login.keychain-db"')
      if (cmd[1] === '--force') { signed.push(cmd.at(-1)!); writeFileSync(cmd.at(-1)!, script('2026.12.2') + '# signed\n'); return { code: o.fail ? 1 : 0, stdout: '', stderr: '' } }
      if (cmd[1] === '-d') return { code: 0, stdout: '', stderr: `identifier "${SIGN_IDENTIFIER}" and certificate leaf = H"${SHA.toLowerCase()}"` }
      if (cmd[1] === 'version') return o.wontRun ? { code: 137, stdout: '', stderr: 'Killed' } : ok('seeyourai 2026.12.2')
      return ok()
    }
    return { signed, signing: { exec: stub } }
  }
  const mac = { platform: 'darwin', arch: 'arm64' }

  test('macOS with no signing identity: as before, not a word about it', async () => {
    codesigned.length = 0
    expect(await run({}, { ...mac, exec: exec({ codesignOk: true }) })).toBe(EXIT.ok)
    expect(codesigned.map(c => c[1])).toEqual(['-v'])
    expect(text()).not.toMatch(/identity|signed|privacy/)
  })

  test('macOS with an identity: signs the download, never the running binary', async () => {
    const id = identity()
    codesigned.length = 0
    expect(await run({}, { ...mac, exec: exec({ codesignOk: false }), signing: id.signing })).toBe(EXIT.ok)
    expect(id.signed).toHaveLength(1)
    expect(id.signed[0]).toContain('.seeyourai.download.')
    expect(codesigned).toEqual([]) // no ad hoc one needed
    expect(text()).toContain(SIGNED_SAYS)
    expect(readFileSync(binary, 'utf8')).toContain('# signed')
    expect(statSync(binary).mode & 0o777).toBe(0o755)
    onlyTheBinary()
  })

  test('macOS with signing turned off: does not sign', async () => {
    const id = identity()
    writeSigningChoice(home, false)
    expect(await run({}, { ...mac, exec: exec({ codesignOk: true }), signing: id.signing })).toBe(EXIT.ok)
    expect(id.signed).toEqual([])
    expect(text()).not.toContain(SIGNED_SAYS)
  })

  test('macOS with an identity but no choice: does not sign', async () => {
    const id = identity()
    rmSync(join(home, 'computer-settings.json'))
    expect(await run({}, { ...mac, exec: exec({ codesignOk: true }), signing: id.signing })).toBe(EXIT.ok)
    expect(id.signed).toEqual([])
  })

  for (const [what, o] of [['signing fails', { fail: true }], ['the signed copy does not run', { wontRun: true }]] as const) test(`macOS: when ${what}, one warning and the update goes on with the release's own bytes`, async () => {
    const id = identity(o)
    codesigned.length = 0
    expect(await run({}, { ...mac, exec: exec({ codesignOk: false }), signing: id.signing })).toBe(EXIT.ok)
    expect(out.filter(l => l.startsWith('warn:'))).toEqual([expect.stringContaining("could not sign it with this Mac's identity")])
    expect(codesigned.map(c => c[1])).toEqual(['-v', '-s'])
    expect(text()).toContain('signed: ad hoc')
    expect(text()).not.toContain(SIGNED_SAYS)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    onlyTheBinary()
  })

  test('the folder SEEYOURAI_RELEASE_URL names: its version is what its binary says; no token goes there', async () => {
    expect(await run({}, { env: { SEEYOURAI_RELEASE_URL: `${base}/folder/` }, token: async () => ({ token: TOKEN, from: 'GH_TOKEN' }) })).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    expect(seen.every(s => s.path.startsWith('/folder/'))).toBe(true)
    expect(seen.every(s => s.auth === null)).toBe(true)
    onlyTheBinary()
    // --version must be what the folder holds.
    writeFileSync(binary, OLD)
    out = []
    expect(await run({ tag: 'v2026.12.1' }, { env: { SEEYOURAI_RELEASE_URL: `${base}/folder` } })).toBe(EXIT.error)
    expect(text()).toContain('says it is 2026.12.2, not 2026.12.1')
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    onlyTheBinary()
    // --check downloads to tell, and still changes nothing.
    out = []
    expect(await run({ check: true }, { env: { SEEYOURAI_RELEASE_URL: `${base}/folder` } })).toBe(EXIT.ok)
    expect(text()).toContain('update available: 2026.12.1 → 2026.12.2')
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    onlyTheBinary()
  })

  test('after an anonymous refusal: the token goes to the API only, the signed download gets none, and it is never printed', async () => {
    requiresToken = true
    // Without a token, report the failed lookup.
    expect(await run()).toBe(EXIT.error)
    expect(text()).toContain('has no published release')
    out = []
    expect(await run({}, { token: async () => ({ token: TOKEN, from: 'GH_TOKEN' }) })).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    const authed = seen.filter(s => s.auth)
    expect(authed.length).toBeGreaterThan(0)
    expect(authed.every(s => s.path.startsWith('/repos/') || s.path.startsWith('/api/assets/'))).toBe(true)
    expect(seen.filter(s => s.path.startsWith('/signed/')).map(s => s.auth)).toEqual([null, null])
    // Nowhere: not the output, not the run's files.
    const files = updateFiles(home)
    const everything = [text(), ...[files.output, files.state, files.history].map(f => (existsSync(f) ? readFileSync(f, 'utf8') : ''))].join('\n')
    expect(everything).not.toContain(TOKEN)
    expect(everything).not.toContain('SECRET')
    expect(out).toContain('using a GitHub token (rate limit)')
  })

  test('a refused token: says which source it came from, never the token', async () => {
    requiresToken = true
    const bad = 'ghp_WRONGtoken'
    expect(await run({}, { token: async () => ({ token: bad, from: 'GITHUB_TOKEN' }) })).toBe(EXIT.error)
    expect(text()).not.toContain(bad)
  })

  test('the lock: a second update is refused while one runs, and changes nothing', async () => {
    const other = takeUpdateLocks(home, binary, lockHolderMe('other-run'))
    expect(other.ok).toBe(true)
    try {
      expect(await run()).toBe(EXIT.error)
      expect(text()).toContain('another update is running')
      expect(readFileSync(binary, 'utf8')).toBe(OLD)
      expect(assetDownloads()).toEqual([])
    } finally {
      if (other.ok) other.release()
    }
    // The binary's own lock is beside it, and is let go after a run.
    expect(await run()).toBe(EXIT.ok)
    onlyTheBinary()
  })

  test('the dashboard service is restarted on the new binary, and the running bots are named, not restarted', async () => {
    restarts.length = 0
    expect(await run({}, { daemon: async () => service([true]), runningBots: async () => ['alpha', 'beta'] })).toBe(EXIT.ok)
    expect(restarts).toEqual(['restart', 'healthy 2026.12.2'])
    expect(text()).toContain('the dashboard answers on 2026.12.2')
    expect(text()).toContain('alpha, beta')
    expect(text()).toContain('seeyourai agent restart <agent>')
    onlyTheBinary()
  })

  test('the dashboard does not come back on it: the old binary is put back, and the dashboard on that', async () => {
    restarts.length = 0
    expect(await run({}, { daemon: async () => service([false, true]) })).toBe(EXIT.rolledBack)
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    expect(restarts).toEqual(['restart', 'healthy 2026.12.2', 'restart', 'healthy 2026.12.1'])
    expect(text()).toContain('UPDATE ROLLED BACK')
    expect(readUpdateState(home)).toMatchObject({ outcome: 'rolled-back', restored: true })
    onlyTheBinary()
  })

  test('after the restart it waits for one tick: running is said, none is a warning in the output and the record, the update stands', async () => {
    const ok = scheduleCheck({ wasRunning: true, lastTickAt: () => Date.now() + 1000, installed: async () => 'this', reload: async () => '', sleep: async () => {} })
    expect(await run({}, { daemon: async () => service([true]), schedules: () => ok })).toBe(EXIT.ok)
    expect(text()).toContain('Schedules are running.')
    expect(readUpdateState(home)).toMatchObject({ outcome: 'updated', schedules: 'running' })
    let t = 0
    const none = scheduleCheck({ wasRunning: true, lastTickAt: () => null, installed: async () => 'this', reload: async () => '', now: () => t, sleep: async ms => { t += ms } })
    expect(await run({}, { daemon: async () => service([true]), schedules: () => none })).toBe(EXIT.ok)
    expect(text()).toContain('WARNING: schedules are not running')
    expect(readUpdateState(home)).toMatchObject({ outcome: 'updated', schedules: 'not-running', todo: expect.stringContaining('seeyourai background on') })
  })

  test('not a service here: not restarted, and it says how', async () => {
    expect(await run()).toBe(EXIT.ok)
    expect(text()).toContain('The dashboard was not restarted: not a service here. It runs')
  })
})

describe('the gzip copy', () => {
  const gzRelease = (o: Partial<FakeRelease> = {}) => Object.assign(releases[1]!, { gz: true }, o)

  test('preferred: only the copy is downloaded, and the binary it unpacks to is checked and installed', async () => {
    gzRelease()
    expect(await run()).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    expect(statSync(binary).mode & 0o777).toBe(0o755)
    expect(assetDownloads().map(s => s.path)).toEqual([`/dl/v2026.12.2/${ASSET}.gz`])
    expect(text()).toContain(`downloading ${ASSET}.gz`)
    expect(text()).toContain(`checksum: ok (${sha(script('2026.12.2'))}), decompressed from ${ASSET}.gz`)
    onlyTheBinary()
  })

  test("an older release has no copy: the binary, as before", async () => {
    expect(await run()).toBe(EXIT.ok)
    expect(assetDownloads().map(s => s.path)).toEqual([`/dl/v2026.12.2/${ASSET}`])
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
  })

  test('a copy that does not match its line is refused, and the binary is not tried instead', async () => {
    gzRelease({ gzBytes: Bun.gzipSync('#!/bin/sh\necho tampered\n') })
    const r = releases[1]!
    r.sums = `${sha(r.body)}  ${ASSET}\n${sha(Bun.gzipSync(new TextEncoder().encode(r.body)))}  ${ASSET}.gz\n`
    expect(await run()).toBe(EXIT.error)
    expect(text()).toContain(`${ASSET}.gz does not match SHA256SUMS`)
    expect(assetDownloads().map(s => s.path)).toEqual([`/dl/v2026.12.2/${ASSET}.gz`])
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    onlyTheBinary()
    expect(readUpdateState(home)).toMatchObject({ outcome: 'failed' })
  })

  test("a copy that unpacks to something else than the binary's line is refused", async () => {
    gzRelease({ gzBytes: Bun.gzipSync(script('2026.12.9')) }) // its own line matches it: SHA256SUMS is built from gzOf
    expect(await run()).toBe(EXIT.error)
    expect(text()).toContain(`${ASSET}, decompressed from ${ASSET}.gz, does not match SHA256SUMS`)
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    onlyTheBinary()
  })

  test('a copy that is not gzip is refused', async () => {
    gzRelease({ gzBytes: new TextEncoder().encode('not gzip at all') })
    expect(await run()).toBe(EXIT.error)
    expect(text()).toContain(`could not decompress ${ASSET}.gz`)
    expect(readFileSync(binary, 'utf8')).toBe(OLD)
    onlyTheBinary()
  })

  test('the copy alone, with no line for the binary: its own checksum is the check', async () => {
    gzRelease({ gzOnly: true })
    expect(await run()).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    expect(text()).toContain(`checksum: ok (${sha(Bun.gzipSync(new TextEncoder().encode(script('2026.12.2'))))}), decompressed from ${ASSET}.gz`)
  })

  test('the folder SEEYOURAI_RELEASE_URL names: the copy when its SHA256SUMS names it; the binary when the file is not there', async () => {
    gzRelease()
    const env = { SEEYOURAI_RELEASE_URL: `${base}/folder` }
    expect(await run({}, { env })).toBe(EXIT.ok)
    expect(assetDownloads().map(s => s.path)).toEqual([`/folder/${ASSET}.gz`])
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    onlyTheBinary()
    // SHA256SUMS names the copy, the folder does not have it.
    writeFileSync(binary, OLD)
    seen = []
    out = []
    gzRelease({ gzMissing: true })
    expect(await run({}, { env })).toBe(EXIT.ok)
    expect(assetDownloads().map(s => s.path)).toEqual([`/folder/${ASSET}.gz`, `/folder/${ASSET}`])
    expect(text()).toContain(`note: could not download ${ASSET}.gz (HTTP 404); downloading ${ASSET} instead`)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    onlyTheBinary()
  })

  test('after an anonymous refusal: the copy through the API too, its signed download without the token', async () => {
    requiresToken = true
    gzRelease()
    expect(await run({}, { token: async () => ({ token: TOKEN, from: 'GH_TOKEN' }) })).toBe(EXIT.ok)
    expect(readFileSync(binary, 'utf8')).toBe(script('2026.12.2'))
    expect(seen.filter(x => x.path.endsWith('.gz')).map(x => [x.path, x.auth !== null])).toEqual([
      [`/api/assets/v2026.12.2/${ASSET}.gz`, true],
      [`/signed/v2026.12.2/${ASSET}.gz`, false],
    ])
    expect(text()).not.toContain(TOKEN)
  })

  test('macOS: its own copy', async () => {
    gzRelease()
    expect(await run({}, { platform: 'darwin', arch: 'arm64', exec: exec({ codesignOk: true }) })).toBe(EXIT.ok)
    expect(assetDownloads().map(s => s.path)).toEqual([`/dl/v2026.12.2/${MAC}.gz`])
  })
})

// An installed older `seeyourai update` downloads seeyourai-<os>-<arch> by name and checks it against
// that name's line: a release must keep both until no supported version does.
describe('the release workflow', () => {
  const wf = readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'release.yml'), 'utf8')
  test('publishes each binary AND its gzip copy, every one with a SHA256SUMS line', () => {
    const sums = wf.split('\n').find(l => l.includes('> SHA256SUMS'))!
    for (const f of [ASSET, MAC, `${ASSET}.gz`, `${MAC}.gz`, 'install.sh']) expect(sums.split(/\s+/)).toContain(f)
    expect(wf).toContain('gzip -9 -n -c "$b" > "$b.gz"')
    expect(wf).toContain('gh release upload "$GITHUB_REF_NAME" out/* --clobber')
    expect(releaseAsset('darwin', 'arm64')).toBe(MAC)
    expect(releaseAsset('linux', 'x64')).toBe(ASSET)
  })
})

describe('the GitHub token', () => {
  test.each([200, 401, 403, 404, 429, 500])('HTTP %i on the anonymous request controls whether a token is tried', async status => {
    const events: string[] = []
    const request = Object.assign(async (_url: string | URL | Request, init?: RequestInit) => {
      const authorization = new Headers(init?.headers).get('authorization')
      events.push(authorization ?? 'anonymous request')
      if (status === 200 || authorization === `Bearer ${TOKEN}`) return Response.json({ tag_name: 'v2026.12.2' })
      return Response.json({ message: 'request failed' }, { status })
    }, { preconnect: fetch.preconnect })
    const result = findRelease(releaseSource({}, `${base}/repos/o/r/releases`), undefined, {
      fetch: request,
      token: async () => {
        events.push('token lookup')
        return { token: TOKEN, from: 'GH_TOKEN' }
      },
    })
    if ([403, 404, 429].includes(status)) {
      expect(await result).toMatchObject({ version: '2026.12.2', token: TOKEN })
      expect(events).toEqual(['anonymous request', 'token lookup', `Bearer ${TOKEN}`])
    } else {
      if (status === 200) expect(await result).toMatchObject({ version: '2026.12.2', token: null })
      else await expect(result).rejects.toThrow(`GitHub answered ${status}`)
      expect(events).toEqual(['anonymous request'])
    }
  })

  const none = () => null
  test('GH_TOKEN, then GITHUB_TOKEN, then gh; none at all is fine', async () => {
    const neverRun: Exec = async () => { throw new Error('gh must not be asked') }
    expect(await githubToken({ GH_TOKEN: 'a', GITHUB_TOKEN: 'b' }, neverRun, none)).toEqual({ token: 'a', from: 'GH_TOKEN' })
    expect(await githubToken({ GITHUB_TOKEN: 'b' }, neverRun, none)).toEqual({ token: 'b', from: 'GITHUB_TOKEN' })
    const gh: Exec = async cmd => (cmd.slice(1).join(' ') === 'auth token' ? { code: 0, stdout: 'gho_fromgh\n', stderr: '' } : { code: 1, stdout: '', stderr: '' })
    expect(await githubToken({}, gh, () => '/usr/bin/gh')).toEqual({ token: 'gho_fromgh', from: '`gh auth token`' })
    const out: Exec = async () => ({ code: 1, stdout: '', stderr: 'not logged in' })
    expect(await githubToken({}, out, () => '/usr/bin/gh')).toBeNull()
    expect(await githubToken({}, neverRun, none)).toBeNull()
  })
})

// --- the running agents are asked to restart onto the new code ----------------
// The deps `seeyourai update` passes (updateAgentHooks, as src/cli/machine.ts wires it), over a temp
// home with declared agents. tmux is never asked: "running" is a fake hasSession.

describe('seeyourai update, binary install: running agents are asked to prepare for a restart', () => {
  /** Declares agents in <home>/bots; returns the harness folder this binary runs from. */
  const declare = (agents: Record<string, Record<string, string>>) => {
    for (const [name, env] of Object.entries(agents)) {
      mkdirSync(join(home, 'bots'), { recursive: true })
      writeFileSync(join(home, 'bots', `${name}.env`), Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(''))
    }
  }
  const agentDir = (name: string) => { const d = join(root, 'agents', name); mkdirSync(d, { recursive: true }); return d }
  const pendingOf = (name: string) => join(root, 'agents', name, '.watchdog', RESTART_PENDING_FILE)
  const hooks = (running: Set<string>, harnessDir: string) => {
    const asked: string[] = []
    const h = updateAgentHooks({ home, botsDir: join(home, 'bots'), harnessDir, hasSession: async s => { asked.push(s); return running.has(s) }, now: () => 5000 })
    return { ...h, asked }
  }

  test('every running agent on this binary (no SEEYOURAI_DIR, any runtime build, runtime/current) is asked and recorded; a checkout one and a stopped one are not', async () => {
    const thisBuild = join(home, 'runtime', '2026.12.1-aaaa')
    const oldBuild = join(home, 'runtime', '2026.11.9-bbbb')
    for (const d of [thisBuild, oldBuild]) mkdirSync(d, { recursive: true })
    const newBuild = join(home, 'runtime', '2026.12.2-cccc')
    mkdirSync(newBuild, { recursive: true })
    // After the swap the new binary has run once: current names its build, not this one.
    symlinkSync('2026.12.2-cccc', join(home, 'runtime', 'current'))
    const checkout = join(root, 'a-checkout')
    mkdirSync(checkout)
    declare({
      helperbot: { BOT_DIR: agentDir('helperbot') },
      oldbot: { BOT_DIR: agentDir('oldbot'), SEEYOURAI_DIR: oldBuild },
      currentbot: { BOT_DIR: agentDir('currentbot'), SEEYOURAI_DIR: join(home, 'runtime', 'current'), TMUX_SESSION: 'currentbot-pane' },
      checkoutbot: { BOT_DIR: agentDir('checkoutbot'), SEEYOURAI_DIR: checkout },
      stoppedbot: { BOT_DIR: agentDir('stoppedbot') },
    })
    const h = hooks(new Set(['helperbot', 'oldbot', 'currentbot-pane', 'checkoutbot']), thisBuild)
    expect(await run({}, { runningBots: h.runningBots, afterUpdate: h.afterUpdate })).toBe(EXIT.ok)
    expect(text()).toContain('Updated: 2026.12.1 → 2026.12.2.')
    expect(text()).toContain('Asked to prepare for a restart (each is restarted when idle): currentbot, helperbot, oldbot.')
    expect(text()).not.toContain('Could not ask')
    for (const name of ['helperbot', 'oldbot', 'currentbot']) {
      expect(JSON.parse(readFileSync(pendingOf(name), 'utf8'))).toEqual({ version: '2026.12.2', askedAt: 5000 })
      expect(readdirSync(join(home, 'mail', name, 'inbox')).length).toBe(1)
    }
    for (const name of ['checkoutbot', 'stoppedbot']) expect(existsSync(pendingOf(name))).toBe(false)
    // The tick reads the record where resolveBotContext puts the agent's state.
    const ctx = await resolveBotContext({ selfHarnessDir: thisBuild, botEnvPath: join(home, 'bots', 'helperbot.env'), botNameOverride: 'helperbot', env: { SEEYOURAI_HOME: home } })
    expect(join(ctx.stateDir, RESTART_PENDING_FILE)).toBe(pendingOf('helperbot'))
  })

  test('an agent that cannot be asked is a printed line with the reason, and the others are still asked', async () => {
    const thisBuild = join(home, 'runtime', '2026.12.1-aaaa')
    mkdirSync(thisBuild, { recursive: true })
    declare({ helperbot: { BOT_DIR: agentDir('helperbot') }, gonebot: { BOT_DIR: join(root, 'agents', 'not-there') } })
    const h = hooks(new Set(['helperbot', 'gonebot']), thisBuild)
    expect(await run({}, { runningBots: h.runningBots, afterUpdate: h.afterUpdate })).toBe(EXIT.ok)
    expect(text()).toContain('Asked to prepare for a restart (each is restarted when idle): helperbot.')
    expect(text()).toMatch(/Could not ask to prepare for a restart: gonebot \(its folder .*not-there is not there\)/)
    expect(existsSync(pendingOf('helperbot'))).toBe(true)
  })

  test('a failing ask or roster is a line, not silence; the update still succeeds', async () => {
    expect(await run({}, { runningBots: async () => ['helperbot'], afterUpdate: async () => { throw new Error('boom') } })).toBe(EXIT.ok)
    expect(text()).toContain('Could not ask the running agents to prepare for a restart (boom)')
    out.length = 0
    expect(await run({ force: true }, { runningBots: async () => { throw new Error('no roster') } })).toBe(EXIT.ok)
    expect(text()).toContain('Could not tell which agents are running (no roster)')
  })

  test('the owner setting off: said so, nothing recorded', async () => {
    const thisBuild = join(home, 'runtime', '2026.12.1-aaaa')
    mkdirSync(thisBuild, { recursive: true })
    declare({ helperbot: { BOT_DIR: agentDir('helperbot') } })
    mkdirSync(dirname(globalConfigPath(home)), { recursive: true })
    writeFileSync(globalConfigPath(home), 'RESTART_AGENTS_AFTER_UPDATE=off\n')
    const h = hooks(new Set(['helperbot']), thisBuild)
    expect(await run({}, { runningBots: h.runningBots, afterUpdate: h.afterUpdate })).toBe(EXIT.ok)
    expect(text()).toContain('RESTART_AGENTS_AFTER_UPDATE is off')
    expect(existsSync(pendingOf('helperbot'))).toBe(false)
  })
})
