// What the brain holds back. The brain (the agent's git folder) is for the agent's definition,
// instructions, memory and task boards. Secrets (by file name, or a token or key inside) and working files (screenshots, videos, archives, big files,
// scratch folders) belong in the agent's data folder (SEEYOURAI_DATA_DIR), not in git.
//
// Before a sync commits, NEW files that look like secrets or working files are left out of the
// commit (commit-gate.ts asks; the rules are here). They are never deleted or moved: they stay on disk, listed in `.watchdog/BRAIN_HELD`.
// Files git already tracks keep syncing their edits. A brain opts a file in with a line in
// `.brain-allow` at the agent's folder (see docs/SYNC.md); a file git ignores is never staged anyway.

import { readFile, stat, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { AVATAR_FILE } from '../lib/core/agent-files.ts'
import { secretByName, secretInFile } from './secret-files.ts'

export const MAX_BRAIN_FILE_BYTES = 5 * 1024 * 1024
export const BRAIN_ALLOW_FILE = '.brain-allow'
export const BRAIN_HELD_FILE = 'BRAIN_HELD'

const WORKING_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'mov', 'webm', 'mkv', 'heic', 'zip', 'tar', 'tgz', 'gz', '7z'])
// Folders seeyourai itself owns for state, never the brain. Ordinary names (data, logs, tmp...) are
// left to the extension and size rules, since a brain may keep real notes there. These four are
// matched at the agent folder's ROOT only (memory/canvas/x.md is a note); node_modules at any depth.
const ROOT_STATE_FOLDERS = new Set(['.watchdog', 'attachments', 'canvas'])
const ANY_DEPTH_FOLDERS = new Set(['node_modules'])
// history/ is its own explicit opt-in (HISTORY_TO_REPO=on) and holds attachments on purpose.
const HISTORY_FOLDER = 'history'

/** A deletion pin also records the held file it is paired with and when it began (ms), so it ends with the pair or after a day. */
export interface Held { path: string; reason: string; partner?: string; since?: number; /** The agent's own avatar (avatar.vrm in its folder): held for its size, but not a working file to move. */ own?: 'avatar'; /** The kind of secret, when that is why it is held. */ secret?: string }
export const MAX_PIN_MS = 24 * 60 * 60 * 1000

export function parseAllow(text: string): string[] {
  return text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'))
}

function escapeRe(s: string): string { return s.replace(/[.+^${}()|[\]\\]/g, '\\$&') }

// Gitignore-like, small: `*` within a name, `**` across folders; no slash = any folder's file name;
// a trailing slash = a whole folder.
function allowMatches(pattern: string, rel: string): boolean {
  let p = pattern.replace(/^\//, '')
  if (p.endsWith('/')) p += '**'
  const re = escapeRe(p).replace(/\\?\*\\?\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*')
  const target = pattern.includes('/') ? rel : rel.split('/').pop()!
  return new RegExp(`^${re}$`).test(target)
}

export function isAllowed(allow: string[], rel: string): boolean {
  return allow.some(p => allowMatches(p, rel))
}

/** Why the NAME of a new file says secret or working file (cheap, no disk), or null. `rel` is relative to the agent's folder. */
export function whyHeldByName(rel: string): string | null {
  const parts = rel.split('/')
  if (parts[0] === HISTORY_FOLDER && parts.length > 1) return null
  const secret = secretByName(rel)
  if (secret) return secretNameReason(secret)
  if (parts.length > 1 && ROOT_STATE_FOLDERS.has(parts[0]!)) return `inside the state folder ${parts[0]}/`
  const nm = parts.slice(0, -1).find(p => ANY_DEPTH_FOLDERS.has(p))
  if (nm) return `inside the state folder ${nm}/`
  const name = parts[parts.length - 1]!
  const ext = name.split('.').pop()!.toLowerCase()
  if (name.includes('.') && WORKING_EXTENSIONS.has(ext)) return `a .${ext} file (media or archive)`
  return null
}

export const secretNameReason = (kind: string): string => `a secret by its name: ${kind}`

export function whyHeldBySize(bytes: number): string | null {
  return bytes > MAX_BRAIN_FILE_BYTES ? `over ${MAX_BRAIN_FILE_BYTES / 1024 / 1024} MB (${(bytes / 1024 / 1024).toFixed(1)} MB)` : null
}

/** A path as the rules and `.brain-allow` see it: from the agent's folder `pre` ('' = the repo's root), or from the root for a shared file. */
export const relTo = (pre: string, path: string): string => (path.startsWith(pre) ? path.slice(pre.length) : path)
export const inHistory = (rel: string): boolean => rel.startsWith(`${HISTORY_FOLDER}/`)
export const heldAs = (path: string, rel: string, reason: string, secret: string | null): Held =>
  ({ path, reason, ...(rel === AVATAR_FILE ? { own: 'avatar' as const } : {}), ...(secret ? { secret } : {}) })

/** Of the untracked `files` (paths from the repo root), which to keep out of the brain, judged from the disk. */
export async function findHeld(botDir: string, root: string, pre: string, files: string[]): Promise<Held[]> {
  const allow = await readAllow(botDir)
  const held: Held[] = []
  for (const f of files) {
    const rel = relTo(pre, f)
    if (isAllowed(allow, rel) || inHistory(rel)) continue
    const abs = join(root, f)
    // The name is checked before the disk is touched, and the content is read last.
    let secret = secretByName(rel)
    let reason = whyHeldByName(rel) ?? whyHeldBySize(await stat(abs).then(s => s.size).catch(() => 0))
    if (!reason) {
      secret = await secretInFile(abs, MAX_BRAIN_FILE_BYTES)
      if (secret) reason = `holds a secret: ${secret}`
    }
    if (reason) held.push(heldAs(f, rel, reason, secret))
  }
  return held
}

const nameOf = (p: string): string => p.split('/').pop()!
const extOf = (p: string): string => (nameOf(p).split('.').pop() ?? '').toLowerCase()
const baseOf = (p: string): string => {
  const n = nameOf(p)
  return (n.includes('.') ? n.slice(0, n.lastIndexOf('.')) : n).toLowerCase()
}
const DELETION_REASON = 'deleted; kept on the remote because a similar new file is held back (likely a move)'
export const isHeldDeletion = (h: Held): boolean => h.reason === DELETION_REASON

export interface Deletions {
  /** Deleted files, one entry a path. */
  gone: { path: string; blob: string; size: number }[]
  /** Moves git itself sees. */
  moves: { from: string; to: string }[]
  /** The files that are committed: a deleted file's content in one of them is a plain move. */
  staying: { path: string; blob: string }[]
  /** The files held now, and their blob ids in the same order. */
  held: Held[]
  heldIds: string[]
  /** The last sync's list. */
  previous: Held[]
}

/**
 * Deletions to leave out of the commit because the file's new copy is held, so the remote keeps the old one.
 * The held copy is the one git calls a move, or has the same content, or the same file name. For a working
 * file (an image, a big file) it is also a held working file of the same extension on the same side (the
 * agent's folder `pre`, or shared) with the same base name or new in this sync: a moved and edited image.
 * A pin lasts while that file stays held, at most MAX_PIN_MS. Any other deletion goes through.
 */
export function findHeldDeletions(allow: string[], pre: string, d: Deletions, now = Date.now()): { held: Held[]; released: string[] } {
  const wasHeld = new Set(d.previous.filter(h => !isHeldDeletion(h)).map(h => h.path))
  const pins = new Map(d.previous.filter(isHeldDeletion).map(h => [h.path, h]))
  const heldNow = new Set(d.held.map(h => h.path))
  const movedTo = new Map(d.moves.map(m => [m.from, m.to]))
  const inAgent = (p: string) => p.startsWith(pre)
  const reappeared = new Set(d.staying.map(f => f.blob))
  // Every place a file on disk needs, committed or held: its own path and the folders above it. A deleted file there cannot
  // stay: git would put it back in the file's place at the next rebase.
  const there = [...d.staying, ...d.held]
  const taken = new Set(there.flatMap(({ path }) => path.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))))
  const inTheWay = (path: string) => taken.has(path) || path.split('/').some((_, i, parts) => i > 0 && files.has(parts.slice(0, i).join('/')))
  const files = new Set(there.map(f => f.path))
  const held: Held[] = []
  const released: string[] = []
  for (const { path, blob, size } of d.gone) {
    const rel = relTo(pre, path)
    if (heldNow.has(path) || inTheWay(path) || isAllowed(allow, rel) || inHistory(rel)) continue
    const to = movedTo.get(path)
    if (reappeared.has(blob) || (to !== undefined && !heldNow.has(to))) continue
    const pin = pins.get(path)
    const working = !secretByName(rel) && !!(whyHeldByName(rel) ?? whyHeldBySize(size))
    const alike = working ? d.held.filter(h => !h.secret && inAgent(h.path) === inAgent(path) && extOf(h.path) === extOf(path)) : []
    const partner = (pin?.partner !== undefined && heldNow.has(pin.partner) ? pin.partner : undefined)
      ?? to
      ?? (d.held.find((_, i) => size > 0 && d.heldIds[i] === blob)
        ?? d.held.find(h => nameOf(h.path) === nameOf(path))
        ?? alike.find(h => baseOf(h.path) === baseOf(path))
        ?? alike.find(h => !wasHeld.has(h.path)))?.path
    if (partner === undefined) continue
    const since = pin?.since ?? now
    if (now - since > MAX_PIN_MS) released.push(path)
    else held.push({ path, reason: DELETION_REASON, partner, since })
  }
  return { held, released }
}

export async function readAllow(botDir: string): Promise<string[]> {
  return parseAllow(await readFile(join(botDir, BRAIN_ALLOW_FILE), 'utf8').catch(() => ''))
}

function isHeldList(v: unknown): v is Held[] {
  return Array.isArray(v) && v.every(h => h && typeof h === 'object' && typeof (h as Held).path === 'string' && typeof (h as Held).reason === 'string')
}

export async function readHeld(stateDir: string): Promise<Held[]> {
  try {
    const v: unknown = JSON.parse(await readFile(join(stateDir, BRAIN_HELD_FILE), 'utf8'))
    return isHeldList(v) ? v : []
  } catch { return [] }
}

// What each state folder was last known to hold, kept in memory too: if the file cannot be written
// the owner is still warned once, not every tick.
const lastHeld = new Map<string, string[]>()

/** Record what is held now; returns the entries that were not held before (the new ones). Never throws. */
export async function saveHeld(stateDir: string, held: Held[]): Promise<Held[]> {
  const nowPaths = held.map(h => h.path).sort()
  const before = lastHeld.get(stateDir) ?? (await readHeld(stateDir)).map(h => h.path).sort()
  lastHeld.set(stateDir, nowPaths)
  const fresh = held.filter(h => !before.includes(h.path))
  if (nowPaths.join('\0') !== before.join('\0')) {
    if (held.length) await writeFile(join(stateDir, BRAIN_HELD_FILE), JSON.stringify(held, null, 2) + '\n').catch(() => {})
    else await rm(join(stateDir, BRAIN_HELD_FILE), { force: true }).catch(() => {})
  }
  return fresh
}

export function formatHeld(held: Held[]): string {
  if (!held.length) return 'Nothing is held back: every new file in the brain is being committed.\n'
  const lines = [`${held.length} file${held.length === 1 ? ' is' : 's are'} held back from the brain sync (left untouched on disk):`]
  for (const h of held) lines.push(`  ${h.path}  (${h.reason})`)
  const avatars = held.filter(h => h.own === 'avatar')
  // The avatar must stay in the agent's folder (that is where it is read from), so it is never told to move.
  if (held.length > avatars.length) lines.push('', 'Secrets and working files belong in the agent\'s data folder ($SEEYOURAI_DATA_DIR), not in git. Move them there,',
    `or add a line to ${BRAIN_ALLOW_FILE} in the agent's folder to let one in (see docs/SYNC.md).`)
  if (avatars.length) lines.push('', `${avatars.map(h => h.path).join(', ')} ${avatars.length === 1 ? 'is' : 'are'} the agent's own avatar: ${avatars.length === 1 ? 'it is' : 'they are'} not in git because of ${avatars.length === 1 ? 'its' : 'their'} size. Leave ${avatars.length === 1 ? 'it' : 'them'} where ${avatars.length === 1 ? 'it is' : 'they are'} (the agent reads ${avatars.length === 1 ? 'it' : 'them'} from its folder) and keep a copy elsewhere, since the brain does not back ${avatars.length === 1 ? 'it' : 'them'} up.`)
  return lines.join('\n') + '\n'
}
