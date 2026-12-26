// Does a folder a clone wrote hold git work that exists nowhere else? (docs/WORKERS.md)
//
// A live instance started without --repo may still clone something into its own folder and commit there. When the instance ends
// that folder is deleted, so before it goes the worker looks for git repositories a few levels down and asks of each: are there commits
// no remote branch has, or changed tracked files? If so, or if a repository cannot be judged, the folder is KEPT (workspace.ts keepJobDir).
//
// The folder was written by the clone, so it is untrusted: git runs only inside the same sandbox and after the same checks the job's
// bundle uses (job-bundle.ts: untrustedGitDir, untrustedConfig, sandboxedGit). A repository that cannot be judged safely is kept
// WITHOUT running git in it. Links are never followed, node_modules is skipped, and the walk is bounded.

import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dropEmptyCommondir, keptWords, sandboxedGit, untrustedConfig, untrustedGitDir, type BundleGit, type KeptCheckout } from './job-bundle.ts'
import { sandboxKind } from './job-sandbox.ts'

/** How many folders down a repository may sit (the folder itself is 0). */
export const REPO_SEARCH_DEPTH = 3
/** The most entries looked at; past it the folder is kept unjudged. */
export const REPO_SEARCH_ENTRIES = 20_000
/** The most repositories judged; past it the folder is kept unjudged. */
export const REPO_SEARCH_REPOS = 8

export interface UnsavedWork {
  /** True = do not delete the folder. */
  keep: boolean
  /** One plain sentence for people, when keep is true. */
  why: string
}

const none: UnsavedWork = { keep: false, why: '' }
const lastLine = (s: string) => s.split('\n').map(l => l.trim()).filter(Boolean).slice(-1).join(' ').slice(0, 200)

/** Repositories (folders holding a `.git`) under `dir`, never following a link; `tooMuch` when the bound was hit. */
export async function findRepos(dir: string): Promise<{ repos: string[]; tooMuch: boolean; unreadable: string | null }> {
  const repos: string[] = []
  let seen = 0
  let tooMuch = false
  let unreadable: string | null = null
  const walk = async (d: string, depth: number): Promise<void> => {
    let names: import('node:fs').Dirent[]
    try { names = await readdir(d, { withFileTypes: true }) } catch (e) {
      if (depth === 0) unreadable = e instanceof Error ? e.message : String(e)
      return
    }
    if (names.some(n => n.name === '.git')) repos.push(d)
    if (depth >= REPO_SEARCH_DEPTH) return
    for (const n of names) {
      if (tooMuch) return
      if (++seen > REPO_SEARCH_ENTRIES) { tooMuch = true; return }
      // Dirent says what the entry itself is: a link is not a directory here, so it is never entered.
      if (!n.isDirectory() || n.name === '.git' || n.name === 'node_modules') continue
      await walk(join(d, n.name), depth + 1)
    }
  }
  await walk(dir, 0)
  return { repos, tooMuch, unreadable }
}

/**
 * Judge one repository. `git` is the sandboxed git (a test passes its own). Returns a reason to keep, or null when everything in it
 * is also somewhere else (every commit is on a remote branch, no tracked file changed).
 */
async function judgeRepo(repo: string, git: BundleGit, name: string): Promise<string | null> {
  const gd = join(repo, '.git')
  const l = await lstat(gd).catch(() => null)
  if (!l) return null
  // A `.git` that is a file or a link points git somewhere else: not judged, kept.
  if (!l.isDirectory()) return `${name} has a .git that is not a plain folder, so it was not looked at`
  const bad = await untrustedGitDir(gd)
  if (bad) return `${name} was not looked at (${bad})`
  await dropEmptyCommondir(gd)
  const cfg = await untrustedConfig(git, repo)
  if (cfg) return `${name} was not looked at (${cfg})`
  const g = (args: string[]) => git(args, { cwd: repo, isolate: true })
  const head = await g(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  const hasHead = head.code === 0 && /^[0-9a-f]{40,64}$/.test(head.stdout.trim())
  // Exit 1 with no output means "no such commit" (a repository with none yet); any other failure is a git that could not answer.
  if (!hasHead && !(head.code === 1 && !head.stdout.trim() && !head.stderr.trim())) return `${name} could not be read (${lastLine(head.stderr || head.stdout) || `git exit ${head.code}`})`
  const st = await g(['status', '--porcelain', '--untracked-files=no'])
  if (st.code !== 0) return `${name} could not be read (${lastLine(st.stderr || st.stdout) || `git exit ${st.code}`})`
  if (st.stdout.trim()) return `${name} has changes to tracked files that were never committed`
  const refs = await g(['for-each-ref', '--count=1', '--format=%(refname)'])
  if (refs.code !== 0) return `${name} could not be read (${lastLine(refs.stderr) || `git exit ${refs.code}`})`
  if (!hasHead && !refs.stdout.trim()) return null
  // Every ref, so a stash counts too.
  const cnt = await g(['rev-list', '--count', ...(hasHead ? ['HEAD'] : []), '--all', '--not', '--remotes'])
  if (cnt.code !== 0 || !/^\d+$/.test(cnt.stdout.trim())) return `${name} could not be read (${lastLine(cnt.stderr || cnt.stdout) || `git exit ${cnt.code}`})`
  const n = Number(cnt.stdout.trim())
  return n > 0 ? `${name} has ${n} commit${n === 1 ? '' : 's'} that no remote branch has` : null
}

/**
 * Look for git work in `dir` that would be lost by deleting it. Never throws: whatever cannot be judged counts as work to keep.
 * `git` (tests) replaces the sandboxed one; without it, a computer with no sandbox keeps any folder that holds a repository.
 */
export async function findUnsavedWork(dir: string, o: { readDeny?: string[]; git?: BundleGit } = {}): Promise<UnsavedWork> {
  try {
    const { repos, tooMuch, unreadable } = await findRepos(dir)
    if (unreadable) return { keep: true, why: `its folder could not be read (${unreadable.slice(0, 120)})` }
    if (tooMuch) return { keep: true, why: 'its folder is too large to look through for git work' }
    if (!repos.length) return none
    if (repos.length > REPO_SEARCH_REPOS) return { keep: true, why: `it holds ${repos.length} git repositories, too many to look through` }
    if (!o.git && !sandboxKind()) return { keep: true, why: 'it holds a git repository and this computer has no sandbox to look at it in' }
    const reasons: string[] = []
    for (const repo of repos) {
      const name = repo === dir ? 'the folder itself' : repo.slice(dir.length + 1)
      let out = ''
      try {
        let git = o.git
        if (!git) {
          out = await mkdtemp(join(tmpdir(), 'syai-scan-'))
          git = sandboxedGit({ jobDir: repo, outDir: out, readDeny: o.readDeny ?? [] })
        }
        const why = await judgeRepo(repo, git, name)
        if (why) reasons.push(why)
      } catch (e) {
        reasons.push(`${name} could not be looked at (${(e instanceof Error ? e.message : String(e)).slice(0, 120)})`)
      } finally { if (out) await rm(out, { recursive: true, force: true }).catch(() => {}) }
    }
    return reasons.length ? { keep: true, why: reasons.slice(0, 3).join('; ') } : none
  } catch (e) {
    return { keep: true, why: `it could not be looked through (${(e instanceof Error ? e.message : String(e)).slice(0, 120)})` }
  }
}

/** What the instance's end says when its folder held git work: what was found, and where the folder is (or that it could not be kept). */
export function unsavedWorkWords(why: string, kept: KeptCheckout | null): string {
  return `The instance's folder held git work that exists nowhere else (${why.slice(0, 250)}). ${keptWords(kept).replace('The checkout was kept', 'The folder was kept').replace('The checkout could not be kept, so the commits are lost.', 'The folder could not be kept, so that work may be lost.')}`
}
