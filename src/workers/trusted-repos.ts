// The install-wide list of repos trusted to install: a repo on it may run its own setup command (its
// `.seeyourai/job.json`) before a job starts. Empty until the owner adds to it from a signed-in session;
// any agent may read it. Modelled on the allowed-hosts list (allow-hosts.ts).

import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

/** Most repos on the list. */
export const MAX_TRUSTED_REPOS = 100

/**
 * One name for a repo however it is written: `https://github.com/Owner/Repo.git`, `git@github.com:owner/repo`,
 * `ssh://git@github.com/owner/repo/` all become `https://github.com/owner/repo` (the form kept on the list). The host is lowercased; for github.com
 * the owner and repo are too (GitHub ignores case); elsewhere the path keeps its case. Null when it is not a
 * repo URL (no host or path, a local path, `file://`, a port or credentials in the URL, `.`/`..` segments).
 */
export function normalizeRepoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s || s.length > 300 || /[\s\\?#]/.test(s)) return null
  let host: string, path: string
  const scp = /^([A-Za-z0-9._-]+)@([A-Za-z0-9.-]+):(?!\/)(.+)$/.exec(s) // git@host:owner/repo
  if (scp) { host = scp[2]!; path = scp[3]! }
  else {
    const m = /^(https?|ssh|git\+ssh):\/\/(?:([A-Za-z0-9._-]+)@)?([A-Za-z0-9.-]+)\/(.+)$/i.exec(s)
    if (!m) return null
    // A password or token in the URL is never stored; a user name is only the ssh login.
    if (/^https?$/i.test(m[1]!) && m[2]) return null
    host = m[3]!; path = m[4]!
  }
  host = host.toLowerCase()
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(host)) return null
  path = path.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '')
  const parts = path.split('/')
  if (parts.length < 2 || parts.some(p => p === '' || p === '.' || p === '..' || !/^[A-Za-z0-9._~-]+$/.test(p))) return null
  if (host === 'github.com') {
    if (parts.length !== 2) return null
    return `https://${host}/${parts.join('/').toLowerCase()}`
  }
  return `https://${host}/${parts.join('/')}`
}

/** The host a repo URL names, whichever way it is written: a plain host name only, else null (a local path has none). */
export function repoHost(url: string): string | null {
  let host: string
  try { host = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? new URL(url).hostname : url.replace(/^[^@]*@/, '').replace(/:.*$/, '') } catch { return null }
  return /^[a-z0-9][a-z0-9.-]*$/i.test(host) ? host.toLowerCase() : null
}

/** A list of repo URLs in any spelling: normalised, de-duplicated. */
export function validateTrustedRepos(raw: unknown): { ok: true; repos: string[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, repos: [] }
  if (!Array.isArray(raw)) return { ok: false, error: 'repos must be a list of repo URLs' }
  const repos: string[] = []
  for (const r of raw) {
    const n = normalizeRepoUrl(r)
    if (!n) return { ok: false, error: `not a repo URL: ${JSON.stringify(String(r).slice(0, 80))} (an https or ssh URL like https://github.com/owner/repo: no credentials, port, query or local path)` }
    if (!repos.includes(n)) repos.push(n)
  }
  if (repos.length > MAX_TRUSTED_REPOS) return { ok: false, error: `at most ${MAX_TRUSTED_REPOS} trusted repos` }
  return { ok: true, repos }
}

/** Is this repo URL (any spelling) on the list? */
export function isTrustedRepo(list: readonly string[], url: string): boolean {
  const n = normalizeRepoUrl(url)
  return n !== null && list.includes(n)
}

const reposFile = (home: string) => join(home, 'job-trusted-repos.json')

export async function loadTrustedRepos(home: string): Promise<string[]> {
  const raw = await readFile(reposFile(home), 'utf8').catch(() => null)
  if (raw === null) return []
  try {
    const v = validateTrustedRepos((JSON.parse(raw) as { repos?: unknown }).repos ?? [])
    return v.ok ? v.repos : []
  } catch { return [] }
}

export async function saveTrustedRepos(home: string, repos: readonly string[]): Promise<void> {
  await writeFileAtomic(reposFile(home), `${JSON.stringify({ repos }, null, 2)}\n`, { mode: 0o600 })
}
