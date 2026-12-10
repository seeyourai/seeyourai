// Read-only file browsing INSIDE one bot's folder. By default trusted addresses need no
// sign-in, so this module never trusts the caller:
//
//  1. Every path is resolved with realpath() and must still be under the bot's directory,
//     which defeats `../` and a SYMLINK pointing elsewhere.
//  2. A denylist blocks SECRETS (vault/, *.env, keys, .git), which are still listed, marked
//     `blocked`. node_modules is only noise, so it is sorted last.
//  3. Reads are capped and binary files are refused.

import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'

export const MAX_READ_BYTES = 512 * 1024

// Paths whose CONTENTS must never be served. Matched per path segment against
// the bot-relative path, so `vault/x/y.md` and `a/b/.env` are both caught.
const BLOCKED = [
  { re: /^vault$/i, why: 'git-crypt vault (decrypted on disk)' },
  { re: /^\.git$/i, why: 'git internals' },
  { re: /^\.env$|^\.env\./i, why: 'environment file' },
  { re: /\.env$/i, why: 'environment file' },
  { re: /^(id_rsa|id_ed25519|id_ecdsa)(\.pub)?$/i, why: 'ssh key' },
  { re: /\.(key|pem|p12|pfx|keychain|jks)$/i, why: 'key material' },
  { re: /^(credentials|secrets?)(\.json|\.ya?ml|\.toml)?$/i, why: 'credential store' },
  { re: /^\.npmrc$|^\.netrc$|^\.pgpass$/i, why: 'credential file' },
]

/** Why this bot-relative path is blocked, or null if it is servable. */
export function blockedReason(relPath: string): string | null {
  for (const seg of relPath.split(/[\\/]/)) {
    if (!seg) continue
    for (const rule of BLOCKED) if (rule.re.test(seg)) return rule.why
  }
  return null
}

export interface FileEntry {
  name: string
  path: string // bot-relative, forward-slashed
  kind: 'dir' | 'file'
  size: number | null
  blocked: string | null // reason, when contents are withheld
}

export interface BrowseResult {
  bot: string
  path: string // bot-relative dir being listed ('' = root)
  parent: string | null
  entries: FileEntry[]
}

export interface FileResult {
  bot: string
  path: string
  size: number
  truncated: boolean
  content: string
}

// Resolve a caller-supplied relative path against the bot dir and prove the
// result is still inside it — AFTER symlink resolution. Throws otherwise.
async function safeResolve(botDir: string, rel: string): Promise<string> {
  const cleaned = (rel ?? '').replace(/^[/\\]+/, '')
  const target = resolve(botDir, cleaned)
  const rootReal = await realpath(botDir)
  // realpath() throws on a missing path; resolve the nearest existing ancestor
  // so a typo yields a clean 404 rather than a 500.
  let targetReal: string
  try {
    targetReal = await realpath(target)
  } catch {
    throw Object.assign(new Error('no such path'), { code: 'ENOENT' })
  }
  const within = targetReal === rootReal
    || targetReal.startsWith(rootReal.endsWith(sep) ? rootReal : rootReal + sep)
  if (!within) throw Object.assign(new Error('path escapes the agent directory'), { code: 'EACCES' })
  return targetReal
}

const toRel = (botDir: string, abs: string) => relative(botDir, abs).split(sep).join('/')

export async function browseBotDir(bot: string, botDir: string, rel: string): Promise<BrowseResult> {
  const dirAbs = await safeResolve(botDir, rel)
  const rootReal = await realpath(botDir)
  const relPath = toRel(rootReal, dirAbs)

  // Listing INSIDE a blocked directory is refused outright — otherwise the
  // filenames in vault/ would leak even though the contents do not.
  const dirBlocked = relPath ? blockedReason(relPath) : null
  if (dirBlocked) throw Object.assign(new Error(`not shown: ${dirBlocked}`), { code: 'EACCES' })

  const names = await readdir(dirAbs)
  const entries: FileEntry[] = []
  for (const name of names) {
    const abs = join(dirAbs, name)
    let kind: 'dir' | 'file' = 'file'
    let size: number | null = null
    try {
      const st = await stat(abs) // follows symlinks; safeResolve re-checks on access
      kind = st.isDirectory() ? 'dir' : 'file'
      size = st.isDirectory() ? null : st.size
    } catch {
      continue // vanished or unreadable mid-scan
    }
    const entryRel = relPath ? `${relPath}/${name}` : name
    entries.push({ name, path: entryRel, kind, size, blocked: blockedReason(entryRel) })
  }

  entries.sort((a, b) => {
    // node_modules is noise, not a secret — pushed to the bottom, still visible.
    const noise = (e: FileEntry) => (e.name === 'node_modules' ? 1 : 0)
    return noise(a) - noise(b)
      || (a.kind === b.kind ? 0 : a.kind === 'dir' ? -1 : 1)
      || a.name.localeCompare(b.name)
  })

  return {
    bot,
    path: relPath,
    parent: relPath ? relPath.split('/').slice(0, -1).join('/') : null,
    entries,
  }
}

export async function readBotFile(bot: string, botDir: string, rel: string): Promise<FileResult> {
  const abs = await safeResolve(botDir, rel)
  const rootReal = await realpath(botDir)
  const relPath = toRel(rootReal, abs)

  const why = blockedReason(relPath)
  if (why) throw Object.assign(new Error(`not shown: ${why}`), { code: 'EACCES' })

  const st = await stat(abs)
  if (st.isDirectory()) throw Object.assign(new Error('is a directory'), { code: 'EISDIR' })

  const buf = await readFile(abs)
  const slice = buf.subarray(0, MAX_READ_BYTES)
  // Binary sniff: a NUL in the head means this is not text worth rendering.
  if (slice.subarray(0, 8000).includes(0)) {
    throw Object.assign(new Error(`binary file (${st.size} bytes) — not shown`), { code: 'EBINARY' })
  }
  return {
    bot,
    path: relPath,
    size: st.size,
    truncated: st.size > MAX_READ_BYTES,
    content: slice.toString('utf8'),
  }
}

// Images for a declared link (lib/bot/bot-links.ts). readBotFile() refuses binary, so this is a
// separate, narrow door: same containment and denylist, an extension allowlist and a size cap.
const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

const MAX_ASSET_BYTES = 8 * 1024 * 1024

export interface AssetResult {
  bot: string
  path: string
  abs: string
  contentType: string
  size: number
}

export async function readBotAsset(bot: string, botDir: string, rel: string): Promise<AssetResult> {
  const abs = await safeResolve(botDir, rel)
  const rootReal = await realpath(botDir)
  const relPath = toRel(rootReal, abs)

  const why = blockedReason(relPath)
  if (why) throw Object.assign(new Error(`not shown: ${why}`), { code: 'EACCES' })

  const dot = relPath.lastIndexOf('.')
  const ext = dot === -1 ? '' : relPath.slice(dot).toLowerCase()
  const contentType = IMAGE_TYPES[ext]
  if (!contentType) {
    throw Object.assign(new Error(`not an image (${ext || 'no extension'})`), { code: 'ETYPE' })
  }

  const st = await stat(abs)
  if (st.isDirectory()) throw Object.assign(new Error('is a directory'), { code: 'EISDIR' })
  if (st.size > MAX_ASSET_BYTES) {
    throw Object.assign(new Error(`image too large (${st.size} bytes, max ${MAX_ASSET_BYTES})`), { code: 'E2BIG' })
  }
  return { bot, path: relPath, abs, contentType, size: st.size }
}

export const fileBrowserPolicy =
  `Read-only, scoped to the agent's own folder. Symlinks are resolved and must stay inside it. `
  + `Secret-bearing paths (vault/, .env, keys, .git) are listed but their contents are withheld. `
  + `Reads cap at ${Math.round(MAX_READ_BYTES / 1024)} KB; binary files are not rendered.`
