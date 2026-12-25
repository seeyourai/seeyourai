// The Claude accounts of this computer: a short list the owner keeps by hand (<home>/claude-accounts.json), in the order they
// are used, each on or off. Claude Code keeps one account per configuration folder (CLAUDE_CONFIG_DIR: its own settings, history
// and sign-in), so an account here is a name and a folder, nothing else. No credential is read, copied or stored. Nothing but the
// owner's hand ever changes this list. Which account new work uses now is worked out from it each time (account-choice.ts); it
// goes on to the next one by itself only when the owner turned that on (`next`).
//
// The file is still version 1, so an older release reads it: it knows `primary` alone, which is always the first account that
// is on. With every account off it is NO_PRIMARY, which an older release takes for a damaged list and starts nothing on.
//
// The FIRST account is the sign-in this computer already has. It has no folder of its own here: jobs on it run exactly as
// they did before there was a list. An added one has <home>/claude-accounts/<id>.

import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import type { ClaudeAccountChange } from './types.ts'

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
  on: boolean
  /** The first in the order that is on: the owner's choice, not always what new work uses now (claudeAccountForWork says that). */
  primary: boolean
}

/** A refusal in words for the owner. */
export class ClaudeAccountError extends Error {}
export class ClaudeAccountListChanged extends ClaudeAccountError {}
export class ClaudeAccountNameRefused extends ClaudeAccountError {}

interface Stored { v: 1; first: string; primary: string; added: { id: string; name: string }[]; /** Every account's id. An id that is no account here (of a later release) is passed over. */ order: string[]; off: string[]; next: boolean }
const NO_PRIMARY = 'none'
const firstOn = (s: Pick<Stored, 'order' | 'off'>): string => s.order.find(id => !s.off.includes(id)) ?? NO_PRIMARY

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
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { v: 1, first: FIRST_NAME, primary: FIRST_ACCOUNT, added: [], order: [FIRST_ACCOUNT], off: [], next: false }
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
  const ids = [FIRST_ACCOUNT, ...added.map(a => a.id)]
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')
  // A list from before there was an order: the one used first, then the others, all on.
  const { order = [...ids].sort((a, b) => Number(b === raw.primary) - Number(a === raw.primary)), off = [], next = false } = raw
  if (!strings(order) || !strings(off) || typeof next !== 'boolean' || new Set(order).size !== order.length || ids.some(id => !order.includes(id))) throw damaged()
  const s: Stored = { v: 1, first: raw.first, primary: raw.primary!, added, order: order.filter(id => ids.includes(id)), off: off.filter(id => ids.includes(id)), next }
  if (s.primary !== firstOn(s)) throw damaged()
  return s
}

const save = (home: string, s: Stored): void => writeFileAtomicSync(listFile(home), `${JSON.stringify({ ...s, primary: firstOn(s) }, null, 2)}\n`, { mode: 0o600 })

/** Every account, in the owner's order. Throws ClaudeAccountError when the list cannot be read. */
export function claudeAccounts(home: string): ClaudeAccount[] {
  const s = load(home)
  return s.order.map(id => ({
    id, name: id === FIRST_ACCOUNT ? s.first : s.added.find(a => a.id === id)!.name, dir: id === FIRST_ACCOUNT ? null : join(claudeAccountsRoot(home), id),
    on: !s.off.includes(id), primary: s.primary === id,
  }))
}

/** "Use the next one when one is out": off until the owner turns it on. */
export const usesNextAccount = (home: string): boolean => load(home).next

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

/** "account-2", "account-3": the first that is free. */
function freeName(taken: readonly string[]): string {
  for (let n = 2; ; n++) if (!taken.some(t => t.toLowerCase() === `account-${n}`)) return `account-${n}`
}

const names = (s: Stored): string[] => [s.first, ...s.added.map(a => a.name)]

/** Add an account: a name (or none: it gets one) and a new, empty folder of its own. It is not signed in, on, and last in the order. */
export function addClaudeAccount(home: string, name?: unknown): ClaudeAccount {
  const s = load(home)
  if (s.added.length + 1 >= MAX_CLAUDE_ACCOUNTS) throw new ClaudeAccountError(`this computer holds at most ${MAX_CLAUDE_ACCOUNTS} Claude accounts`)
  const c = checkAccountName(name === undefined ? freeName(names(s)) : name, names(s))
  if ('error' in c) throw new ClaudeAccountError(c.error)
  const root = claudeAccountsRoot(home)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  let id = ''
  do id = `a-${randomBytes(4).toString('hex')}`; while (existsSync(join(root, id)))
  const dir = join(root, id)
  mkdirSync(dir, { mode: 0o700 })
  chmodSync(root, 0o700)
  save(home, { ...s, added: [...s.added, { id, name: c.name }], order: [...s.order, id] })
  return claudeAccounts(home).at(-1)!
}

/** Take an account off the list. Its folder, with its sign-in and history, stays where it is. */
export function removeClaudeAccount(home: string, id: string): { name: string; dir: string } {
  const s = load(home)
  if (id === FIRST_ACCOUNT) throw new ClaudeAccountError('the first account is this computer\'s own Claude sign-in: it cannot be removed here')
  const a = s.added.find(x => x.id === id)
  if (!a) throw new ClaudeAccountError('there is no such Claude account on this computer')
  if (s.primary === id) throw new ClaudeAccountError(`${a.name} is the account used first: choose another one first, then remove it`)
  save(home, { ...s, added: s.added.filter(x => x.id !== id), order: s.order.filter(x => x !== id), off: s.off.filter(x => x !== id) })
  return { name: a.name, dir: join(claudeAccountsRoot(home), id) }
}

/** Change the list as the owner asked. Only the owner's hand comes here (changeClaudeAccounts in claude-account-status.ts, for the page's route and the owner's command to a worker). */
export function applyAccountChange(home: string, c: ClaudeAccountChange): void {
  const s = load(home)
  if ('id' in c && !s.order.includes(c.id)) throw new ClaudeAccountError('there is no such Claude account on this computer')
  switch (c.do) {
    case 'use': {
      checkAccountFolder(claudeAccounts(home).find(a => a.id === c.id)!)
      return save(home, { ...s, order: [c.id, ...s.order.filter(id => id !== c.id)], off: s.off.filter(id => id !== c.id) })
    }
    case 'on': return save(home, { ...s, off: s.off.filter(id => id !== c.id) })
    case 'off': return save(home, { ...s, off: [...s.off.filter(id => id !== c.id), c.id] })
    case 'order': {
      if (c.ids.length !== s.order.length || new Set(c.ids).size !== c.ids.length || c.ids.some(id => !s.order.includes(id))) throw new ClaudeAccountListChanged('the list of Claude accounts has changed: look at it again, then set the order')
      return save(home, { ...s, order: c.ids })
    }
    case 'name': {
      const was = claudeAccounts(home).find(a => a.id === c.id)!.name
      const to = checkAccountName(c.name, names(s).filter(n => n !== was))
      if ('error' in to) throw new ClaudeAccountNameRefused(to.error)
      return save(home, c.id === FIRST_ACCOUNT ? { ...s, first: to.name } : { ...s, added: s.added.map(a => a.id === c.id ? { ...a, name: to.name } : a) })
    }
    case 'next': return save(home, { ...s, next: c.on })
  }
}
