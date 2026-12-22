// The brain folder as the owner sees it: where it is, how that was decided, whether it is there, whether
// it is a git repo (and its remote), and how much is in it. Also where agents already live, from each
// declaration's BOT_DIR: the git top-level when that folder is inside a repo, otherwise its parent.
// And the one way to change it: the BRAIN_ROOT line of <home>/config. Changing it moves nothing; what is
// made from then on goes to the new folder. brainRoot() (brain-root.ts) is the rule for where; this only
// describes and sets it.

import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, parse, resolve } from 'node:path'
import { globalConfigPath, loadGlobalConfig } from '../lib/core/global-config.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/core/env-file.ts'
import { cloneQuietly, repoError } from '../new-agent/index.ts'
import { pendingAgentMoves } from '../agents/index.ts'
import { botsDirOf } from '../lib/core/declared.ts'
import { agentsDirOf, brainBeingCloned, brainRoot, legacyBotsDirOf, markCloning } from '../brain/brain-root.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { expandTilde, tildeify } from '../lib/core/paths.ts'

type Env = Readonly<Record<string, string | undefined>>

export interface BrainFolderInfo {
  /** The folder, with the home directory written as ~. */
  path: string
  /** env: SEEYOURAI_BRAIN_ROOT; config: BRAIN_ROOT in <home>/config; default: neither is set. */
  source: 'env' | 'config' | 'default'
  exists: boolean
  isGitRepo: boolean
  /** The origin remote's URL with any user:password stripped, or null. */
  remote: string | null
  contents: { bots: number; boards: number; skills: number }
  /** Agents whose folder is still at bots/ (they move at their next start). */
  pendingMoves?: string[]
  /**
   * Where agents' BOT_DIR folders actually are, one entry per brain folder: the git top-level when the
   * folder sits inside a repo, otherwise the parent of BOT_DIR. Most agents, then the path.
   */
  homes: BrainFolderHome[]
}

/** One folder that holds agents, as the brain card lists it. */
export interface BrainFolderHome {
  /** The folder, with the home directory written as ~. */
  path: string
  count: number
  isGitRepo: boolean
  /** Declaration names, in order. */
  agents: string[]
}

export class BrainFolderError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/** A remote URL with the credentials taken out (https://user:token@host/x becomes https://host/x). */
export function stripCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, (m, scheme: string) => (/^ssh:/i.test(scheme) ? m : scheme))
}

function originOf(root: string): string | null {
  try {
    const text = readFileSync(join(root, '.git', 'config'), 'utf8')
    const m = text.match(/\[remote "origin"\][^[]*?\burl\s*=\s*(\S[^\r\n]*)/)
    return m ? stripCredentials(m[1]!.trim()) : null
  } catch { return null }
}

const dirsIn = (dir: string, keep: (name: string) => boolean = () => true): number => {
  try { return readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.') && keep(e.name)).length } catch { return 0 }
}

/**
 * Agents in the brain, each folder once (compared on real paths): those under `agents/` and the older
 * `bots/` (a moved agent is in both, as a link), and the ones that sit directly in the brain folder
 * (`<brain>/<name>`).
 */
function agentFolderCount(root: string, declared: { dir: string }[], userHome?: string): number {
  const folders = new Set<string>()
  const add = (p: string) => { try { folders.add(realpathSync(p)) } catch { /* gone */ } }
  for (const dir of [agentsDirOf(root), legacyBotsDirOf(root)]) {
    try { for (const e of readdirSync(dir, { withFileTypes: true })) if (!e.name.startsWith('.') && (e.isDirectory() || (e.isSymbolicLink() && isDirSync(join(dir, e.name))))) add(join(dir, e.name)) } catch { /* no such folder */ }
  }
  let realRoot: string
  try { realRoot = realpathSync(root) } catch { return folders.size }
  for (const { dir } of declared) {
    const full = expandTilde(dir, userHome)
    if (!isAbsolute(full)) continue
    try {
      const real = realpathSync(resolve(full))
      if (dirname(real) === realRoot && isDirSync(real)) folders.add(real)
    } catch { /* not there */ }
  }
  return folders.size
}
const isDirSync = (p: string): boolean => { try { return statSync(p).isDirectory() } catch { return false } }

/**
 * The git work tree that contains `dir`, or null. A `.git` file or directory on the way up is enough:
 * the same check the card uses for the configured folder, and it does not run git (a stand-in git refuses).
 */
function gitTop(dir: string): string | null {
  let cur = dir
  const root = parse(cur).root
  for (;;) {
    if (existsSync(join(cur, '.git'))) return cur
    if (cur === root) return null
    const up = dirname(cur)
    if (up === cur) return null
    cur = up
  }
}

/** Declared agents that name a BOT_DIR. An unreadable file, or one with no BOT_DIR, is left out. */
function declaredBotDirs(home: string): { name: string; dir: string }[] {
  let files: string[]
  try { files = readdirSync(botsDirOf(home)) } catch { return [] }
  const out: { name: string; dir: string }[] = []
  for (const file of files) {
    if (!file.endsWith('.env')) continue
    const name = file.slice(0, -'.env'.length)
    if (!name) continue
    try {
      const dir = parseEnvFile(readFileSync(join(botsDirOf(home), file), 'utf8')).BOT_DIR?.trim()
      if (dir) out.push({ name, dir })
    } catch { /* unreadable: leave it out */ }
  }
  return out
}

/** Where the declared agents live, grouped. A relative BOT_DIR is left out: it has no folder of its own. */
function agentHomes(home: string, userHome?: string): BrainFolderHome[] {
  const groups = new Map<string, { isGitRepo: boolean; agents: string[] }>()
  for (const { name, dir } of declaredBotDirs(home)) {
    const full = expandTilde(dir, userHome)
    if (!isAbsolute(full)) continue
    const abs = resolve(full)
    const top = gitTop(abs)
    const folder = top ?? dirname(abs)
    const had = groups.get(folder)
    if (had) had.agents.push(name)
    else groups.set(folder, { isGitRepo: top !== null, agents: [name] })
  }
  return [...groups.entries()].map(([folder, g]) => ({
    path: tildeify(folder, userHome),
    count: g.agents.length,
    isGitRepo: g.isGitRepo,
    agents: g.agents.sort((a, b) => a.localeCompare(b)),
  })).sort((a, b) => b.count - a.count || a.path.localeCompare(b.path))
}

export function describeBrainFolder(home: string = defaultHarnessHome(), env: Env = process.env, userHome?: string): BrainFolderInfo {
  const root = brainRoot(home, env)
  const source = env.SEEYOURAI_BRAIN_ROOT ? 'env' : loadGlobalConfig(home).BRAIN_ROOT ? 'config' : 'default'
  const exists = existsSync(root) && statSync(root).isDirectory()
  return {
    path: tildeify(root, userHome),
    source,
    exists,
    isGitRepo: exists && existsSync(join(root, '.git')),
    remote: exists ? originOf(root) : null,
    pendingMoves: exists ? pendingAgentMoves(home, root) : [],
    homes: agentHomes(home, userHome),
    contents: {
      bots: agentFolderCount(root, declaredBotDirs(home), userHome),
      boards: dirsIn(join(root, 'boards')),
      skills: dirsIn(join(root, 'skills'), n => existsSync(join(root, 'skills', n, 'SKILL.md'))),
    },
  }
}

/** The same without the agents `hidden` says yes to: the Steward, for a caller it never answers (host/gate.ts hiddenFrom). */
export function withoutAgents(i: BrainFolderInfo, hidden: (agent: string) => boolean): BrainFolderInfo {
  const homes = i.homes.map(h => { const agents = h.agents.filter(a => !hidden(a)); return { ...h, agents, count: agents.length } }).filter(h => h.count > 0)
  return { ...i, homes, ...(i.pendingMoves ? { pendingMoves: i.pendingMoves.filter(a => !hidden(a)) } : {}) }
}

const CLONING = 'A brain is being cloned here right now. Wait until that is done.'

async function saveBrainRoot(home: string, full: string): Promise<void> {
  const p = globalConfigPath(home)
  const text = existsSync(p) ? await readFile(p, 'utf8') : ''
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, setLiveEnvLine(text, 'BRAIN_ROOT', full), { mode: 0o600 })
}

/**
 * Set BRAIN_ROOT in <home>/config, keeping every other line. Refused when SEEYOURAI_BRAIN_ROOT is set
 * (it wins, so the line would do nothing) and for a relative path. Moves nothing; with `create` it makes
 * the folder, with `repo` it clones an existing brain repository into the folder first, and otherwise
 * the folder is left as it is.
 */
export async function setBrainFolder(
  home: string,
  path: string,
  opts: { create?: boolean; repo?: string; clone?: (repo: string, dir: string) => Promise<boolean>; env?: Env; userHome?: string } = {},
): Promise<BrainFolderInfo> {
  const env = opts.env ?? process.env
  if (env.SEEYOURAI_BRAIN_ROOT) throw new BrainFolderError('The brain folder is set by the SEEYOURAI_BRAIN_ROOT environment variable, which wins over this setting. Change or unset it where it is set.', 409)
  const typed = path.trim()
  if (!typed) throw new BrainFolderError('Give the folder as a full path, for example ~/brain.', 400)
  const full = expandTilde(typed, opts.userHome)
  if (!isAbsolute(full)) throw new BrainFolderError('The folder must be a full path (it starts with / or ~), not a relative one.', 400)
  if (existsSync(full) && !statSync(full).isDirectory()) throw new BrainFolderError('That path is a file, not a folder.', 400)
  const repo = opts.repo?.trim()
  if (repo) {
    const badRepo = repoError(repo)
    if (badRepo) throw new BrainFolderError(badRepo, 400)
    const done = markCloning(home)
    if (!done) throw new BrainFolderError(CLONING, 409)
    try {
      if (existsSync(full) && readdirSync(full).length > 0) throw new BrainFolderError('That folder already exists and is not empty.', 400)
      const existed = existsSync(full)
      await mkdir(dirname(full), { recursive: true })
      try {
        const ok = await (opts.clone ?? cloneQuietly)(repo, full)
        if (!ok) throw new BrainFolderError('Could not clone that repository.', 400)
      } catch (e) {
        if (!existed) rmSync(full, { recursive: true, force: true })
        throw e instanceof BrainFolderError ? e : new BrainFolderError(e instanceof Error ? e.message : String(e), 400)
      }
      await saveBrainRoot(home, full) // before the mark goes: nothing may settle another place in between
    } finally { done() }
    return describeBrainFolder(home, env, opts.userHome)
  }
  if (brainBeingCloned(home)) throw new BrainFolderError(CLONING, 409)
  if (opts.create) {
    await mkdir(full, { recursive: true })
  }
  await saveBrainRoot(home, full)
  return describeBrainFolder(home, env, opts.userHome)
}
