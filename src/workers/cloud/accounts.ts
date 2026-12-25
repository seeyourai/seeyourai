// The Claude cloud accounts the owner added (`seeyourai worker cloud add`), in <auth>/cloud-accounts.json, readable by this user
// only. An account is a computer named `cloud.<name>`; it has one routine (Claude's "scheduled task" with an API trigger) for each
// repo the owner switched on. The routine's token is in this file and nowhere else: not in a job record, a log or a route's answer.
// Agents run as the same user, so one could read the file; a stolen token can only start that routine.

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { apiHeaders } from '../../lib/core/github.ts'
import { CLOUD_PREFIX } from '../../lib/core/local-worker.ts'
import { normalizeRepoUrl } from '../trusted-repos.ts'

/** The most jobs at once on one account, unless the file says another number. */
export const CLOUD_MAX_AT_ONCE = 5
export const CLOUD_NAME_RE = /^[a-z0-9][a-z0-9-]{0,29}$/
const ROUTINE_HOSTS = ['api.anthropic.com']

export interface CloudRoutine {
  /** As normalizeRepoUrl writes it: https://github.com/<owner>/<repo>. */
  repo: string
  /** The routine's API trigger. */
  address: string
  token: string
  /** The model the routine was set up with. The API cannot choose one. */
  model?: string
  /** The owner passed --main-not-protected: a session could push to the default branch. */
  mainNotProtected?: true
  addedAt: number
}
export interface CloudAccount { name: string; maxAtOnce: number; routines: CloudRoutine[] }
/** A routine as it is shown: never its token. */
export type CloudAccountView = Omit<CloudAccount, 'routines'> & { routines: Omit<CloudRoutine, 'token'>[] }

export const cloudWorkerName = (account: string): string => `${CLOUD_PREFIX}${account}`

const file = (authFolder: string) => join(authFolder, 'cloud-accounts.json')

const routineOk = (r: unknown): r is CloudRoutine => {
  const x = r as Partial<CloudRoutine> | null
  return !!x && typeof x.repo === 'string' && normalizeRepoUrl(x.repo) === x.repo && typeof x.address === 'string' && typeof x.token === 'string'
}

/** Every account, [] when there is no file or it cannot be read. */
export async function loadCloudAccounts(authFolder: string): Promise<CloudAccount[]> {
  const raw = await readFile(file(authFolder), 'utf8').catch(() => null)
  if (raw === null) return []
  try {
    const list = (JSON.parse(raw) as { accounts?: unknown }).accounts
    if (!Array.isArray(list)) return []
    return list.flatMap(a => {
      if (!a || typeof a.name !== 'string' || !CLOUD_NAME_RE.test(a.name) || !Array.isArray(a.routines)) return []
      const maxAtOnce = Number.isInteger(a.maxAtOnce) && a.maxAtOnce > 0 ? Math.min(20, a.maxAtOnce) : CLOUD_MAX_AT_ONCE
      return [{ name: a.name, maxAtOnce, routines: a.routines.filter(routineOk) }]
    })
  } catch { return [] }
}

const save = async (authFolder: string, accounts: CloudAccount[]) => {
  await mkdir(authFolder, { recursive: true, mode: 0o700 })
  await writeFileAtomic(file(authFolder), `${JSON.stringify({ accounts }, null, 2)}\n`, { mode: 0o600 })
}

export const viewOfCloudAccount = (a: CloudAccount): CloudAccountView => ({ name: a.name, maxAtOnce: a.maxAtOnce, routines: a.routines.map(({ token: _t, ...r }) => r) })

/** Why an address cannot be a routine's; null when it can. The token is sent there, so only Anthropic's own host is taken. */
export function routineAddressProblem(address: string, hosts: readonly string[] = ROUTINE_HOSTS): string | null {
  let u: URL
  try { u = new URL(address) } catch { return 'the address is not a URL' }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) return 'the address must be a plain https URL'
  if (!hosts.includes(u.hostname)) return `the address must be on ${hosts.join(' or ')}`
  if (!/^\/v1\/claude_code\/routines\/[A-Za-z0-9_-]{1,100}\/fire$/.test(u.pathname)) return 'the address must end in /v1/claude_code/routines/<id>/fire, as the API trigger shows it'
  return null
}

export interface RepoCheck { private: boolean | null; protected: boolean | null }
export type CloudFetch = (url: string, init?: RequestInit) => Promise<Response>

/** What GitHub says of a repo now. null: it could not be told. */
export async function checkCloudRepo(repo: string, o: { token: string | null; fetch: CloudFetch }): Promise<RepoCheck> {
  const m = /^https:\/\/github\.com\/([a-z0-9._~-]+)\/([a-z0-9._~-]+)$/.exec(repo)
  if (!m) return { private: null, protected: null }
  const get = async (path: string): Promise<Record<string, unknown> | null> => {
    try {
      const r = await o.fetch(`https://api.github.com/repos/${m[1]}/${m[2]}${path}`, { headers: apiHeaders(o.token, 'application/vnd.github+json'), redirect: 'error', signal: AbortSignal.timeout(20_000) })
      return r.ok ? (await r.json()) as Record<string, unknown> : null
    } catch { return null }
  }
  const info = await get('')
  if (!info || typeof info.private !== 'boolean') return { private: null, protected: null }
  const branch = typeof info.default_branch === 'string' ? await get(`/branches/${encodeURIComponent(info.default_branch)}`) : null
  return { private: info.private, protected: branch && typeof branch.protected === 'boolean' ? branch.protected : null }
}

/** Why a repo may not be used; null when it may. */
export function repoRefusal(c: RepoCheck, mainNotProtected: boolean): string | null {
  if (c.private === null) return 'it could not be told whether the repo is private (is it on GitHub, and can your GitHub sign-in read it?)'
  if (!c.private) return 'the repo is public: a cloud session pushes before anything is checked, so only private repos are taken'
  if (c.protected !== true && !mainNotProtected) return `${c.protected === false ? 'its default branch is not protected' : 'it could not be told whether its default branch is protected'}: a cloud session could push to it. Protect it, or pass --main-not-protected to accept that`
  return null
}

export interface AddRoutine { account: string; repo: string; address: string; token: string; model?: string; mainNotProtected?: boolean }

/** Add the routine of one repo to an account, or replace it. The repo is asked about first; nothing is written when it is refused. */
export async function addCloudRoutine(authFolder: string, a: AddRoutine, o: { githubToken: string | null; fetch: CloudFetch; now: number; hosts?: readonly string[] }): Promise<{ ok: true; account: CloudAccountView } | { ok: false; error: string }> {
  if (!CLOUD_NAME_RE.test(a.account)) return { ok: false, error: 'the account name is lowercase letters, digits and dashes, at most 30 (for example main)' }
  const repo = normalizeRepoUrl(a.repo)
  if (!repo?.startsWith('https://github.com/')) return { ok: false, error: 'the repo must be a GitHub repo URL (https://github.com/<owner>/<repo>)' }
  const bad = routineAddressProblem(a.address, o.hosts)
  if (bad) return { ok: false, error: bad }
  if (!a.token || /\s/.test(a.token) || a.token.length > 500) return { ok: false, error: 'that is not a token' }
  if (a.model !== undefined && !/^[A-Za-z0-9._-]{1,80}$/.test(a.model)) return { ok: false, error: 'that is not a model name' }
  const refused = repoRefusal(await checkCloudRepo(repo, { token: o.githubToken, fetch: o.fetch }), !!a.mainNotProtected)
  if (refused) return { ok: false, error: refused }
  const accounts = await loadCloudAccounts(authFolder)
  let acc = accounts.find(x => x.name === a.account)
  if (!acc) accounts.push(acc = { name: a.account, maxAtOnce: CLOUD_MAX_AT_ONCE, routines: [] })
  const routine: CloudRoutine = { repo, address: a.address, token: a.token, ...(a.model ? { model: a.model } : {}), ...(a.mainNotProtected ? { mainNotProtected: true as const } : {}), addedAt: o.now }
  acc.routines = [...acc.routines.filter(r => r.repo !== repo), routine]
  await save(authFolder, accounts)
  return { ok: true, account: viewOfCloudAccount(acc) }
}

export async function removeCloudAccount(authFolder: string, name: string): Promise<boolean> {
  const accounts = await loadCloudAccounts(authFolder)
  const left = accounts.filter(a => a.name !== name)
  if (left.length === accounts.length) return false
  await save(authFolder, left)
  return true
}

/** What a job asked for, as far as a cloud session cannot give it. */
export interface CloudAsk {
  repo?: string; harness?: string; /** A model, or a tier's model, the caller asked for by name. */ model?: string; tierModel?: string
  setup: boolean; web: boolean; hosts: boolean; withMain: boolean; memory: boolean; apiKey: boolean; outside: boolean; helper: boolean; goesOn: boolean
}

/** May a job like this run on this account? Else why not, when the job is made. */
export function cloudStartCheck(account: CloudAccount, a: CloudAsk): { ok: true; routine: CloudRoutine } | { ok: false; error: string } {
  const no = (what: string) => ({ ok: false as const, error: `a Claude cloud job ${what}. No job was started` })
  // Only the spellings git reads with the owner's GitHub sign-in: never plain http.
  const repo = a.repo && /^(?:https:\/\/github\.com\/|git@github\.com:)/i.test(a.repo.trim()) ? normalizeRepoUrl(a.repo) : null
  const routine = account.routines.find(r => r.repo === repo)
  if (!routine) return no(`needs --repo with a repo switched on for this account, spelled https://github.com/... or git@github.com:... (${account.routines.map(r => r.repo).join(', ') || 'none yet: seeyourai worker cloud add'})`)
  if (a.harness && a.harness !== 'claude') return no('runs Claude Code only')
  const model = a.model ?? a.tierModel
  if (model && model !== routine.model) return no(`runs the model its routine was set up with${routine.model ? ` (${routine.model})` : ''}: leave out --model and --tier`)
  if (a.setup) return no('takes no setup command')
  if (a.web) return no('takes no --web')
  if (a.hosts) return no('takes no --allow-host: its network is set on claude.ai')
  if (a.withMain) return no('takes no --with-main')
  if (a.memory) return no('cannot carry notes yet (--memory): put what it needs in the task')
  if (a.apiKey) return no('runs on the account\'s plan, never on an API key')
  if (a.outside) return no('is not given input from outside the owner')
  if (a.helper) return no('cannot be a reviewer')
  if (a.goesOn) return no('cannot go on from another job yet')
  return { ok: true, routine }
}
