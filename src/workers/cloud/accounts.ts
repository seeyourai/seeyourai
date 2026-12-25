// The Claude cloud accounts the owner added (the Computers page, or `seeyourai worker cloud add`), in <auth>/cloud-accounts.json, readable by this user
// only. An account is a computer named `cloud.<name>`; it has one routine (Claude's "scheduled task" with an API trigger) for each
// repo the owner switched on. The routine's token is in this file and nowhere else: not in a job record, a log or a route's answer.
// Agents run as the same user, so one could read the file; a stolen token can only start that routine.

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { apiHeaders } from '../../lib/core/github.ts'
import { CLOUD_PREFIX, setCloudLabels } from '../../lib/core/local-worker.ts'
import { withMachineLock } from '../../lib/core/machine-lock.ts'
import { sureSecretKinds } from '../../lib/core/mask-secrets.ts'
import { normalizeRepoUrl } from '../trusted-repos.ts'

import { CLOUD_LABEL_MAX, CLOUD_LIMIT_MAX, CLOUD_UNREADABLE_HELP, repoName } from './view.ts'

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
  /** The owner switched it off: no new jobs there. Those that run go on. */
  off?: true
  addedAt: number
}
export interface CloudAccount { name: string; /** What the owner calls it: the email of its plan, or any words. */ label?: string; maxAtOnce: number; /** The owner switched it off: none of its jobs starts. */ off?: true; routines: CloudRoutine[]; /** Repos whose entry cannot be used. */ unusableRepos?: string[] }
/** A routine as it is shown: never its token. */
export type CloudAccountView = Omit<CloudAccount, 'routines'> & { routines: Omit<CloudRoutine, 'token'>[] }

export const cloudWorkerName = (account: string): string => `${CLOUD_PREFIX}${account}`
/** The email of its plan, when the owner gave it as the label; null when the label is something else. */
export const planEmail = (a: Pick<CloudAccount, 'label'>): string | null => {
  const email = a.label?.trim().toLowerCase() ?? ''
  return /^[^\s@]+@[^\s@]+$/.test(email) ? email : null
}

const file = (authFolder: string) => join(authFolder, 'cloud-accounts.json')

const routineOk = (r: unknown): r is CloudRoutine => {
  const x = r as Partial<CloudRoutine> | null
  return !!x && typeof x.repo === 'string' && normalizeRepoUrl(x.repo) === x.repo && typeof x.address === 'string' && typeof x.token === 'string'
}

/** A label as it is kept: one line, no odd characters; null when it cannot be one. A token pasted into the wrong box is not kept. */
const labelOf = (raw: string): string | null => {
  const t = raw.replace(/\s+/g, ' ').trim()
  return t.length > CLOUD_LABEL_MAX || /[\p{Cc}\p{Cf}]/u.test(t) || sureSecretKinds(t).length ? null : t
}
const LABEL_PROBLEM = `the email or label is one line of at most ${CLOUD_LABEL_MAX} characters, and never a token`

/** The labels of these accounts by worker name, as computerLabel takes them. */
export const cloudLabelsOf = (accounts: readonly CloudAccount[]): Record<string, string> => Object.fromEntries(accounts.map(a => [cloudWorkerName(a.name), a.label ?? a.name]))

/** What the file holds, as it is: a change writes back what it does not understand. */
type Kept = Record<string, unknown> & { accounts: unknown[] }
type KeptAccount = Record<string, unknown> & { name: string; routines: unknown[] }

const accountOk = (a: unknown): a is KeptAccount => {
  const x = a as Partial<KeptAccount> | null
  return !!x && typeof x.name === 'string' && CLOUD_NAME_RE.test(x.name) && Array.isArray(x.routines)
}
const repoOf = (r: unknown): string | null => {
  const repo = (r as { repo?: unknown } | null)?.repo
  return typeof repo === 'string' ? normalizeRepoUrl(repo) : null
}
/** A routine entry that cannot be used, by its repo when that much can be told. */
const unusableRepo = (r: unknown): string => {
  const repo = repoOf(r)
  return repo?.startsWith('https://github.com/') && !sureSecretKinds(repo).length ? repoName(repo) : 'an entry with no usable repo'
}

function accountOf(a: KeptAccount): CloudAccount {
  const most = a.maxAtOnce
  const maxAtOnce = typeof most === 'number' && Number.isInteger(most) && most > 0 ? Math.min(CLOUD_LIMIT_MAX, most) : CLOUD_MAX_AT_ONCE
  const label = typeof a.label === 'string' ? labelOf(a.label) : null
  const bad = a.routines.filter(r => !routineOk(r))
  return { name: a.name, ...(label ? { label } : {}), maxAtOnce, ...(a.off === true ? { off: true as const } : {}), routines: a.routines.filter(routineOk), ...(bad.length ? { unusableRepos: bad.map(unusableRepo) } : {}) }
}
const accountsOf = (k: Kept): CloudAccount[] => k.accounts.filter(accountOk).map(accountOf)

/** null: the file is there, and cannot be read or is no list of accounts. Only a missing file means there are none. */
async function readKept(authFolder: string): Promise<Kept | null> {
  let raw: string
  try { raw = await readFile(file(authFolder), 'utf8') }
  catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { accounts: [] } : null }
  try {
    const v = JSON.parse(raw) as Partial<Kept> | null
    return v && Array.isArray(v.accounts) ? v as Kept : null
  } catch { return null }
}

/** The accounts, and in words the entries that are none. */
export interface CloudFile { accounts: CloudAccount[]; unusable: string[] }

/** null: it cannot be read (the labels stay as they were). From then on computerLabel calls the accounts by their labels. */
export async function readCloudFile(authFolder: string): Promise<CloudFile | null> {
  const kept = await readKept(authFolder)
  if (!kept) return null
  const accounts = accountsOf(kept)
  setCloudLabels(cloudLabelsOf(accounts))
  const unusable = kept.accounts.filter(a => !accountOk(a)).map(a => {
    const name = (a as { name?: unknown } | null)?.name
    return typeof name === 'string' && CLOUD_NAME_RE.test(name) ? `the account ${name}` : 'an account entry with no usable name'
  })
  return { accounts, unusable }
}

/** Every account; [] when there is no file, null when it cannot be read: then no job of one is ended or started. */
export async function loadCloudAccounts(authFolder: string): Promise<CloudAccount[] | null> {
  return (await readCloudFile(authFolder))?.accounts ?? null
}

/** Why a change, or a new job, is refused while the file cannot be read. */
export const CLOUD_REFUSAL = `cloud-accounts.json cannot be read, so the list of Claude cloud accounts is not known. ${CLOUD_UNREADABLE_HELP}`

class Unreadable extends Error {}
const refusedUnreadable = (e: unknown): { ok: false; error: string; status: 409 } => {
  if (e instanceof Unreadable) return { ok: false, error: CLOUD_REFUSAL, status: 409 }
  throw e
}

const save = async (authFolder: string, kept: Kept) => {
  await mkdir(authFolder, { recursive: true, mode: 0o700 })
  await writeFileAtomic(file(authFolder), `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 })
}

/** Read the file, change it and write it, one change at a time over every process (the dashboard and a terminal). `change` answers what is given back; null: nothing is written. Throws Unreadable. */
const changeAccounts = <T>(authFolder: string, change: (kept: Kept) => { answer: T } | null): Promise<T | null> =>
  withMachineLock(join(authFolder, 'cloud-accounts.lock'), async () => {
    const kept = await readKept(authFolder)
    if (!kept) throw new Unreadable()
    const r = change(kept)
    if (!r) return null
    await save(authFolder, kept)
    setCloudLabels(cloudLabelsOf(accountsOf(kept)))
    return r.answer
  })

export const viewOfCloudAccount = (a: CloudAccount): CloudAccountView => ({ name: a.name, ...(a.label ? { label: a.label } : {}), maxAtOnce: a.maxAtOnce, ...(a.off ? { off: true as const } : {}), routines: a.routines.map(({ token: _t, ...r }) => r) })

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

/** Is this refused only because a session could push to the default branch, which the owner may accept? */
export const needsBranchYes = (c: RepoCheck, mainNotProtected: boolean): boolean => c.private === true && c.protected !== true && !mainNotProtected

/** Why a repo may not be used; null when it may. */
export function repoRefusal(c: RepoCheck, mainNotProtected: boolean, /** How the owner accepts it, where they are. */ acceptBy = 'pass --main-not-protected to accept that'): string | null {
  if (c.private === null) return 'it could not be told whether the repo is private (is it on GitHub, and can your GitHub sign-in read it?)'
  if (!c.private) return 'the repo is public: a cloud session pushes before anything is checked, so only private repos are taken'
  if (c.protected !== true && !mainNotProtected) return `${c.protected === false ? 'its default branch is not protected' : 'it could not be told whether its default branch is protected'}: a cloud session could push to it. Protect it, or ${acceptBy}`
  return null
}

export interface AddRoutine { account: string; /** The email of its plan, or any words; left out: as it was. */ label?: string; repo: string; address: string; token: string; model?: string; mainNotProtected?: boolean }
/** `acceptable`: refused only for its default branch, which the owner may accept (mainNotProtected). */
export type AddResult = { ok: true; account: CloudAccountView } | { ok: false; error: string; acceptable?: true }

const holdsToken = (label: string, routines: unknown[]): boolean => routines.filter(routineOk).some(r => !!r.token && label.includes(r.token))

/** Add the routine of one repo to an account, or replace it: what `worker cloud add` and the Computers page both call. The repo is asked about first; nothing is written when it is refused. No refusal repeats what was typed. */
export async function addCloudRoutine(authFolder: string, a: AddRoutine, o: { githubToken: string | null; fetch: CloudFetch; now: number; hosts?: readonly string[]; acceptBy?: string }): Promise<AddResult> {
  if (!CLOUD_NAME_RE.test(a.account)) return { ok: false, error: 'the account name is lowercase letters, digits and dashes, at most 30 (for example main)' }
  const label = a.label === undefined ? undefined : labelOf(a.label)
  if (label === null) return { ok: false, error: LABEL_PROBLEM }
  const repo = normalizeRepoUrl(a.repo)
  if (!repo?.startsWith('https://github.com/')) return { ok: false, error: 'the repo must be a GitHub repo URL (https://github.com/<owner>/<repo>)' }
  const bad = routineAddressProblem(a.address, o.hosts)
  if (bad) return { ok: false, error: bad }
  if (!a.token || /\s|^https?:/i.test(a.token) || a.token.length > 500) return { ok: false, error: 'that is not a token: copy it again, in one piece, from the API trigger (not the Fire URL)' }
  // A token in no known format, pasted into another box too: it would be shown, or logged, as that.
  if (a.token.toLowerCase().startsWith(a.account)) return { ok: false, error: 'the short name is how the token starts: choose another name' }
  if (label?.includes(a.token)) return { ok: false, error: LABEL_PROBLEM }
  if (a.model !== undefined && (!/^[A-Za-z0-9._-]{1,80}$/.test(a.model) || a.model.includes(a.token) || sureSecretKinds(a.model).length > 0)) return { ok: false, error: 'that is not a model name' }
  const about = await checkCloudRepo(repo, { token: o.githubToken, fetch: o.fetch })
  const refused = repoRefusal(about, !!a.mainNotProtected, o.acceptBy)
  if (refused) return { ok: false, error: refused, ...(needsBranchYes(about, !!a.mainNotProtected) ? { acceptable: true as const } : {}) }
  const routine: CloudRoutine = { repo, address: a.address, token: a.token, ...(a.model ? { model: a.model } : {}), ...(a.mainNotProtected ? { mainNotProtected: true as const } : {}), addedAt: o.now }
  let problem: string | null = null
  try {
    const account = await changeAccounts(authFolder, kept => {
      let acc = kept.accounts.filter(accountOk).find(x => x.name === a.account)
      if (!acc) {
        if (kept.accounts.some(x => (x as { name?: unknown } | null)?.name === a.account)) { problem = `the account ${a.account} is in cloud-accounts.json but cannot be used: mend or take out that entry first`; return null }
        kept.accounts.push(acc = { name: a.account, maxAtOnce: CLOUD_MAX_AT_ONCE, routines: [] })
      }
      if (label && holdsToken(label, acc.routines)) { problem = LABEL_PROBLEM; return null }
      if (label) acc.label = label
      // Added again (a new token, say): a repo the owner switched off stays off.
      const off = acc.routines.some(r => repoOf(r) === repo && !!(r as CloudRoutine).off)
      acc.routines = [...acc.routines.filter(r => repoOf(r) !== repo), { ...routine, ...(off ? { off: true as const } : {}) }]
      return { answer: viewOfCloudAccount(accountOf(acc)) }
    })
    return account ? { ok: true, account } : { ok: false, error: problem! }
  } catch (e) { return { ok: false, error: refusedUnreadable(e).error } }
}

export type CloudChange = { /** 0 switches it off and keeps the number it had. */ maxAtOnce: number } | { takesJobs: boolean } | { /** '' takes it away. */ label: string } | { repo: string; on: boolean }

/** One change by the owner to an account that is there. */
export async function changeCloudAccount(authFolder: string, name: string, c: CloudChange): Promise<{ ok: true; account: CloudAccountView } | { ok: false; error: string; status: 400 | 404 | 409 }> {
  if ('maxAtOnce' in c && !(Number.isInteger(c.maxAtOnce) && c.maxAtOnce >= 0 && c.maxAtOnce <= CLOUD_LIMIT_MAX)) return { ok: false, error: `the most at once is a whole number from 0 (off) to ${CLOUD_LIMIT_MAX}`, status: 400 }
  const label = 'label' in c ? labelOf(c.label) : undefined
  if (label === null) return { ok: false, error: LABEL_PROBLEM, status: 400 }
  const repo = 'repo' in c ? normalizeRepoUrl(c.repo) : null
  let refused: { error: string; status: 400 | 404 } = { error: `no Claude cloud account is called '${name.slice(0, 30)}'`, status: 404 }
  try {
    const account = await changeAccounts(authFolder, kept => {
      const acc = kept.accounts.filter(accountOk).find(a => a.name === name)
      if (!acc) return null
      if ('takesJobs' in c || ('maxAtOnce' in c && c.maxAtOnce === 0)) {
        if ('takesJobs' in c && c.takesJobs) delete acc.off
        else acc.off = true
      } else if ('maxAtOnce' in c) acc.maxAtOnce = c.maxAtOnce
      else if ('label' in c) {
        if (label && holdsToken(label, acc.routines)) { refused = { error: LABEL_PROBLEM, status: 400 }; return null }
        if (label) acc.label = label
        else delete acc.label
      } else {
        const r = acc.routines.filter(routineOk).find(x => x.repo === repo)
        if (!r) { refused = { error: 'that repo is not set up on this account', status: 404 }; return null }
        if (c.on) delete r.off
        else r.off = true
      }
      return { answer: viewOfCloudAccount(accountOf(acc)) }
    })
    return account ? { ok: true, account } : { ok: false, ...refused }
  } catch (e) { return refusedUnreadable(e) }
}

/** Takes away every entry of that name, one that cannot be used too. */
export async function removeCloudAccount(authFolder: string, name: string): Promise<{ ok: true } | { ok: false; error: string; status: 404 | 409 }> {
  const named = (a: unknown) => (a as { name?: unknown } | null)?.name === name
  try {
    const removed = await changeAccounts(authFolder, kept => {
      if (!CLOUD_NAME_RE.test(name) || !kept.accounts.some(named)) return null
      kept.accounts = kept.accounts.filter(a => !named(a))
      return { answer: true }
    })
    return removed ? { ok: true } : { ok: false, error: `no Claude cloud account is called '${name.slice(0, 30)}'`, status: 404 }
  } catch (e) { return refusedUnreadable(e) }
}

/** What a job asked for, as far as a cloud session cannot give it. */
export interface CloudAsk {
  repo?: string; harness?: string; /** A model, or a tier's model, the caller asked for by name. */ model?: string; tierModel?: string
  setup: boolean; web: boolean; hosts: boolean; withMain: boolean; memory: boolean; apiKey: boolean; outside: boolean; helper: boolean; goesOn: boolean
  /** The owner asked: a refusal may name the account's repos. An agent is not told them. */ owner?: boolean
}

/** May a job like this run on this account? Else why not, when the job is made. */
export function cloudStartCheck(account: CloudAccount, a: CloudAsk): { ok: true; routine: CloudRoutine } | { ok: false; error: string } {
  const no = (what: string) => ({ ok: false as const, error: `a Claude cloud job ${what}. No job was started` })
  // Only the spellings git reads with the owner's GitHub sign-in: never plain http.
  const repo = a.repo && /^(?:https:\/\/github\.com\/|git@github\.com:)/i.test(a.repo.trim()) ? normalizeRepoUrl(a.repo) : null
  const routine = account.routines.find(r => r.repo === repo)
  if (!routine) return no(`needs --repo with a repo switched on for this account, spelled https://github.com/... or git@github.com:... (${!account.routines.length ? 'none yet: seeyourai worker cloud add' : a.owner ? account.routines.filter(r => !r.off).map(r => r.repo).join(', ') || 'all are switched off' : 'the owner sees which on the Computers page'})`)
  if (routine.off) return no('cannot run for this repo now: the owner switched it off for this account (on the account\'s page, under Computers)')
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
