// THE MAC'S OWN BROWSER. A one-time link, made at a real terminal after Touch ID (or the Mac login
// password, or the PIN where there is no Touch ID), lets the browser on this same Mac sign in once
// and add a passkey for `localhost`. After that the browser signs in with Touch ID by itself.
//
// Why a link and not "loopback is the owner": a program running as you (an agent) can call the API
// and drive a headless browser on localhost. It cannot make this link, because making one needs a
// terminal and a Touch ID or typed secret (cli/auth.ts). The link is good for 2 minutes, once; it
// is stored only as a digest, and the page shows a short code that must match the terminal's.
//
// A localhost passkey (`localOnly` on the credential) can only sign in from localhost: the login
// routes list it only there and refuse it anywhere else (access/auth-routes.ts).

import { isIP } from 'node:net'
import { updateAuth, type AuthState, type StoredCredential } from './auth-store.ts'
import { digest, randomToken } from '../lib/core/secrets.ts'
import { isDirectLocal } from './caller.ts'

export const LOCAL_LINK_TTL_MS = 2 * 60 * 1000
/** The shape of a link's token in the path. */
export const LOCAL_TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/
/** How the session made by the link is told apart: only it may add a localhost passkey. */
export const LOCAL_LINK_METHOD = 'this Mac link'
/**
 * A session made on localhost lives 12 hours, not 30 days: a cookie is not scoped to a port, so
 * every program serving on any localhost port is sent it. See docs/SECURITY.md.
 */
export const LOCAL_SESSION_TTL_MS = 12 * 60 * 60 * 1000
/** A localhost passkey stops working after this long; the terminal step makes a new one. */
export const LOCAL_PASSKEY_TTL_MS = 90 * 24 * 60 * 60 * 1000
/** The name a localhost passkey is listed under. */
export const LOCAL_PASSKEY_LABEL = "This Mac's browser passkey"
/** A spent link is remembered this long past its expiry, to tell the person when it was used. */
const SPENT_KEEP_MS = 60 * 60 * 1000

export type LocalLink = { token: string; code: string; expiresAt: number }

/** A short code, shown in the terminal and on the page, for the person to match. */
function newCode(): string {
  const d = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => String(b % 10)).join('')
  return `${d.slice(0, 3)} ${d.slice(3)}`
}

/** Make a link. Only one is live at a time: a new one ends the old. */
export async function createLocalLink(dir: string, now = Date.now()): Promise<LocalLink> {
  const token = randomToken(32)
  const code = newCode()
  const expiresAt = now + LOCAL_LINK_TTL_MS
  const key = await digest(token)
  // Only the new link lives, but a spent one is kept a while so its page can say when it was used.
  await updateAuth(dir, s => ({ ...s, localLinks: { ...Object.fromEntries(Object.entries(s.localLinks ?? {}).filter(([, v]) => v.usedAt !== undefined && v.expiresAt > now - SPENT_KEEP_MS)), [key]: { expiresAt, code } } }))
  return { token, code, expiresAt }
}

const alive = (s: AuthState, key: string, now: number) =>
  s.localLinks !== undefined && Object.hasOwn(s.localLinks, key) && s.localLinks[key]!.expiresAt > now && s.localLinks[key]!.usedAt === undefined

/** The code of a live link, without using it up. */
export function peekLocalLink(state: AuthState, key: string, now = Date.now()): { code: string } | null {
  return alive(state, key, now) ? { code: state.localLinks![key]!.code } : null
}

/** When a link was spent, or null (never used, or unknown). */
export function spentLocalLinkAt(state: AuthState, key: string): number | null {
  return state.localLinks !== undefined && Object.hasOwn(state.localLinks, key) ? (state.localLinks[key]!.usedAt ?? null) : null
}

/** Spend a link: true once, then never. It is kept, marked used, for an hour; older ones are swept at the same time. */
export async function consumeLocalLink(dir: string, key: string, now = Date.now()): Promise<boolean> {
  let ok = false
  await updateAuth(dir, s => {
    ok = alive(s, key, now)
    const links = s.localLinks ?? {}
    const left = Object.fromEntries(Object.entries(links).filter(([, v]) => v.expiresAt > now - SPENT_KEEP_MS))
    if (ok) left[key] = { ...left[key]!, usedAt: now }
    if (!ok && Object.keys(left).length === Object.keys(links).length) return null
    return { ...s, localLinks: left }
  })
  return ok
}

/**
 * A request from a browser on this Mac itself, by the name `localhost` or `127.0.0.1`: from
 * loopback, nothing a proxy adds, and a Host that names this machine's own loopback exactly (a
 * missing Host, `foo.localhost` and `[::1]` are not enough here). A request that came through
 * Tailscale Serve or any proxy fails, whatever it says in its headers.
 */
export function isThisMacBrowser(req: Request, peer: string | null | undefined): boolean {
  if (!isDirectLocal(req, peer)) return false
  const host = (req.headers.get('host') ?? '').trim().toLowerCase().replace(/:\d+$/, '')
  return host === 'localhost' || (isIP(host) === 4 && host === '127.0.0.1')
}

/** The passkeys that work only on `localhost` (an expired one is listed by the Access page but cannot sign in: see usableLocalPasskeys). */
export const localPasskeys = (s: Pick<AuthState, 'credentials'>): StoredCredential[] => s.credentials.filter(c => c.localOnly === true)
/** The localhost passkeys that have not expired. */
export const usableLocalPasskeys = (s: Pick<AuthState, 'credentials'>, now = Date.now()): StoredCredential[] => localPasskeys(s).filter(c => c.expiresAt === undefined || c.expiresAt > now)
/** The passkeys that work on the dashboard's other addresses. */
export const remotePasskeys = (s: Pick<AuthState, 'credentials'>): StoredCredential[] => s.credentials.filter(c => c.localOnly !== true)
