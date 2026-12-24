// Archive and restore an agent's OWN skills, and the tidy pass that archives the ones unused for 30 days.
// "Own" means a real folder inside `<agent>/.agents/skills` (an older agent's `.claude/skills`: brain/skills-dir.ts). A link (built-in and library skills are links),
// and anything from the shared, user, synced or plugin folders, is refused. Nothing is ever deleted: archive
// is a move to `<agent>/.agents/skills-archived/<name>`, restore is the move back. That folder sits outside
// the loaded one on purpose, so an archived skill is not loaded.

import { lstat, mkdir, utimes, readdir, realpath, rename, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { ownSkillsRel } from '../brain/skills-dir.ts'
import { DAY_MS, readUsage, STALE_DAYS } from './usage.ts'

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export const ownSkillsDir = async (botDir: string): Promise<string> => join(botDir, await ownSkillsRel(botDir))
export const archivedSkillsDir = (botDir: string): string => join(botDir, '.agents', 'skills-archived')

export class SkillMoveError extends Error {}

async function inside(child: string, parent: string): Promise<boolean> {
  const [c, p] = await Promise.all([realpath(child).catch(() => null), realpath(parent).catch(() => null)])
  return !!c && !!p && c.startsWith(p + sep)
}

/** Move `<from>/<name>` to `<to>/<name>`, after every check. */
async function move(botDir: string, name: string, from: string, to: string, verb: 'archive' | 'restore'): Promise<string> {
  if (!SAFE.test(name)) throw new SkillMoveError(`'${name}' is not a plain skill name`)
  const src = join(from, name)
  const st = await lstat(src).catch(() => null)
  if (!st) throw new SkillMoveError(verb === 'archive' ? `no skill '${name}' in this agent's own skills (only its own skills can be archived)` : `no archived skill '${name}'`)
  if (st.isSymbolicLink()) throw new SkillMoveError(`'${name}' is a link (built-in or library skill), not one of this agent's own; left alone`)
  if (!st.isDirectory()) throw new SkillMoveError(`'${name}' is not a skill folder`)
  // Both folders must be real (not links) and inside the agent's folder: a linked .agents or skills folder that leaves it is refused.
  const botReal = await realpath(botDir).catch(() => botDir)
  const agentsReal = await realpath(join(botDir, '.agents')).catch(() => null)
  if ((agentsReal && !agentsReal.startsWith(botReal + sep)) || (await realpath(from).catch(() => null)) !== join(botReal, relative(botDir, from)) || !(await inside(src, botDir))) {
    throw new SkillMoveError(`'${name}' is outside the agent's folder; left alone`)
  }
  const dest = join(to, name)
  await mkdir(to, { recursive: true })
  if ((await lstat(to)).isSymbolicLink() || (await realpath(to)) !== join(botReal, relative(botDir, to))) throw new SkillMoveError(`${to} is not a plain folder inside the agent; left alone`)
  if (await lstat(dest).then(() => true, () => false)) throw new SkillMoveError(`${dest} already exists; nothing moved`)
  await rename(src, dest)
  return dest
}

export const archiveSkill = async (botDir: string, name: string): Promise<string> => move(botDir, name, await ownSkillsDir(botDir), archivedSkillsDir(botDir), 'archive')
/** Restoring touches SKILL.md, so tidy treats the skill as new for another 30 days and does not archive it again at once. */
export async function restoreSkill(botDir: string, name: string, now = Date.now()): Promise<string> {
  const dest = await move(botDir, name, archivedSkillsDir(botDir), await ownSkillsDir(botDir), 'restore')
  await utimes(join(dest, 'SKILL.md'), now / 1000, now / 1000).catch(() => {})
  return dest
}

export interface TidyReport {
  /** Null when there is enough data to judge; else why not. */
  notEnoughData: string | null
  stale: { name: string; lastUsed: string | null }[]
  /** Own skills left alone: used lately, or written less than 30 days ago. */
  kept: string[]
  archived: string[]
  errors: string[]
}

export interface TidyInput { home: string; bot: string; botDir: string; now: number; dryRun: boolean; claude: boolean }

/** The agent's own skills unused for 30 days, judged only when the ledger covers those 30 days. */
export async function tidySkills(i: TidyInput): Promise<TidyReport> {
  const r: TidyReport = { notEnoughData: null, stale: [], kept: [], archived: [], errors: [] }
  if (!i.claude) { r.notEnoughData = 'usage is only counted for Claude Code agents so far; nothing is judged for this one'; return r }
  const usage = await readUsage(i.home, i.bot, i.now)
  const need = new Date(i.now - STALE_DAYS * DAY_MS).toISOString().slice(0, 10)
  if (!usage.coveredFrom || usage.coveredFrom > need) {
    r.notEnoughData = `not enough data yet: usage has been counted ${usage.coveredFrom ? `since ${usage.coveredFrom}` : 'for no days'}, and a skill is judged only after ${STALE_DAYS} days of counts`
    return r
  }
  const dir = await ownSkillsDir(i.botDir)
  for (const name of (await readdir(dir).catch(() => [] as string[])).sort()) {
    const st = await lstat(join(dir, name)).catch(() => null)
    if (!st || !st.isDirectory() || st.isSymbolicLink()) continue // links are not its own
    const md = await stat(join(dir, name, 'SKILL.md')).catch(() => null)
    if (!md) continue
    const u = usage.bySkill.get(name)
    const cutoff = new Date(i.now - STALE_DAYS * DAY_MS).toISOString().slice(0, 10)
    // Written inside the window: it has not had its 30 days.
    if (md.mtimeMs > i.now - STALE_DAYS * DAY_MS || (u?.lastUsed && u.lastUsed > cutoff)) { r.kept.push(name); continue }
    r.stale.push({ name, lastUsed: u?.lastUsed ?? null })
  }
  if (!i.dryRun) {
    for (const s of r.stale) {
      try { await archiveSkill(i.botDir, s.name); r.archived.push(s.name) } catch (e) { r.errors.push(e instanceof Error ? e.message : String(e)) }
    }
  }
  return r
}
