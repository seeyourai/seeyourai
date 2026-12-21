// The record of brain links (link/brain-link.ts): <seeyourai home>/brain-links.json, with each link's agent (its
// name, its lasting ID and its folder), the skills folder, and the path and SHA-256 of the one file link wrote.
// Small on purpose (core and link-place.ts only), so removing an agent can drop its links without loading the brain
// link itself. A file is removed only where link would still write it (link-place.ts), in the folder it wrote in.
//
//   const links = await readLinks(home)
//   const r = await forgetAgentLinks(home, 'helperbot')   // when the agent is removed: its records and its files
//   r.removed, r.kept, r.refused, r.failed                 // what happened to each file, to say

import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rmdir, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

import { LINKS_FILE, skillsDirFor } from './link-place.ts'

export { LINKS_FILE }

export interface BrainLink {
  /** The agent's name (its declaration, `bots/<name>.env`). */
  agent: string
  /**
   * The agent's lasting ID (BOT_ID) and its folder, when it was linked. Both must still match for the link to
   * work: a record without them (made before links kept them) or for another agent of the same name is refused.
   */
  agentId?: string
  agentDir?: string
  /** 'claude', or 'folder' for a folder the owner named. */
  tool: string
  /** The skills folder the skill went into. */
  dir: string
  /** The SKILL.md link wrote. */
  file: string
  /** The real path of the folder that holds it, when it was written: removal deletes nothing in any other place. */
  realDir?: string
  sha256: string
  at: number
}

export const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

/** The skill's folder name: lowercase letters, digits and dashes (the Agent Skills name rule). */
export const skillName = (agent: string): string => `${agent.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'agent'}-brain`.slice(0, 64)

/** The one file link writes for `agent` in `dir`. */
export const linkFileOf = (dir: string, agent: string): string => join(dir, skillName(agent), 'SKILL.md')

const linksPath = (home: string): string => join(home, LINKS_FILE)
const optStr = (v: unknown): boolean => v === undefined || typeof v === 'string'

/** The record of links. Never throws: a missing, unreadable or damaged file is no links, and a damaged entry is left out. */
export async function readLinks(home: string): Promise<BrainLink[]> {
  try {
    const v = JSON.parse(await readFile(linksPath(home), 'utf8')) as unknown
    const list = v && typeof v === 'object' && !Array.isArray(v) ? (v as { links?: unknown }).links : undefined
    if (!Array.isArray(list)) return []
    return list.filter((l): l is BrainLink => !!l && typeof l === 'object'
      && typeof l.agent === 'string' && typeof l.tool === 'string' && typeof l.dir === 'string' && typeof l.file === 'string'
      && typeof l.sha256 === 'string' && typeof l.at === 'number' && Number.isFinite(l.at) && optStr(l.agentId) && optStr(l.agentDir) && optStr(l.realDir))
  } catch { return [] }
}

/** The file as a plain object, or {} when missing or damaged. The other record kinds in it (folder-records.ts) are read from here. */
export async function readLinksFile(home: string): Promise<Record<string, unknown>> {
  try {
    const v = JSON.parse(await readFile(linksPath(home), 'utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
  } catch { return {} }
}

/** Saves the skill links; every other key in the file (the folder links) is kept as it is. */
export async function saveLinks(home: string, links: BrainLink[]): Promise<void> {
  await mkdir(home, { recursive: true })
  const rest = await readLinksFile(home)
  await writeFileAtomic(linksPath(home), JSON.stringify({ ...rest, links }, null, 2) + '\n', { mode: 0o600 })
}

/** Replaces one other key of the file (the folder links), keeping the skill links. */
export async function saveLinksKey(home: string, key: string, value: unknown): Promise<void> {
  await mkdir(home, { recursive: true })
  const rest = await readLinksFile(home)
  await writeFileAtomic(linksPath(home), JSON.stringify({ links: [], ...rest, [key]: value }, null, 2) + '\n', { mode: 0o600 })
}

export interface DropResult {
  removed: string[]
  /** Changed since link wrote it, or not a path link writes: left in place. */
  kept: string[]
  /** Not in a place link would write now, or its folder is a link or has moved: left in place (with why). */
  refused: { file: string; why: string }[]
  /** Could not be removed (with why). */
  failed: { file: string; why: string }[]
}

/** Where removal runs: the place check is link's own (link-place.ts skillsDirFor), with these. */
export interface DropWhere {
  env?: Readonly<Record<string, string | undefined>>
  /** The person's home folder (tests). */
  userHome?: string
}

/**
 * Why a file link wrote may not be removed now, or null: its folder must be a real folder (not a link) whose real
 * path is the one recorded, and the place must be one link itself would still accept.
 */
async function whyNotRemove(home: string, l: BrainLink, where: DropWhere): Promise<string | null> {
  if (!isAbsolute(l.file) || !isAbsolute(l.dir)) return 'its record holds no full path'
  const folder = dirname(l.file)
  const st = await lstat(folder).catch(() => null)
  if (!st) return null // nothing there: nothing to remove
  if (st.isSymbolicLink() || !st.isDirectory()) return `${folder} is a link or not a folder`
  if (!l.realDir) return 'its record does not say where link wrote it (link again to update it)'
  const real = await realpath(folder).catch(() => null)
  if (real !== l.realDir) return `${folder} is not the folder link wrote in (${l.realDir})`
  try {
    await skillsDirFor(l.dir, { home, cwd: l.dir, env: where.env ?? process.env, userHome: where.userHome ?? homedir() })
  } catch (e) {
    return `link would not write there now (${e instanceof Error ? e.message : String(e)})`
  }
  return null
}

/**
 * Turns the links off first (the record without `these` is saved before any file is touched), then removes the files
 * link wrote that still are as it wrote them, at exactly the path link writes for that agent and folder.
 */
export async function dropLinks(home: string, these: readonly BrainLink[], rest: BrainLink[], where: DropWhere = {}): Promise<DropResult> {
  await saveLinks(home, rest)
  const removed: string[] = []
  const kept: string[] = []
  const refused: { file: string; why: string }[] = []
  const failed: { file: string; why: string }[] = []
  for (const l of these) {
    if (l.file !== linkFileOf(l.dir, l.agent)) { kept.push(l.file); continue }
    const no = await whyNotRemove(home, l, where)
    if (no) { refused.push({ file: l.file, why: no }); continue }
    try {
      const st = await lstat(l.file).catch(() => null)
      if (!st) continue
      const same = st.isFile() && !st.isSymbolicLink() && sha(await readFile(l.file, 'utf8')) === l.sha256
      if (!same) { kept.push(l.file); continue }
      await unlink(l.file)
      removed.push(l.file)
    } catch (e) {
      failed.push({ file: l.file, why: (e as NodeJS.ErrnoException).code ?? (e instanceof Error ? e.message : String(e)) })
      continue
    }
    // Its folder goes only when nothing else is in it.
    await rmdir(dirname(l.file)).catch(() => {})
  }
  return { removed, kept, refused, failed }
}

/**
 * The agent is being removed: drop every link of that name, and the files link wrote that are still as written.
 * No owner check: removing the agent is the owner's act already. Throws only when the record cannot be saved.
 */
export async function forgetAgentLinks(home: string, agent: string, where: DropWhere = {}): Promise<DropResult> {
  const links = await readLinks(home)
  const these = links.filter(l => l.agent === agent)
  if (!these.length) return { removed: [], kept: [], refused: [], failed: [] }
  return dropLinks(home, these, links.filter(l => !these.includes(l)), where)
}

/** What removing an agent says about its links, one line each (nothing when it had none). Never throws. */
export async function forgetAgentLinksSaid(home: string, agent: string, where: DropWhere = {}): Promise<string[]> {
  try {
    const r = await forgetAgentLinks(home, agent, where)
    return [
      ...r.removed.map(f => `Removed its brain link: ${f}.`),
      ...r.kept.map(f => `Left ${f} in place: it changed since brain link wrote it, or is not where brain link writes. Its link is off.`),
      ...r.refused.map(f => `Left ${f.file} in place: ${f.why}. Its link is off.`),
      ...r.failed.map(f => `Could not remove ${f.file} (${f.why}): remove it yourself. Its link is off.`),
    ]
  } catch (e) {
    return [`Could not turn off its brain links (${e instanceof Error ? e.message : String(e)}): they no longer work for a new agent of this name; to remove their files, run seeyourai brain unlink ${agent}.`]
  }
}
