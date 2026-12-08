// The brain folder as the owner sees it: where it is, how that was decided, whether it is there, whether
// it is a git repo (and its remote), and how much is in it. And the one way to change it: the BRAIN_ROOT
// line of <home>/config. Changing it moves nothing; what is made from then on goes to the new folder.
// brainRoot() (brain-root.ts) is the rule for where; this only describes and sets it.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { globalConfigPath, loadGlobalConfig } from '../channels/operator.ts'
import { setLiveEnvLine } from '../bot/env-file.ts'
import { brainRoot } from './brain-root.ts'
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
    contents: {
      bots: dirsIn(join(root, 'bots')),
      boards: dirsIn(join(root, 'boards')),
      skills: dirsIn(join(root, 'skills'), n => existsSync(join(root, 'skills', n, 'SKILL.md'))),
    },
  }
}

/**
 * Set BRAIN_ROOT in <home>/config, keeping every other line. Refused when SEEYOURAI_BRAIN_ROOT is set
 * (it wins, so the line would do nothing) and for a relative path. Moves nothing; with `create` it makes
 * the folder, and otherwise the folder is left as it is.
 */
export async function setBrainFolder(home: string, path: string, opts: { create?: boolean; env?: Env; userHome?: string } = {}): Promise<BrainFolderInfo> {
  const env = opts.env ?? process.env
  if (env.SEEYOURAI_BRAIN_ROOT) throw new BrainFolderError('The brain folder is set by the SEEYOURAI_BRAIN_ROOT environment variable, which wins over this setting. Change or unset it where it is set.', 409)
  const typed = path.trim()
  if (!typed) throw new BrainFolderError('Give the folder as a full path, for example ~/brain.', 400)
  const full = expandTilde(typed, opts.userHome)
  if (!isAbsolute(full)) throw new BrainFolderError('The folder must be a full path (it starts with / or ~), not a relative one.', 400)
  if (existsSync(full) && !statSync(full).isDirectory()) throw new BrainFolderError('That path is a file, not a folder.', 400)
  if (opts.create) await mkdir(full, { recursive: true })
  const p = globalConfigPath(home)
  const text = existsSync(p) ? await readFile(p, 'utf8') : ''
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, setLiveEnvLine(text, 'BRAIN_ROOT', full), { mode: 0o600 })
  return describeBrainFolder(home, env, opts.userHome)
}
