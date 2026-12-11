// Folder trust and per-folder history kept by Codex and Grok Build in the owner's home, keyed by the
// agent's folder path. Used by `seeyourai agent move` so a moved agent does not ask again. Old entries
// are never removed; an entry is added only when the OLD folder had one (a move never trusts anything
// the owner had not). `home` is the owner's home folder (a test passes a temp one).

import { lstat, mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'

const q = (s: string): string => JSON.stringify(s)
const text = (p: string): Promise<string> => readFile(p, 'utf8').catch(() => '')

/** The body lines of `[<header>]` in a TOML text, or null when there is no such table. */
function tableBody(src: string, header: string): string | null {
  const lines = src.split('\n')
  const at = lines.findIndex(l => l.trim() === `[${header}]`)
  if (at < 0) return null
  const body: string[] = []
  for (const l of lines.slice(at + 1)) {
    if (/^\s*\[/.test(l)) break
    body.push(l)
  }
  return body.join('\n')
}

const append = async (file: string, add: string): Promise<void> => {
  const cur = await text(file)
  await mkdir(dirname(file), { recursive: true })
  await writeFileAtomic(file, `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}${cur ? '\n' : ''}${add}`, { mode: 0o600 })
}

/** Codex: `[projects."<dir>"] trust_level = ...` in ~/.codex/config.toml, copying the old entry's level. Says what it did. */
export async function trustCodexFolder(home: string, oldDirs: string[], newDir: string): Promise<string> {
  const file = join(home, '.codex', 'config.toml')
  const cur = await text(file)
  if (tableBody(cur, `projects.${q(newDir)}`) !== null) return `Codex already trusts ${newDir}`
  for (const old of oldDirs) {
    const body = tableBody(cur, `projects.${q(old)}`)
    const level = body ? /^\s*trust_level\s*=\s*("[^"\n]*")/m.exec(body)?.[1] : undefined
    if (level) {
      await append(file, `[projects.${q(newDir)}]\ntrust_level = ${level}\n`)
      return `Codex: added [projects.${q(newDir)}] trust_level = ${level} to ~/.codex/config.toml (the old entry stays)`
    }
  }
  return 'Codex: the old folder was not trusted there, so nothing was added (it will ask)'
}

/** Grok Build: `[folders."<dir>"]` in ~/.grok/trusted_folders.toml, only when the old folder was trusted. */
export async function trustGrokFolder(home: string, oldDirs: string[], newDir: string, now: () => number = Date.now): Promise<string> {
  const file = join(home, '.grok', 'trusted_folders.toml')
  const cur = await text(file)
  if (tableBody(cur, `folders.${q(newDir)}`) !== null) return `Grok already trusts ${newDir}`
  for (const old of oldDirs) {
    const body = tableBody(cur, `folders.${q(old)}`)
    if (body && /^\s*trusted\s*=\s*true/m.test(body)) {
      await append(file, `[folders.${q(newDir)}]\ntrusted = true\ndecided_at = ${Math.floor(now() / 1000)}\n`)
      return `Grok: added [folders.${q(newDir)}] to ~/.grok/trusted_folders.toml (the old entry stays)`
    }
  }
  return 'Grok: the old folder was not trusted there, so nothing was added (it will ask)'
}

/** Grok keeps its sessions in ~/.grok/sessions/<url-encoded real path>. Renames that folder; returns an undo, or null when there is none to move. */
export async function moveGrokSessions(home: string, oldDirs: string[], newDir: string): Promise<{ line: string; undo: () => Promise<void> } | null> {
  const root = join(home, '.grok', 'sessions')
  const to = join(root, encodeURIComponent(newDir))
  if (await lstat(to).catch(() => null)) return { line: 'Grok sessions are in two places; both left as they are', undo: async () => {} }
  for (const old of oldDirs) {
    const from = join(root, encodeURIComponent(old))
    if (await lstat(from).catch(() => null)) {
      await rename(from, to)
      return { line: 'Grok session history moved to the new path', undo: () => rename(to, from) }
    }
  }
  return null
}
