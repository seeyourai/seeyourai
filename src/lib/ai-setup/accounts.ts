// Which account each AI tool is signed in with, read from the tool's own sign-in file. No command
// is run and no model is asked. These files also hold tokens: only the named, non-secret fields
// below are copied out, and a JWT is only ever decoded for its claims, never returned.

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ToolSignIn } from './types.ts'

export type SignedInAccount = Exclude<ToolSignIn, null | 'unknown'>

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const EMAIL_RE = /^[^\s@]{1,128}@[^\s@]{1,128}$/

/** A short, printable label, or null. Anything that looks like a token is refused. */
function label(v: unknown, max = 128): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s || s.length > max || /[\u0000-\u001f]/.test(s)) return null
  if (/^(sk-|xai-|eyJ)/.test(s) || /^[A-Za-z0-9_-]{40,}$/.test(s)) return null
  return s
}

const email = (v: unknown): string | null => {
  const s = label(v, 256)
  return s && EMAIL_RE.test(s) ? s : null
}

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The claims of a JWT (its middle part), or null. The signature and the token itself are dropped. */
export function jwtClaims(token: unknown): Obj | null {
  if (typeof token !== 'string') return null
  const part = token.split('.')[1]
  if (!part) return null
  try {
    return obj(JSON.parse(Buffer.from(part, 'base64url').toString('utf8')))
  } catch {
    return null
  }
}

/**
 * Masks an account so two similar ones can still be told apart, without printing the address.
 * The local part keeps its first 2 and last 2 characters (6+ long), its first and last (3-5), or
 * its first (1-2); the domain stays. A short fingerprint, the first 4 hex characters of the
 * sha256 of the lowercased, trimmed address, is appended:
 * `sa•••my@example.com · 3f2a`. A name that is not an email keeps its first character
 * (`E••• · 3f2a`). An already-masked value is returned unchanged.
 */
export function maskAccount(account: string): string {
  if (account.includes('•••')) return account
  const full = account.trim()
  const fp = createHash('sha256').update(full.toLowerCase()).digest('hex').slice(0, 4)
  const at = full.lastIndexOf('@')
  if (at <= 0) return `${full.charAt(0)}••• · ${fp}`
  const local = full.slice(0, at)
  const n = local.length
  const shown = n >= 6 ? local.slice(0, 2) + '•••' + local.slice(-2)
    : n >= 3 ? local.charAt(0) + '•••' + local.slice(-1)
    : local.charAt(0) + '•••'
  return `${shown}${full.slice(at)} · ${fp}`
}

/**
 * Codex's `auth.json`. A ChatGPT sign-in carries an OpenID `id_token` whose claims name the email,
 * the ChatGPT plan and the organisations; an API-key sign-in names no account.
 * Returns null when it says it is signed out, undefined when it cannot tell.
 */
export function codexAccount(text: string): SignedInAccount | null | undefined {
  let root: Obj | null
  try { root = obj(JSON.parse(text)) } catch { return undefined }
  if (!root) return undefined
  const tokens = obj(root.tokens)
  const claims = jwtClaims(tokens?.id_token)
  if (claims) {
    const auth = obj(claims['https://api.openai.com/auth'])
    const plan = label(auth?.chatgpt_plan_type, 32)
    const orgs = Array.isArray(auth?.organizations) ? auth.organizations.map(obj).filter(o => o !== null) : []
    const org = orgs.find(o => o.is_default === true) ?? (orgs.length === 1 ? orgs[0] : undefined)
    return { account: email(claims.email), plan: plan ? titleCase(plan) : null, org: label(org?.title) }
  }
  if (typeof root.OPENAI_API_KEY === 'string' && root.OPENAI_API_KEY) return { account: null, plan: 'API key', org: null }
  if (!tokens && (root.OPENAI_API_KEY === null || root.OPENAI_API_KEY === undefined)) return null
  return undefined
}

/**
 * Grok Build's `auth.json`: one entry per sign-in, keyed by issuer and client, each with a plain
 * `email` beside its tokens. The newest entry wins. An empty file is signed out.
 */
export function grokAccount(text: string): SignedInAccount | null | undefined {
  let root: Obj | null
  try { root = obj(JSON.parse(text)) } catch { return undefined }
  if (!root) return undefined
  const entries = Object.values(root).map(obj).filter((e): e is Obj => e !== null)
  if (!entries.length) return null
  const time = (e: Obj) => Date.parse(typeof e.create_time === 'string' ? e.create_time : '') || 0
  const newest = entries.filter(e => email(e.email)).sort((a, b) => time(b) - time(a))[0]
  if (!newest) return { account: null, plan: null, org: null }
  return { account: email(newest.email), plan: null, org: null }
}

type Reader = (text: string) => SignedInAccount | null | undefined

async function readAccount(path: string, parse: Reader): Promise<ToolSignIn> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    // No file says nothing: the tool may keep its sign-in somewhere else, such as a keychain.
    return 'unknown'
  }
  if (text.length > 256 * 1024) return 'unknown'
  const found = parse(text)
  return found === undefined ? 'unknown' : found
}

export interface AccountPaths {
  env?: Record<string, string | undefined>
  userHome?: string
}

export function codexAuthPath(o: AccountPaths = {}): string {
  const env = o.env ?? process.env
  return join(env.CODEX_HOME || join(o.userHome ?? homedir(), '.codex'), 'auth.json')
}

export function grokAuthPath(o: AccountPaths = {}): string {
  const env = o.env ?? process.env
  return join(env.GROK_HOME || join(o.userHome ?? homedir(), '.grok'), 'auth.json')
}

export const readCodexAccount = (o: AccountPaths = {}) => readAccount(codexAuthPath(o), codexAccount)
export const readGrokAccount = (o: AccountPaths = {}) => readAccount(grokAuthPath(o), grokAccount)

/**
 * Join what the sign-in file says with what the usage lookup proved. A usage reading proves a
 * sign-in even when the file could not say who.
 */
export function mergeSignIn(file: ToolSignIn, usageWorked: boolean, plan: string | null = null): ToolSignIn {
  if (file && file !== 'unknown') return { ...file, plan: file.plan ?? plan }
  if (usageWorked) return { account: null, plan, org: null }
  return file
}
