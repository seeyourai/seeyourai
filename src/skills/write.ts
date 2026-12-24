// An agent writes and patches its OWN skills (`seeyourai skills new|patch|history`). Only a real folder in
// the agent's own skills folder (`.agents/skills`; an older agent's `.claude/skills`) is ever written. A new skill is stamped `origin: agent` with the day it was written;
// a patch first copies the old SKILL.md to `<agent>/.agents/skills-archived/.history/<name>/<stamp>/SKILL.md`,
// so no version is ever lost, and nothing is deleted. The nightly pass itself is the agent's, from a schedule.

import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { frontmatter } from '../lib/core/frontmatter.ts'
import { ChangeError, realDirs } from '../brain/brain-changes.ts'
import { ownSkillsRel } from '../brain/skills-dir.ts'
import { archivedSkillsDir, SkillMoveError } from './archive.ts'

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const MAX_BYTES = 64 * 1024

export const historyDir = (botDir: string, name: string): string => join(archivedSkillsDir(botDir), '.history', name)

const day = (now: number): string => new Date(now).toISOString().slice(0, 10)
const stampOf = (now: number): string => new Date(now).toISOString().replace(/[:.]/g, '-')

/** The agent's own skills folder, made if missing, and refused when it is a link or leaves the agent's folder. */
async function ownDir(botDir: string): Promise<string> {
  const botReal = await realpath(botDir).catch(() => null)
  if (!botReal) throw new SkillMoveError('no such agent folder')
  await mkdir(join(botDir, '.agents'), { recursive: true })
  const agents = await realpath(join(botDir, '.agents'))
  if (!agents.startsWith(botReal + sep)) throw new SkillMoveError(".agents leaves the agent's folder; left alone")
  const rel = await ownSkillsRel(botDir)
  const dir = join(botDir, rel)
  await mkdir(dir, { recursive: true })
  if ((await lstat(dir)).isSymbolicLink() || (await realpath(dir)) !== join(botReal, rel)) throw new SkillMoveError(`${rel} is not a plain folder inside the agent; left alone`)
  return dir
}

function checkName(name: string): void {
  if (!SAFE.test(name)) throw new SkillMoveError(`'${name}' is not a plain skill name`)
}

function checkBody(text: string): void {
  if (!text.trim()) throw new SkillMoveError('the skill text is empty')
  if (Buffer.byteLength(text) > MAX_BYTES) throw new SkillMoveError('a skill is limited to 64 KB')
}

/** Remove any frontmatter lines for `keys`, then add `add` lines inside the block (made when there is none). */
export function stamp(text: string, add: Record<string, string>, name?: string, description?: string): string {
  let body = text
  let fmLines: string[] = []
  if (text.startsWith('---')) {
    const end = text.indexOf('\n---', 3)
    if (end !== -1) { fmLines = text.slice(3, end).split('\n').filter(l => l.trim()); body = text.slice(text.indexOf('\n', end + 1) + 1) }
  }
  const keep = (k: string): boolean => !(k in add) && !(k === 'name' && name) && !(k === 'description' && description)
  fmLines = fmLines.filter(l => keep(/^([A-Za-z_][\w-]*):/.exec(l.trim())?.[1] ?? ''))
  const head = [...(name ? [`name: ${name}`] : []), ...(description ? [`description: ${JSON.stringify(description)}`] : [])]
  return `---\n${[...head, ...fmLines, ...Object.entries(add).map(([k, v]) => `${k}: ${v}`)].join('\n')}\n---\n${body.replace(/^\n+/, '')}`
}

/** Write a new agent-written skill. Refuses a name that exists (live or archived), so nothing is overwritten. */
export async function newSkill(botDir: string, name: string, description: string, body: string, now = Date.now()): Promise<string> {
  checkName(name); checkBody(body)
  if (!description.trim() || /[\r\n]/.test(description)) throw new SkillMoveError('give a one-line description')
  const dir = await ownDir(botDir)
  const dest = join(dir, name)
  if (await lstat(dest).then(() => true, () => false)) throw new SkillMoveError(`${name} already exists; use patch to change it`)
  if (await lstat(join(archivedSkillsDir(botDir), name)).then(() => true, () => false)) throw new SkillMoveError(`${name} is archived; restore it instead`)
  await mkdir(dest)
  await writeFile(join(dest, 'SKILL.md'), stamp(body, { origin: 'agent', written: day(now) }, name, description.trim()))
  return dest
}

/** Replace a skill's text. The old SKILL.md is kept in the history first. Any skill that is a real folder of the agent's own. */
export async function patchSkill(botDir: string, name: string, body: string, now = Date.now()): Promise<{ path: string; kept: string }> {
  checkName(name); checkBody(body)
  const dir = await ownDir(botDir)
  const src = join(dir, name)
  const st = await lstat(src).catch(() => null)
  if (!st) throw new SkillMoveError(`no skill '${name}' in this agent's own skills`)
  if (st.isSymbolicLink()) throw new SkillMoveError(`'${name}' is a link (built-in or library skill), not one of this agent's own; left alone`)
  const file = join(src, 'SKILL.md')
  const fl = await lstat(file).catch(() => null)
  if (!fl || !fl.isFile()) throw new SkillMoveError(`'${name}' has no SKILL.md of its own`)
  const old = await readFile(file, 'utf8')
  const fm = frontmatter(old)
  // Folder by folder, so the old text is never saved through a link that leads somewhere else.
  const root = await realpath(botDir)
  const kept = await realDirs(root, [...relative(botDir, historyDir(botDir, name)).split(sep), stampOf(now)], true).catch(e => { throw e instanceof ChangeError ? new SkillMoveError(e.message) : e })
  const keep = join(kept!, 'SKILL.md')
  if (await lstat(keep).then(() => true, () => false)) throw new SkillMoveError('a patch was already saved this millisecond; try again')
  await copyFile(file, keep)
  const next = stamp(body, { ...(fm.origin ? { origin: fm.origin } : {}), ...(fm.written ? { written: fm.written } : {}), patched: day(now) }, fm.name || name, frontmatter(body).description || fm.description || undefined)
  const tmp = join(src, `.SKILL.md.${process.pid}`)
  await writeFile(tmp, next)
  await rename(tmp, file)
  return { path: file, kept: keep }
}

/** The saved older versions of a skill, newest first. */
export async function skillHistory(botDir: string, name: string): Promise<{ version: string; path: string }[]> {
  checkName(name)
  const dir = historyDir(botDir, name)
  return (await readdir(dir).catch(() => [] as string[])).sort().reverse().map(version => ({ version, path: join(dir, version, 'SKILL.md') }))
}
