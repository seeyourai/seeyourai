// Create (or reuse) a git worktree for a repo, then spawn a remote-control Claude session
// inside it, so branch work stays out of the repo's main checkout.
//
// Branch: existing local -> checked out; existing origin/<branch> -> new tracking branch;
// otherwise -> new branch off HEAD.
// Worktrees live at $WORKTREES_DIR (default $PROJECTS_DIR/.worktrees)/<repo>__<branch>/.

import { mkdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { isInsideWorkTree, showRefVerify, worktreeAdd, worktreePrune } from '../lib/system/git.ts'
import { spawnSession, type SpawnSessionResult } from './spawn-session.ts'

export interface SpawnWorktreeOpts {
  projectsDir?: string
  worktreesDir?: string
  noSession?: boolean
}

export interface SpawnWorktreeResult {
  worktreeDir: string
  created: boolean
  sessionName?: string
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

export async function spawnWorktree(
  repoArg: string,
  branchArg: string,
  prompt: string | undefined,
  opts: SpawnWorktreeOpts,
  log: (msg: string) => void,
): Promise<SpawnWorktreeResult> {
  const projectsDir = opts.projectsDir ?? process.env.PROJECTS_DIR ?? join(homedir(), 'Development')
  const worktreesDir = opts.worktreesDir ?? process.env.WORKTREES_DIR ?? join(projectsDir, '.worktrees')
  const repo = isAbsolute(repoArg) ? repoArg : join(projectsDir, repoArg)

  if (!(await pathExists(repo))) {
    throw new Error(`spawn-worktree: repo not found: ${repo}`)
  }
  if (!(await isInsideWorkTree(repo))) {
    throw new Error(`spawn-worktree: not a git repo: ${repo}`)
  }

  const repoName = basename(repo)
  const branchSafe = branchArg.replace(/\//g, '-')
  const wtDir = join(worktreesDir, `${repoName}__${branchSafe}`)

  await mkdir(worktreesDir, { recursive: true })
  await worktreePrune(repo).catch(() => {})

  let created = false
  if (await pathExists(wtDir)) {
    log(`spawn-worktree: worktree already exists: ${wtDir}`)
  } else {
    // The syntax is `add [<options>] <path> [<commit-ish>]`: wtDir goes before a commit-ish.
    let addArgs: string[]
    if (await showRefVerify(repo, `refs/heads/${branchArg}`)) {
      addArgs = [wtDir, branchArg]
    } else if (await showRefVerify(repo, `refs/remotes/origin/${branchArg}`)) {
      addArgs = ['--track', '-b', branchArg, wtDir, `origin/${branchArg}`]
    } else {
      addArgs = ['-b', branchArg, wtDir]
    }
    const r = await worktreeAdd(repo, addArgs)
    if (r.code !== 0) {
      throw new Error(`spawn-worktree: git worktree add failed: ${r.stderr}`)
    }
    log(`spawn-worktree: created worktree at ${wtDir} (branch ${branchArg})`)
    created = true
  }

  if (opts.noSession) {
    log('  (NO_SESSION=1 — not spawning a session)')
    return { worktreeDir: wtDir, created }
  }

  // wtDir is already absolute, so spawnSession's absolute-path branch is used.
  const session: SpawnSessionResult = await spawnSession(wtDir, prompt, { projectsDir: opts.projectsDir }, log)
  return { worktreeDir: wtDir, created, sessionName: session.sessionName }
}
