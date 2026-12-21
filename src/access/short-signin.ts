// SHORT SIGN-INS: devices other people use too. Every sign-in from a listed address lasts
// SHORT_SESSION_TTL_MS.
//
//   <SEEYOURAI_HOME>/auth/short-signin.json (0600)
//       { devices: [ { ip, label } ] }
//
// FAILS TO THE SHORTER SIGN-IN: if the file is missing, unreadable or has one bad entry, EVERY
// sign-in is short until it is fixed. `seeyourai auth short-signin` says what is wrong.

import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inCidr, isIPv4, normalizeIp } from './peer-access.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

/** How long a sign-in lasts on a device that only gets short ones. */
export const SHORT_SESSION_TTL_MS = 2 * 60 * 60 * 1000
const DEVICE_LABEL_MAX = 40
/** Bigger than any real list; past it the file is not one of ours. */
const MAX_BYTES = 256 * 1024
/** How many devices the editors (CLI, Access page) will let the list grow to. */
const MAX_DEVICES = 256

export type ShortSignInDevice = { ip: string; label: string }
export type ShortSignInList =
  | { state: 'ok'; devices: ShortSignInDevice[] }
  | { state: 'missing' }
  | { state: 'corrupt'; error: string }

export const shortSignInPath = (authDirPath: string) => join(authDirPath, 'short-signin.json')

const exists = async (p: string): Promise<boolean> => {
  try { await stat(p); return true } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ENOENT' }
}

/** A label we will print: one line, bounded. Never a reason to reject the entry. */
export const cleanLabel = (v: unknown): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, DEVICE_LABEL_MAX) : ''

/** Strict on addresses, lenient on labels. */
function parseDevices(list: unknown): { ok: true; devices: ShortSignInDevice[] } | { ok: false; error: string } {
  if (!Array.isArray(list)) return { ok: false, error: 'devices is not a list' }
  const devices: ShortSignInDevice[] = []
  for (const [i, d] of list.entries()) {
    const raw = d && typeof d === 'object' ? (d as { ip?: unknown }).ip : undefined
    const ip = typeof raw === 'string' ? normalizeIp(raw) : raw
    if (!isIPv4(ip)) return { ok: false, error: `entry ${i + 1} has no IPv4 address` }
    if (!devices.some(x => x.ip === ip)) devices.push({ ip, label: cleanLabel((d as { label?: unknown }).label) })
  }
  return { ok: true, devices }
}

async function readList(path: string, devicesOf: (raw: object) => unknown): Promise<ShortSignInList> {
  let text: string
  try {
    if ((await stat(path)).size > MAX_BYTES) return { state: 'corrupt', error: 'the file is too big' }
    text = await readFile(path, 'utf8')
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return code === 'ENOENT' ? { state: 'missing' } : { state: 'corrupt', error: `cannot read it (${code ?? 'error'})` }
  }
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return { state: 'corrupt', error: 'not valid JSON' } }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { state: 'corrupt', error: 'not a JSON object' }
  const p = parseDevices(devicesOf(raw))
  return p.ok ? { state: 'ok', devices: p.devices } : { state: 'corrupt', error: p.error }
}

export const loadShortSignIn = (authDirPath: string): Promise<ShortSignInList> =>
  readList(shortSignInPath(authDirPath), raw => (raw as { devices?: unknown }).devices)

export async function saveShortSignIn(authDirPath: string, devices: readonly ShortSignInDevice[]): Promise<void> {
  await mkdir(authDirPath, { recursive: true })
  const path = shortSignInPath(authDirPath)
  await writeFileAtomic(path, JSON.stringify({ devices }, null, 2), { mode: 0o600 })
}

/** A host that has never had sign-in gets an empty list. With `auth.json` there, it is not a
 *  fresh host, and a missing list stays missing (everyone stays short). */
export async function initShortSignInIfFresh(authDirPath: string): Promise<boolean> {
  for (const p of [join(authDirPath, 'auth.json'), shortSignInPath(authDirPath)]) {
    if (await exists(p)) return false
  }
  await saveShortSignIn(authDirPath, [])
  return true
}

export type ShortSignInCheck = {
  kind: 'present' | 'fresh' | 'missing' | 'corrupt'
  /** One line for the daemon's log, or null when there is nothing to say. */
  note: string | null
}

const shortForAll = 'EVERY sign-in lasts 2 hours until this is fixed'

/** Run at daemon start. */
export async function checkShortSignIn(authDirPath: string): Promise<ShortSignInCheck> {
  const cur = await loadShortSignIn(authDirPath)
  if (cur.state === 'ok') return { kind: 'present', note: null }
  if (cur.state === 'corrupt') {
    return { kind: 'corrupt', note: `SHORT SIGN-IN LIST ${shortSignInPath(authDirPath)} is damaged (${cur.error}) — ${shortForAll}` }
  }
  if (await initShortSignInIfFresh(authDirPath)) return { kind: 'fresh', note: null }
  return { kind: 'missing', note: `SHORT SIGN-IN LIST ${shortSignInPath(authDirPath)} is missing — ${shortForAll}. If no device needs short sign-ins: seeyourai auth short-signin init` }
}

/** null = a normal sign-in. Otherwise short, with the device's label if it has one. */
export async function shortSignInFor(
  authDirPath: string,
  ip: string | null | undefined,
  loginOnlyCidrs: readonly string[] = [],
): Promise<{ label: string } | null> {
  const me = normalizeIp(ip)
  const list = await loadShortSignIn(authDirPath)
  const entry = list.state === 'ok' ? list.devices.find(d => d.ip === me) : undefined
  if (entry) return { label: entry.label }
  if (list.state !== 'ok') return { label: '' }
  // No address to look up: assume the restrictive answer, if there is one.
  if (!me) return list.devices.length || loginOnlyCidrs.length ? { label: '' } : null
  return loginOnlyCidrs.some(c => inCidr(me, c)) ? { label: '' } : null
}

// One editor at a time: two read-change-write edits would drop a device, which then gets a
// long sign-in. Edits queue in this process; a lock file covers the CLI.

const LOCK_WAIT_MS = 5_000
/** An edit takes milliseconds, so a lock this old was left by a process that died. */
const LOCK_STALE_MS = 30_000
const BUSY = 'the list is being changed by something else; try again'

async function takeLock(path: string): Promise<string | null> {
  const mine = crypto.randomUUID()
  const until = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try { await writeFile(path, mine, { flag: 'wx', mode: 0o600 }); return mine } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    const age = await stat(path).then(st => Date.now() - st.mtimeMs, () => 0)
    if (age > LOCK_STALE_MS) {
      // Only one waiter gets to move the old lock away; the rest find it gone.
      const aside = `${path}.${mine}`
      await rename(path, aside).then(() => unlink(aside)).catch(() => {})
      continue
    }
    if (Date.now() > until) return null
    await new Promise(r => setTimeout(r, 15))
  }
}

const chains = new Map<string, Promise<unknown>>()

function exclusively<T>(authDirPath: string, edit: () => Promise<T | string>): Promise<T | string> {
  const run = (chains.get(authDirPath) ?? Promise.resolve()).then(async () => {
    await mkdir(authDirPath, { recursive: true })
    const lock = `${shortSignInPath(authDirPath)}.lock`
    const mine = await takeLock(lock)
    if (!mine) return BUSY
    try { return await edit() } finally {
      if (await readFile(lock, 'utf8').catch(() => '') === mine) await unlink(lock).catch(() => {})
    }
  })
  chains.set(authDirPath, run.catch(() => {}))
  return run
}

/** Add (or relabel) one device. Refuses to write over a list it cannot read. */
export const addShortSignIn = (authDirPath: string, ip: unknown, label: unknown): Promise<string | null> =>
  exclusively<null>(authDirPath, async () => {
    const list = await loadShortSignIn(authDirPath)
    if (list.state === 'corrupt') return `the list is damaged (${list.error}); fix or remove ${shortSignInPath(authDirPath)}`
    if (list.state === 'missing') return 'there is no list yet — create it first (seeyourai auth short-signin init)'
    const addr = typeof ip === 'string' ? normalizeIp(ip) : ''
    if (!isIPv4(addr)) return 'not an IPv4 address'
    const rest = list.devices.filter(d => d.ip !== addr)
    if (rest.length >= MAX_DEVICES) return `at most ${MAX_DEVICES} devices`
    await saveShortSignIn(authDirPath, [...rest, { ip: addr, label: cleanLabel(label) }])
    return null
  })

export const removeShortSignIn = (authDirPath: string, ip: unknown): Promise<string | null> =>
  exclusively<null>(authDirPath, async () => {
    const list = await loadShortSignIn(authDirPath)
    if (list.state === 'corrupt') return `the list is damaged (${list.error}); fix or remove ${shortSignInPath(authDirPath)}`
    const addr = typeof ip === 'string' ? normalizeIp(ip) : ''
    if (list.state === 'missing' || !list.devices.some(d => d.ip === addr)) return 'that address is not on the list'
    await saveShortSignIn(authDirPath, list.devices.filter(d => d.ip !== addr))
    return null
  })

/** Start an empty list where there is none. Never touches an existing one, damaged or not. */
export const initShortSignIn = (authDirPath: string): Promise<string | null> =>
  exclusively<null>(authDirPath, async () => {
    if (await exists(shortSignInPath(authDirPath))) return 'there is already a list'
    await saveShortSignIn(authDirPath, [])
    return null
  })
