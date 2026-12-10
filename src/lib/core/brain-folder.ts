// The brain folder as the owner sees it: where it is, how that was decided, whether it is there, whether
// it is a git repo (and its remote), and how much is in it. And the one way to change it: the BRAIN_ROOT
// line of <home>/config. Changing it moves nothing; what is made from then on goes to the new folder.
// brainRoot() (brain-root.ts) is the rule for where; this only describes and sets it.

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { globalConfigPath, loadGlobalConfig } from '../channels/operator.ts'
import { setLiveEnvLine } from '../bot/env-file.ts'
import { cloneQuietly, repoError } from '../../commands/bot-new.ts'
import { pendingAgentMoves } from '../bot/agent-folder.ts'
import { agentsDirOf, brainRoot, legacyBotsDirOf } from './brain-root.ts'
import { defaultHarnessHome } from './harness-home.ts'
import { expandTilde, tildeify } from './paths.ts'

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

/** Agents in the brain: `agents/` plus the older `bots/`, each id once (a moved agent is in both, as a link). */
function agentFolderCount(root: string): number {
  const names = new Set<string>()
  for (const dir of [agentsDirOf(root), legacyBotsDirOf(root)]) {
    try { for (const e of readdirSync(dir, { withFileTypes: true })) if (!e.name.startsWith('.') && (e.isDirectory() || (e.isSymbolicLink() && isDirSync(join(dir, e.name))))) names.add(e.name) } catch { /* no such folder */ }
  }
  return names.size
}
const isDirSync = (p: string): boolean => { try { return statSync(p).isDirectory() } catch { return false } }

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
    contents: {
      bots: agentFolderCount(root),
      boards: dirsIn(join(root, 'boards')),
      skills: dirsIn(join(root, 'skills'), n => existsSync(join(root, 'skills', n, 'SKILL.md'))),
    },
  }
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
  } else if (opts.create) {
    await mkdir(full, { recursive: true })
  }
  const p = globalConfigPath(home)
  const text = existsSync(p) ? await readFile(p, 'utf8') : ''
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, setLiveEnvLine(text, 'BRAIN_ROOT', full), { mode: 0o600 })
  return describeBrainFolder(home, env, opts.userHome)
}
