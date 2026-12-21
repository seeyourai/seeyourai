// What a bot's watchdog started from, and whether that is the version the computer runs now.
// The watchdog (and the channel servers it starts) keep the code they started with until the
// bot is restarted, so after an update a bot can run an older version. Pure and with no
// imports: the dashboard's page uses it too. Reading and writing the file is started-from-file.ts.

/** Where the code came from: the installed binary, or a source checkout. */
export type StartedKind = 'binary' | 'source'

/** The record in the bot's watchdog state dir. Nothing else goes in it. */
export interface StartedFrom {
  version: string
  kind: StartedKind
  /** The binary, or the checkout. A path on this computer: it never goes to another one. */
  path: string
  /** ISO time the watchdog started. */
  at: string
  /** How its launch answers permission prompts (agent-settings/permission-mode.ts). Absent: an older watchdog. */
  permissions?: 'auto' | 'bypass' | 'other' | 'unset'
}

const PERMISSION_MODES = ['auto', 'bypass', 'other', 'unset'] as const

/** The file's name inside the watchdog state dir. */
export const STARTED_FROM_FILE = 'started-from.json'

/** A record from its file's text. A missing field, a wrong type or broken JSON is no record (null), never a guess. */
export function parseStartedFrom(text: string | null | undefined): StartedFrom | null {
  if (!text) return null
  let r: unknown
  try { r = JSON.parse(text) } catch { return null }
  if (!r || typeof r !== 'object') return null
  const o = r as Record<string, unknown>
  if (typeof o.version !== 'string' || !o.version.trim()) return null
  if (o.kind !== 'binary' && o.kind !== 'source') return null
  if (typeof o.path !== 'string' || typeof o.at !== 'string') return null
  const perm = PERMISSION_MODES.find(m => m === o.permissions)
  return { version: o.version.trim(), kind: o.kind, path: o.path, at: o.at, ...(perm ? { permissions: perm } : {}) }
}

/** A version without a leading `v` and without build metadata, so `v2026.12.22+abc` and `2026.12.22` are one. */
const plain = (v: string): string => v.trim().replace(/^v/i, '').split('+')[0]!

/**
 * The words for a bot that runs a different version than its computer's daemon, or null.
 * Null when either version is unknown (an older watchdog wrote no record, an older computer
 * sends none, a daemon that says 'unknown'): not knowing is never a mismatch.
 */
export function oldVersionText(started: string | null | undefined, daemon: string | null | undefined): string | null {
  if (!started || !daemon) return null
  const a = plain(started), b = plain(daemon)
  if (!a || !b || b === 'unknown' || a === b) return null
  return `Running ${a}; restart to use ${b}`
}

/**
 * The flag for a bot as a list gives it: compared with its own computer's daemon, which for a
 * bot on another computer is the version that computer reported (`remote.version`) and for one
 * here is this computer's (`selfVersion`, from the computers list). Null when unknown.
 */
export function oldVersionFor(b: { startedVersion?: string; remote?: { version?: string } }, selfVersion: string | null | undefined): string | null {
  return oldVersionText(b.startedVersion, b.remote ? b.remote.version : selfVersion)
}
