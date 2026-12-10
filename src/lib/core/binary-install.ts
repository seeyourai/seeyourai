// A binary install: one `seeyourai` file from a GitHub release (install.sh --binary), no
// checkout and no bun. `seeyourai update` replaces that file with another release's
// (commands/update-binary.ts does the I/O); this file is the rules it follows, with no I/O:
//
//   where releases come from    the GitHub repository, through its API; or, when
//                               SEEYOURAI_RELEASE_URL is set, a folder of one release's files,
//                               the same override install.sh --binary reads
//   which file is this machine's  releaseAsset; its gzip copy first (pickBinaryDownload)
//   is the download the release's  sha256Of in SHA256SUMS
//   which release, and is it news  releaseTag (what --version names), planBinaryUpdate
//   is the new file that release   printedVersion (what `<file> version` says)

import { compareVersions, RELEASE_TAG } from './release-version.ts'

/** The repository the releases are published from. */
export const REPO = 'seeyourai/seeyourai'

/** Where the releases are: each has seeyourai-<os>-<arch> (a newer one its .gz copy too), SHA256SUMS and install.sh. */
export const RELEASES = `https://github.com/${REPO}/releases`

/** GitHub's API for this repository's releases. */
export const RELEASES_API = `https://api.github.com/repos/${REPO}/releases`

/** Installs the latest release's binary, with the dashboard service and the tick (and is how a binary install is made in the first place). */
export const BINARY_INSTALL = `curl -fsSL ${RELEASES}/latest/download/install.sh | bash`

/** The checksums file every release carries. */
export const SUMS_ASSET = 'SHA256SUMS'

/** The release file for a platform and CPU; null = no release is built for it. install.sh picks the same. */
export function releaseAsset(platform: string, arch: string): string | null {
  if (platform === 'darwin' && arch === 'arm64') return 'seeyourai-darwin-arm64'
  if (platform === 'linux' && arch === 'x64') return 'seeyourai-linux-x64'
  return null
}

/**
 * The compressed copy of a release binary, published beside it: gzip, which every Mac and
 * Linux can undo (`gzip -d`) and Bun undoes in-process (Bun.gunzipSync), so neither install.sh
 * nor `update` needs anything else. It roughly halves the download.
 */
export const compressedAsset = (asset: string): string => `${asset}.gz`

/** The file to download for a release binary, and the checksums that hold it. */
export interface BinaryDownload {
  /** The release file: the binary, or its compressedAsset. */
  name: string
  /** The sha256 SHA256SUMS gives that file. */
  sha256: string
  /** It is the gzip copy: decompress it, then check the result against `binarySha256`. */
  gzip: boolean
  /** The sha256 SHA256SUMS gives the binary itself; null = no line for it (only the copy's). */
  binarySha256: string | null
}

/**
 * Which file to download for `asset`: its gzip copy when the release has it and SHA256SUMS has a
 * line for it, else the binary (an older release has no copy). `has`: the release has that file.
 * null = neither has a line in SHA256SUMS that the release can serve.
 */
export function pickBinaryDownload(sums: string, asset: string, has: (name: string) => boolean): BinaryDownload | null {
  const raw = sha256Of(sums, asset)
  const gz = compressedAsset(asset)
  const gzSum = sha256Of(sums, gz)
  if (gzSum && has(gz)) return { name: gz, sha256: gzSum, gzip: true, binarySha256: raw }
  if (raw && has(asset)) return { name: asset, sha256: raw, gzip: false, binarySha256: raw }
  return null
}

/** What `update` says on a machine no release is built for. */
export function noAssetFor(platform: string, arch: string): string {
  return `no release binary is built for ${platform} ${arch} (there are macOS on Apple silicon and Linux x86-64); install from a checkout instead (docs/INSTALL.md)`
}

/**
 * Where releases come from. `folder`: SEEYOURAI_RELEASE_URL, a folder (http, https or file)
 * holding one release's files, as install.sh reads it. It says nothing of its version: that is
 * what the binary in it prints. `github`: the repository's releases, through its API.
 */
export type ReleaseSource = { kind: 'github'; api: string } | { kind: 'folder'; base: string }

export function releaseSource(env: Record<string, string | undefined>, api: string = RELEASES_API): ReleaseSource {
  const base = (env.SEEYOURAI_RELEASE_URL ?? '').trim()
  return base ? { kind: 'folder', base: base.replace(/\/+$/, '') } : { kind: 'github', api: api.replace(/\/+$/, '') }
}

/**
 * The release tag `--version` names: `v2026.12.1` or `2026.12.1`, a beta too
 * (`v2026.12.2-beta.1`). null = not a release.
 */
export function releaseTag(arg: string): string | null {
  const tag = arg.trim().startsWith('v') ? arg.trim() : `v${arg.trim()}`
  return RELEASE_TAG.test(tag) ? tag : null
}

/** One file of a release: where to get it, through the API (with a token) or the browser URL (without). */
export interface ReleaseFile { api: string | null; browser: string }

/** A release as the API describes it. `version` is its tag without the "v". */
export interface Release { tag: string; version: string; files: Record<string, ReleaseFile> }

/** The release out of GitHub's JSON for one (GET /releases/latest or /releases/tags/<tag>). Throws when it is not one. */
export function parseGithubRelease(json: unknown): Release {
  const j = json as { tag_name?: unknown; assets?: unknown }
  if (!j || typeof j.tag_name !== 'string' || !RELEASE_TAG.test(j.tag_name)) throw new Error(`the release's tag is not a release tag (${typeof j?.tag_name === 'string' ? j.tag_name : 'none'})`)
  const files: Record<string, ReleaseFile> = {}
  for (const a of Array.isArray(j.assets) ? j.assets : []) {
    const x = a as { name?: unknown; url?: unknown; browser_download_url?: unknown }
    if (typeof x.name === 'string' && typeof x.browser_download_url === 'string') files[x.name] = { api: typeof x.url === 'string' ? x.url : null, browser: x.browser_download_url }
  }
  return { tag: j.tag_name, version: j.tag_name.slice(1), files }
}

/** The files of a folder release: every name is there, at <base>/<name>. */
export const folderFile = (base: string, name: string): ReleaseFile => ({ api: null, browser: `${base}/${name}` })

/**
 * The sha256 SHA256SUMS gives `asset`, lower case; null = no line for it. The lines are
 * `sha256sum`'s: `<hex>  <name>`, or `<hex> *<name>` for one read in binary mode.
 */
export function sha256Of(sums: string, asset: string): string | null {
  for (const line of sums.split('\n')) {
    const m = /^([0-9a-fA-F]{64}) [ *](.+?)\s*$/.exec(line)
    if (m && m[2] === asset) return m[1]!.toLowerCase()
  }
  return null
}

/** The version `<binary> version` printed (`seeyourai 2026.12.1`); null = it printed no such line. */
export function printedVersion(stdout: string): string | null {
  for (const line of stdout.split('\n')) {
    const m = /^seeyourai (\S+)\s*$/.exec(line)
    if (m) return m[1]!
  }
  return null
}

export type BinaryPlan =
  /** Already this version: nothing to do (unless --force). */
  | { kind: 'current'; current: string; target: string }
  /** Another version: newer is an update, older a downgrade. `reinstall`: the same one, forced. */
  | { kind: 'change'; current: string; target: string; direction: 'update' | 'downgrade' | 'reinstall' }

/** What updating from `current` to `target` (both versions, no "v") is. */
export function planBinaryUpdate(current: string, target: string, o: { force?: boolean } = {}): BinaryPlan {
  const order = compareVersions(target, current)
  if (order === 0) return o.force ? { kind: 'change', current, target, direction: 'reinstall' } : { kind: 'current', current, target }
  return { kind: 'change', current, target, direction: order > 0 ? 'update' : 'downgrade' }
}

/** One line for the plan, as `update` and `update --check` print it. */
export function describeBinaryPlan(p: BinaryPlan): string {
  if (p.kind === 'current') return `seeyourai ${p.current} is already v${p.target}: nothing to update.`
  if (p.direction === 'reinstall') return `reinstall: v${p.target} again, over the same version (--force).`
  if (p.direction === 'downgrade') return `downgrade from ${p.current} to ${p.target} (an older release).`
  return `update available: ${p.current} → ${p.target}.`
}

/** The question asked before a change, at a terminal. */
export function confirmQuestion(p: Extract<BinaryPlan, { kind: 'change' }>): string {
  const what = p.direction === 'downgrade' ? `Downgrade from ${p.current} to ${p.target}?` : p.direction === 'reinstall' ? `Reinstall ${p.target}?` : `Update from ${p.current} to ${p.target}?`
  return `${what} Agents keep running; the dashboard restarts. [y/N] `
}
