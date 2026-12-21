// What the brain holds back. The brain (the agent's git folder) is for the agent's definition,
// instructions, memory and task boards. Working files (screenshots, videos, archives, big files,
// scratch folders) belong in the agent's data folder (SEEYOURAI_DATA_DIR), not in git.
//
// Before a sync commits, NEW untracked files that look like working files are left out of the
// commit. They are never deleted or moved: they stay on disk, listed in `.watchdog/BRAIN_HELD`.
// Files git already tracks keep syncing their edits. A brain opts a file in with a line in
// `.brain-allow` at the agent's folder (see docs/SYNC.md); a file git ignores is never staged anyway.

import { readFile, stat, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { AVATAR_FILE } from '../lib/core/agent-files.ts'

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
export interface Held { path: string; reason: string; partner?: string; since?: number; /** The agent's own avatar (avatar.vrm in its folder): held for its size, but not a working file to move. */ own?: 'avatar' }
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

/** Why the NAME of a new file says working file (cheap, no disk), or null. `rel` is relative to the agent's folder. */
export function whyHeldByName(rel: string): string | null {
  const parts = rel.split('/')
  if (parts[0] === HISTORY_FOLDER && parts.length > 1) return null
  if (parts.length > 1 && ROOT_STATE_FOLDERS.has(parts[0]!)) return `inside the state folder ${parts[0]}/`
  const nm = parts.slice(0, -1).find(p => ANY_DEPTH_FOLDERS.has(p))
  if (nm) return `inside the state folder ${nm}/`
  const name = parts[parts.length - 1]!
  const ext = name.split('.').pop()!.toLowerCase()
  if (name.includes('.') && WORKING_EXTENSIONS.has(ext)) return `a .${ext} file (media or archive)`
  return null
}

export function whyHeldBySize(bytes: number): string | null {
  return bytes > MAX_BRAIN_FILE_BYTES ? `over ${MAX_BRAIN_FILE_BYTES / 1024 / 1024} MB (${(bytes / 1024 / 1024).toFixed(1)} MB)` : null
}

export interface MoveProbe {
  /** Blob ids of tracked files deleted from the working tree in this same sync. */
  deletedBlobs(): Promise<Set<string>>
  hash(absPath: string): Promise<string>
}

/**
 * Of the untracked files, which to keep out of the commit. `files` are paths from the repo root,
 * `prefix` is the agent's folder inside it ('' when the agent's folder is the repo root). Only
 * files under the agent's folder are judged: the shared tier of a multi-agent brain is left alone.
 * A file whose content equals a tracked file deleted in the same sync is a MOVE, not a new file:
 * holding it would push the deletion and lose the file from the remote, so it is let through.
 */
export async function findHeld(botDir: string, root: string, prefix: string, files: string[], move?: MoveProbe): Promise<Held[]> {
  const allow = await readAllow(botDir)
  const held: Held[] = []
  let deleted: Set<string> | null = null
  for (const f of files) {
    if (prefix && !f.startsWith(prefix)) continue
    const rel = f.slice(prefix.length)
    if (isAllowed(allow, rel)) continue
    if (rel.split('/')[0] === HISTORY_FOLDER && rel.includes('/')) continue
    const abs = join(root, f)
    // The name is checked before the disk is touched.
    const reason = whyHeldByName(rel) ?? whyHeldBySize(await stat(abs).then(s => s.size).catch(() => 0))
    if (!reason) continue
    if (move) {
      deleted ??= await move.deletedBlobs()
      if (deleted.size && deleted.has(await move.hash(abs))) continue
    }
    held.push(rel === AVATAR_FILE ? { path: f, reason, own: 'avatar' } : { path: f, reason })
  }
  return held
}

export interface DeletedFile { path: string; blob: string; size: number }

const extOf = (p: string): string => (p.split('/').pop()!.split('.').pop() ?? '').toLowerCase()
const baseOf = (p: string): string => {
  const n = p.split('/').pop()!
  return (n.includes('.') ? n.slice(0, n.lastIndexOf('.')) : n).toLowerCase()
}
const DELETION_REASON = 'deleted; kept on the remote because a similar new file is held back (likely a move)'
export const isHeldDeletion = (h: Held): boolean => h.reason === DELETION_REASON

/**
 * Tracked files that are gone from the working tree and that the guard's own rules would hold
 * (by extension or size). A deletion is pinned (not committed) only while it pairs with a held
 * untracked file: same extension AND (same base name, OR that file is new this tick). The pin
 * records its partner and start time; it lasts only while that exact file stays held, and at most
 * MAX_PIN_MS. `reappeared` = blob ids of un-held untracked files (same content elsewhere = a plain
 * move, so the deletion goes through). `previous` = last tick's list.
 */
export function findHeldDeletions(allow: string[], prefix: string, deleted: DeletedFile[], reappeared: Set<string>, heldNew: Held[], previous: Held[] = [], now = Date.now()): { held: Held[]; released: string[] } {
  const prevPaths = new Set(previous.filter(h => !isHeldDeletion(h)).map(h => h.path))
  const prevPins = new Map(previous.filter(isHeldDeletion).map(h => [h.path, h]))
  const heldNow = new Set(heldNew.map(h => h.path))
  const held: Held[] = []
  const released: string[] = []
  for (const d of deleted) {
    if (prefix && !d.path.startsWith(prefix)) continue
    const rel = d.path.slice(prefix.length)
    if (isAllowed(allow, rel)) continue
    if (rel.split('/')[0] === HISTORY_FOLDER && rel.includes('/')) continue
    if (!(whyHeldByName(rel) ?? whyHeldBySize(d.size)) || reappeared.has(d.blob)) continue
    const ext = extOf(d.path)
    const pin = prevPins.get(d.path)
    if (pin?.partner && heldNow.has(pin.partner)) {
      if (now - (pin.since ?? now) > MAX_PIN_MS) { released.push(d.path); continue }
      held.push({ path: d.path, reason: DELETION_REASON, partner: pin.partner, since: pin.since ?? now })
      continue
    }
    const same = heldNew.filter(h => extOf(h.path) === ext)
    const partner = same.find(h => baseOf(h.path) === baseOf(d.path)) ?? same.find(h => !prevPaths.has(h.path))
    if (partner) held.push({ path: d.path, reason: DELETION_REASON, partner: partner.path, since: now })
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
  if (held.length > avatars.length) lines.push('', 'Working files belong in the agent\'s data folder ($SEEYOURAI_DATA_DIR), not in git. Move them there,',
    `or add a line to ${BRAIN_ALLOW_FILE} in the agent's folder to let one in (see docs/SYNC.md).`)
  if (avatars.length) lines.push('', `${avatars.map(h => h.path).join(', ')} ${avatars.length === 1 ? 'is' : 'are'} the agent's own avatar: ${avatars.length === 1 ? 'it is' : 'they are'} not in git because of ${avatars.length === 1 ? 'its' : 'their'} size. Leave ${avatars.length === 1 ? 'it' : 'them'} where ${avatars.length === 1 ? 'it is' : 'they are'} (the agent reads ${avatars.length === 1 ? 'it' : 'them'} from its folder) and keep a copy elsewhere, since the brain does not back ${avatars.length === 1 ? 'it' : 'them'} up.`)
  return lines.join('\n') + '\n'
}
