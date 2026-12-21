// Where `brain link` may put its skill, and why not: ONE check, used by link before it writes and by removal
// (link-records.ts) before it deletes, so a record cannot point removal anywhere link would refuse.

import { existsSync } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { expandTilde } from '../lib/core/paths.ts'
import { brainRoot } from '../brain/brain-root.ts'
import { botsDirOf, declaredBotDir, readDeclared } from '../lib/core/declared.ts'

export const LINKS_FILE = 'brain-links.json'

/**
 * Tools whose skills folder is known:
 *   claude    `<project>/.claude/skills` (Claude Code's skills docs; this repo relies on the same folder, docs/BRAIN.md)
 *   openclaw  `<workspace>/skills`, its highest-ranked place; the default workspace is ~/.openclaw/workspace (OpenClaw docs, tools/skills.md)
 *   hermes    ~/.hermes/skills, where all its skills live (Hermes user guide, features/skills.md)
 */
export const KNOWN_TOOLS = ['claude', 'openclaw', 'hermes'] as const

/**
 * Skills folders a tool seeyourai runs agents with reads for EVERY session of that person: a skill there reaches the
 * agents too. Relative to the person's home folder. (Claude Code; Codex and other agents.md tools; Grok; Antigravity; pi.)
 */
const USER_WIDE_SKILLS = [
  ['.claude', 'skills'], ['.agents', 'skills'], ['.config', 'agents', 'skills'], ['.codex', 'skills'], ['.grok', 'skills'],
  ['.gemini', 'skills'], ['.gemini', 'antigravity', 'skills'], ['.pi', 'agent', 'skills'],
] as const

export class BrainLinkError extends Error {}

export const inside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)
export const realOr = async (p: string): Promise<string> => realpath(p).catch(() => resolve(p))

/** The top of the git repository `p` is in (the first folder up that holds `.git`), or null. */
function repoTop(p: string): string | null {
  for (let at = resolve(p); ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at
    if (dirname(at) === at) return null
  }
}

export interface WhereOpts {
  home: string
  cwd: string
  env: Readonly<Record<string, string | undefined>>
  /** The person's home folder (tests). */
  userHome?: string
  /** Run by a person at a terminal (link and unlink need it). */
  atTerminal?: boolean
}

/** The folder `--to` names: a known tool's skills folder, or the folder given. */
export function placeOf(to: string, cwd: string, userHome: string): string {
  if (to === 'claude') return join(cwd, '.claude', 'skills')
  if (to === 'openclaw') return join(userHome, '.openclaw', 'workspace', 'skills')
  if (to === 'hermes') return join(userHome, '.hermes', 'skills')
  const p = expandTilde(to, userHome)
  return isAbsolute(p) ? p : resolve(cwd, p)
}

/** The folder a known tool must already have (it is that tool's own; seeyourai does not install it). */
function toolHomeOf(tool: string, userHome: string): string | null {
  if (tool === 'openclaw') return join(userHome, '.openclaw', 'workspace')
  if (tool === 'hermes') return join(userHome, '.hermes')
  return null
}

/**
 * The skills folder for `--to`, or why not. A folder that an agent seeyourai runs would load skills from is refused:
 * a user-wide skills folder of a tool agents run with, an agent's own Claude config's skills, anything inside
 * seeyourai's home, the brain's whole repository or an agent's folder, and a project skills folder
 * (`<X>/.claude/skills` and the like) when an agent's folder is inside X, because Claude Code loads project skills
 * from the parent folders too.
 */
export async function skillsDirFor(to: string, o: WhereOpts): Promise<{ tool: string; dir: string }> {
  const t = to.trim()
  if (!t) throw new BrainLinkError('say where: --to claude|openclaw|hermes, or --to <a skills folder>')
  const userHome = o.userHome ?? homedir()
  const named = t.toLowerCase()
  const tool = (KNOWN_TOOLS as readonly string[]).includes(named) ? named : 'folder'
  const dir = placeOf(tool === 'folder' ? t : tool, o.cwd, userHome)
  const toolHome = toolHomeOf(tool, userHome)
  if (toolHome) {
    const st = await lstat(toolHome).catch(() => null)
    if (!st?.isDirectory()) throw new BrainLinkError(`${tool}: its folder ${toolHome} is not there, so ${tool} is not set up on this computer for you. Set it up first, or name the folder it reads skills from: --to <folder>`)
  }
  const real = await realOr(dir)
  const claudeHome = o.env.CLAUDE_CONFIG_DIR ? expandTilde(o.env.CLAUDE_CONFIG_DIR, userHome) : join(userHome, '.claude')
  for (const userWide of [join(claudeHome, 'skills'), ...USER_WIDE_SKILLS.map(p => join(userHome, ...p))]) {
    if (inside(real, await realOr(userWide))) throw new BrainLinkError(`${dir} is a skills folder for every session of a tool seeyourai runs agents with (${userWide}), so the agents would load it too. Run this in the project folder you use the tool in, or name a project's skills folder`)
  }
  const fenced = [o.home, brainRoot(o.home, o.env)]
  const agentDirs: string[] = []
  for (const d of (await readDeclared(botsDirOf(o.home), { sort: true, unreadable: 'skip' })) ?? []) {
    const ad = declaredBotDir(o.home, d.name, d.env)
    agentDirs.push(await realOr(ad))
    fenced.push(ad)
    if (d.env.BOT_CLAUDE_CONFIG_DIR) fenced.push(join(expandTilde(d.env.BOT_CLAUDE_CONFIG_DIR, userHome), 'skills'))
  }
  // The brain's whole repository, unless that is the person's home folder (or above it): dotfiles kept in git there would refuse every project.
  const homeReal = await realOr(userHome)
  for (const f of [...fenced]) { const top = repoTop(f); if (top && !inside(homeReal, await realOr(top))) fenced.push(top) }
  for (const f of fenced) {
    if (inside(real, await realOr(f))) throw new BrainLinkError(`${dir} is inside seeyourai's own folders (an agent's folder or its settings, the brain's repository or ${LINKS_FILE}'s home), where an agent would load it. Pick a folder outside them`)
  }
  // `<X>/.claude/skills` (or another tool's `.<tool>/skills`): a session started anywhere under X loads it.
  if (basename(real) === 'skills' && basename(dirname(real)).startsWith('.')) {
    const x = dirname(dirname(real))
    const under = agentDirs.find(a => inside(a, x))
    if (under) throw new BrainLinkError(`${dir} would be loaded by an agent seeyourai runs (its folder ${under} is inside ${x}, and project skills load from parent folders). Pick a project folder that holds no agent`)
  }
  return { tool, dir }
}
