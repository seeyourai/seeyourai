// The Claude accounts of this computer: a short list the owner keeps by hand (<home>/claude-accounts.json), one of them the
// primary. Claude Code keeps one account per configuration folder (CLAUDE_CONFIG_DIR: its own settings, history and sign-in), so
// an account here is a name and a folder, nothing else. No credential is read, copied or stored, and nothing here ever
// switches by itself: only setPrimaryAccount does, and only the owner's routes call it.
//
// The FIRST account is the sign-in this computer already has. It has no folder of its own here: jobs on it run exactly as
// they did before there was a list. An added one has <home>/claude-accounts/<id>.

import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'

export const FIRST_ACCOUNT = 'first'
const FIRST_NAME = 'main'
/** A few, not a pool: the owner signs each one in by hand. */
export const MAX_CLAUDE_ACCOUNTS = 4
export const CLAUDE_ACCOUNT_ID_RE = /^(?:first|a-[0-9a-f]{8})$/
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,23}$/

export interface ClaudeAccount {
  id: string
  name: string
  /** Its configuration folder; null = the first account, wherever this computer's Claude Code already keeps it. */
  dir: string | null
  primary: boolean
}

/** A refusal in words for the owner. */
export class ClaudeAccountError extends Error {}

interface Stored { v: 1; first: string; primary: string; added: { id: string; name: string }[] }

const listFile = (home: string): string => join(home, 'claude-accounts.json')
/** Every added account's folder is in here. */
export const claudeAccountsRoot = (home: string): string => join(realHome(home), 'claude-accounts')

/** Claude Code names its macOS keychain entry after the folder's path as given, so the path is always written the same way. */
function realHome(home: string): string {
  try { return realpathSync(home) } catch { return home }
}

/** A name for an account, trimmed, or why it cannot be one. */
export function checkAccountName(v: unknown, taken: readonly string[] = []): { name: string } | { error: string } {
  const name = typeof v === 'string' ? v.trim() : ''
  if (!NAME_RE.test(name)) return { error: 'give the account a short name: up to 24 letters, digits, spaces, dashes or underscores, starting with a letter or digit' }
  if (taken.some(t => t.toLowerCase() === name.toLowerCase())) return { error: `there is already an account called ${name}` }
  return { name }
}

/** The list as stored. No file = the first account alone. A file that cannot be read is an error, never "the first account": work would then run on an account the owner did not choose. */
function load(home: string): Stored {
  let text: string
  try { text = readFileSync(listFile(home), 'utf8') } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { v: 1, first: FIRST_NAME, primary: FIRST_ACCOUNT, added: [] }
    throw new ClaudeAccountError('the list of Claude accounts on this computer could not be read')
  }
  const damaged = () => new ClaudeAccountError(`the list of Claude accounts on this computer is damaged (${listFile(home)})`)
  let raw: Partial<Stored> | null
  try { raw = JSON.parse(text) as Partial<Stored> | null } catch { throw damaged() }
  if (!raw || raw.v !== 1 || typeof raw.first !== 'string' || !NAME_RE.test(raw.first) || !Array.isArray(raw.added) || raw.added.length >= MAX_CLAUDE_ACCOUNTS) throw damaged()
  const added: Stored['added'] = []
  for (const a of raw.added as unknown[]) {
    const { id, name } = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>
    if (typeof id !== 'string' || id === FIRST_ACCOUNT || !CLAUDE_ACCOUNT_ID_RE.test(id) || typeof name !== 'string' || !NAME_RE.test(name) || added.some(x => x.id === id)) throw damaged()
    added.push({ id, name })
  }
  if (raw.primary !== FIRST_ACCOUNT && !added.some(a => a.id === raw.primary)) throw damaged()
  return { v: 1, first: raw.first, primary: raw.primary!, added }
}

const save = (home: string, s: Stored): void => writeFileAtomicSync(listFile(home), `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 })

/** Every account, the first one first. Throws ClaudeAccountError when the list cannot be read. */
export function claudeAccounts(home: string): ClaudeAccount[] {
  const s = load(home)
  return [
    { id: FIRST_ACCOUNT, name: s.first, dir: null, primary: s.primary === FIRST_ACCOUNT },
    ...s.added.map(a => ({ id: a.id, name: a.name, dir: join(claudeAccountsRoot(home), a.id), primary: s.primary === a.id })),
  ]
}

/** The account new work on this computer uses. Read it once, when the work starts: what runs stays where it started. */
export const primaryAccount = (home: string): ClaudeAccount => claudeAccounts(home).find(a => a.primary)!

/** Is an added account's folder there, and really a folder of ours (not a link to somewhere else)? Throws when not. */
export function checkAccountFolder(a: ClaudeAccount): void {
  if (a.dir === null) return
  let ok = false
  try { ok = lstatSync(a.dir).isDirectory() } catch { /* gone */ }
  if (!ok) throw new ClaudeAccountError(`the folder of the Claude account ${a.name} is missing on this computer: remove the account from the list and add it again`)
}

/**
 * The environment Claude Code runs in on this account. The first account's is unchanged. An added one gets its folder and
 * loses what would sign it in as somebody else.
 */
export function claudeEnvFor<T extends Record<string, string | undefined>>(a: Pick<ClaudeAccount, 'dir'>, env: T): T {
  if (a.dir === null) return env
  const { CLAUDE_CODE_OAUTH_TOKEN: _token, ...rest } = env
  return { ...rest, CLAUDE_CONFIG_DIR: a.dir } as unknown as T
}

/** Add an account: a name and a new, empty folder of its own. It is not signed in and not the primary. */
export function addClaudeAccount(home: string, name: unknown): ClaudeAccount {
  const s = load(home)
  if (s.added.length + 1 >= MAX_CLAUDE_ACCOUNTS) throw new ClaudeAccountError(`this computer holds at most ${MAX_CLAUDE_ACCOUNTS} Claude accounts`)
  const c = checkAccountName(name, [s.first, ...s.added.map(a => a.name)])
  if ('error' in c) throw new ClaudeAccountError(c.error)
  const root = claudeAccountsRoot(home)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  let id = ''
  do id = `a-${randomBytes(4).toString('hex')}`; while (existsSync(join(root, id)))
  const dir = join(root, id)
  mkdirSync(dir, { mode: 0o700 })
  chmodSync(root, 0o700)
  save(home, { ...s, added: [...s.added, { id, name: c.name }] })
  return { id, name: c.name, dir, primary: false }
}

/** Take an account off the list. Its folder, with its sign-in and history, stays where it is. */
export function removeClaudeAccount(home: string, id: string): { name: string; dir: string } {
  const s = load(home)
  if (id === FIRST_ACCOUNT) throw new ClaudeAccountError('the first account is this computer\'s own Claude sign-in: it cannot be removed here')
  const a = s.added.find(x => x.id === id)
  if (!a) throw new ClaudeAccountError('there is no such Claude account on this computer')
  if (s.primary === id) throw new ClaudeAccountError(`${a.name} is the account used first: choose another one first, then remove it`)
  save(home, { ...s, added: s.added.filter(x => x.id !== id) })
  return { name: a.name, dir: join(claudeAccountsRoot(home), id) }
}

/** Make an account the one new work uses. Only the owner's hand comes here (claude-account-routes.ts, and the owner's command to a worker). */
export function setPrimaryAccount(home: string, id: string): ClaudeAccount {
  const s = load(home)
  const a = claudeAccounts(home).find(x => x.id === id)
  if (!a) throw new ClaudeAccountError('there is no such Claude account on this computer')
  checkAccountFolder(a)
  if (s.primary !== id) save(home, { ...s, primary: id })
  return { ...a, primary: true }
}
