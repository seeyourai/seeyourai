// Prepare a job's git worktree outside the sandbox (docs/WORKERS.md).
//
// One shared bare clone per repo URL sits under <home>/worker/repos/<hash> and is fetched before
// each job; the job itself runs in a fresh `git worktree` at <home>/jobs/<id>, which is deleted
// by workspace.ts when the job ends and pruned from the shared clone. Only http(s) and ssh git
// URLs are allowed; file:// and local paths are refused.

import { createHash } from 'node:crypto'
import { mkdir, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { execCapture } from '../system/proc.ts'

export type GitExec = (cmd: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

const defaultGitExec: GitExec = cmd =>
  execCapture(cmd, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })

const SCP_SSH_RE = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+$/
const CONTROL_OR_SPACE_RE = /[\s\x00-\x1f\x7f]/

/** Validate a git repo URL: http(s) and ssh only; refuse file:// and local paths. */
export function validateRepoUrl(raw: string, o: { allowLocal?: boolean } = {}): { ok: true; url: string } | { ok: false; error: string } {
  const url = raw.trim()
  if (!url || url.length > 2000 || CONTROL_OR_SPACE_RE.test(url) || url.startsWith('-')) {
    return { ok: false, error: 'repo URL is empty or invalid' }
  }
  if (/^file:\/\//i.test(url)) {
    if (o.allowLocal) return { ok: true, url }
    return { ok: false, error: 'repo URL must be http(s) or ssh, not file://' }
  }
  if (url.startsWith('/') || url.startsWith('./') || url.startsWith('../') || url.startsWith('~')) {
    if (o.allowLocal) return { ok: true, url }
    return { ok: false, error: 'repo URL must be http(s) or ssh, not a local path' }
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) {
    let u: URL
    try { u = new URL(url) } catch { return { ok: false, error: 'repo URL is not a valid URL' } }
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ssh:') {
      return { ok: false, error: `repo URL must be http(s) or ssh, not ${u.protocol}` }
    }
    if (!u.hostname) return { ok: false, error: 'repo URL has no host' }
    return { ok: true, url }
  }
  if (SCP_SSH_RE.test(url)) return { ok: true, url }
  return { ok: false, error: 'repo URL must be http(s) or ssh (e.g. https://... or git@host:org/repo.git)' }
}

/** Validate a git branch, tag, or commit ref. */
export function validateRepoRef(raw: string): { ok: true; ref: string } | { ok: false; error: string } {
  const ref = raw.trim()
  if (!ref || ref.length > 256 || CONTROL_OR_SPACE_RE.test(ref) || ref.startsWith('-') || ref.includes('..')) {
    return { ok: false, error: 'invalid --ref' }
  }
  return { ok: true, ref }
}

export const workerReposRoot = (home: string): string => join(home, 'worker', 'repos')

export function repoCloneDir(home: string, repoUrl: string): string {
  const hash = createHash('sha256').update(repoUrl).digest('hex').slice(0, 16)
  return join(workerReposRoot(home), hash)
}

const exists = (p: string) => stat(p).then(() => true, () => false)

/**
 * Ensure `<home>/worker/repos/<hash>` is cloned and fetched, then attach a fresh detached
 * worktree at `jobDir` (`<home>/jobs/<id>`).
 */
export async function prepareJobWorktree(o: {
  home: string
  jobDir: string
  repo: string
  ref?: string
  allowLocal?: boolean
  exec?: GitExec
}): Promise<{ cloneDir: string }> {
  const vUrl = validateRepoUrl(o.repo, { allowLocal: o.allowLocal })
  if (!vUrl.ok) throw new Error(vUrl.error)
  let ref: string | undefined
  if (o.ref !== undefined) {
    const vRef = validateRepoRef(o.ref)
    if (!vRef.ok) throw new Error(vRef.error)
    ref = vRef.ref
  }
  const git = o.exec ?? defaultGitExec
  const cloneDir = repoCloneDir(o.home, vUrl.url)
  const hasRepo = await exists(join(cloneDir, 'HEAD'))
  if (!hasRepo) {
    await rm(cloneDir, { recursive: true, force: true }).catch(() => {})
    await mkdir(dirname(cloneDir), { recursive: true, mode: 0o700 })
    const cl = await git(['git', 'clone', '--bare', '--', vUrl.url, cloneDir])
    if (cl.code !== 0) {
      await rm(cloneDir, { recursive: true, force: true }).catch(() => {})
      throw new Error(`git clone failed: ${(cl.stderr || cl.stdout).trim().slice(-400) || `exit ${cl.code}`}`)
    }
  }
  const ft = await git(['git', '-C', cloneDir, 'fetch', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*', '+refs/tags/*:refs/tags/*'])
  if (ft.code !== 0) {
    throw new Error(`git fetch failed: ${(ft.stderr || ft.stdout).trim().slice(-400) || `exit ${ft.code}`}`)
  }

  let target = 'HEAD'
  if (ref) {
    const remote = await git(['git', '-C', cloneDir, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${ref}`])
    if (remote.code === 0) {
      target = `origin/${ref}`
    } else {
      const direct = await git(['git', '-C', cloneDir, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
      if (direct.code !== 0) throw new Error(`ref '${ref}' not found in ${vUrl.url}`)
      target = ref
    }
  } else {
    const sym = await git(['git', '-C', cloneDir, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])
    if (sym.code === 0 && sym.stdout.trim()) target = sym.stdout.trim()
  }

  const wt = await git(['git', '-C', cloneDir, 'worktree', 'add', '--detach', o.jobDir, target])
  if (wt.code !== 0) {
    throw new Error(`git worktree add failed: ${(wt.stderr || wt.stdout).trim().slice(-400) || `exit ${wt.code}`}`)
  }
  return { cloneDir }
}

/** Prune stale worktree metadata from the shared clone after removeJobDir deleted the folder. */
export async function pruneJobWorktree(cloneDir: string, exec: GitExec = defaultGitExec): Promise<void> {
  await exec(['git', '-C', cloneDir, 'worktree', 'prune']).catch(() => {})
}
