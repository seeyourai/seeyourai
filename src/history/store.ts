// CONVERSATION HISTORY IN THE BOT'S OWN REPO (docs/SYNC.md). Opt-in per bot: HISTORY_TO_REPO=on.
// The channels write their messages straight into <BOT_DIR>/history/, which autosync commits:
//
//   history/web/<thread>.jsonl          the Chat view's own thread files (the store itself)
//   history/mail/<conversation>.jsonl   mail, as the mail channel sends and receives it
//   history/telegram/<chat_id>.jsonl    Telegram, in the Bot API's message shape
//   history/attachments/<sha256>.<ext>  each file once, up to ATTACHMENT_MAX_BYTES
//
// One writer for all three (History): every text field passes the secret scan first, a line is
// appended whole or not at all, and every write holds the repo lock autosync commits under, so a
// commit or a rebase never meets a half-written file. Loaded by the channel servers, so it
// imports nothing heavy.

import { createHash, randomBytes } from 'node:crypto'
import {
  closeSync, copyFileSync, existsSync, fstatSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, readSync,
  renameSync, rmSync, statSync, writeSync,
} from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, sep } from 'node:path'
import { parseEnvFile, type EnvRecord } from '../lib/core/env-file.ts'
import { hideCredentials } from '../lib/core/hide-credentials.ts'
import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { withRepoLock } from '../lib/core/repo-lock.ts'
import { archiveDirOf } from '../lib/core/segments.ts'

export const HISTORY_DIR = 'history'
/** A file bigger than this is not copied: its line names it (name, size, sha256) instead. */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024

export type HistoryChannel = 'web' | 'mail' | 'telegram'

/** HISTORY_TO_REPO from a bot's .env (or a channel's environment). Off unless asked for. */
export function historyEnabled(raw: Record<string, string | undefined>): boolean {
  return /^(on|1|true|yes)$/i.test((raw.HISTORY_TO_REPO ?? '').trim())
}

/** The bot folder a channel writes history into, from its environment; null when history is off. */
export function historyBotDir(env: Record<string, string | undefined>): string | null {
  const dir = env.BOT_DIR
  return historyEnabled(env) && dir && isAbsolute(dir) ? dir : null
}

export const historyRoot = (botDir: string) => join(botDir, HISTORY_DIR)

/** A conversation name that is one safe path segment. */
export function segment(name: string): string {
  const s = String(name).replace(/[^A-Za-z0-9_.@-]/g, '_').replace(/^\.+/, '_').slice(0, 100)
  return s || '_'
}

export function historyFile(botDir: string, channel: HistoryChannel, conversation: string): string {
  return join(historyRoot(botDir), channel, `${segment(conversation)}.jsonl`)
}

// ------------------------------------------------------------------ secret scan

/** .env keys whose values are secrets: masked wherever they appear, literally. "KEY" covers API_KEY and the rest. */
const SECRET_KEY_RE = /(TOKEN|SECRET|PASS|PWD|AUTH|CREDENTIAL|PRIVATE|KEY)/i
/** Shorter values are too likely to be ordinary words. */
const MIN_KNOWN_SECRET = 8
/** Values that are settings, not secrets, even under a secret-looking name. */
const NOT_A_SECRET_RE = /^(on|off|true|false|yes|no|none|auto|default|\d+|[/~].*)$/i

export type KnownSecret = { key: string; value: string }

/** The secrets among a list of variables, in the order given. A value that appears twice keeps its FIRST name. */
function pickSecrets(entries: Iterable<[string, string | undefined]>): KnownSecret[] {
  const seen = new Set<string>()
  const out: KnownSecret[] = []
  for (const [key, v] of entries) {
    if (!SECRET_KEY_RE.test(key) || typeof v !== 'string') continue
    const value = v.trim()
    if (value.length < MIN_KNOWN_SECRET || NOT_A_SECRET_RE.test(value) || seen.has(value)) continue
    seen.add(value)
    out.push({ key, value })
  }
  return out
}

/** The secrets among a set of variables, longest first (so one that contains another is masked whole). */
export function knownSecrets(raw: Record<string, string | undefined>): KnownSecret[] {
  return pickSecrets(Object.entries(raw)).sort((a, b) => b.value.length - a.value.length)
}

// An .env is read again only when its file changed (mtime, size or inode), so asking for the
// secrets before every message costs a stat per file. Values are never logged anywhere here.
const envCache = new Map<string, { sig: string; raw: EnvRecord }>()

function readEnvCached(path: string): EnvRecord | null {
  let sig: string
  try {
    const st = statSync(path)
    sig = `${st.mtimeMs}:${st.size}:${st.ino}`
  } catch {
    envCache.delete(path)
    return null
  }
  const hit = envCache.get(path)
  if (hit?.sig === sig) return hit.raw
  try {
    const raw = parseEnvFile(readFileSync(path, 'utf8'))
    envCache.set(path, { sig, raw })
    return raw
  } catch {
    return null
  }
}

/**
 * Every secret on this computer: the bot's own .env (`<home>/bots/<bot>.env`) plus any secret in
 * `env`, then every other bot's .env (alphabetical), then the host config (`<home>/config`).
 * The bot can never be shown a secret that another bot or the host holds. When two keys share
 * a value, the first in that order names it. Longest value first.
 */
export function secretsFor(home: string, bot: string, env: Record<string, string | undefined> = {}): KnownSecret[] {
  const dir = join(home, 'bots')
  let names: string[] = []
  try {
    names = readdirSync(dir).filter(f => f.endsWith('.env') && f.length > 4).map(f => f.slice(0, -4)).sort()
  } catch {
    /* no bots yet */
  }
  const entries: [string, string | undefined][] = Object.entries({ ...env, ...(bot ? readEnvCached(join(dir, `${bot}.env`)) : null) })
  for (const name of names) if (name !== bot) entries.push(...Object.entries(readEnvCached(join(dir, `${name}.env`)) ?? {}))
  entries.push(...Object.entries(readEnvCached(join(home, 'config')) ?? {}))
  return pickSecrets(entries).sort((a, b) => b.value.length - a.value.length)
}

const redacted = (kind: string) => `[redacted: ${kind}]`

/** What mask-secrets.ts does not have. */
const EXTRA_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, label: redacted('private key') },
  { re: /\bgh[ousr]_[A-Za-z0-9]{16,}/g, label: redacted('GitHub token') },
  { re: /\bglpat-[A-Za-z0-9_-]{16,}/g, label: redacted('GitLab token') },
  { re: /\bAIza[0-9A-Za-z_-]{30,}/g, label: redacted('Google API key') },
  { re: /\bhooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g, label: redacted('Slack webhook') },
  { re: /\b(Bearer\s+)[A-Za-z0-9_\-.=+/]{16,}/g, label: `$1${redacted('bearer token')}` },
  { re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, label: redacted('Stripe key') }, // secret / restricted keys
  { re: /\bwhsec_[A-Za-z0-9]{16,}/g, label: redacted('Stripe webhook secret') },
  { re: /\bkey-[0-9a-zA-Z]{32}\b/g, label: redacted('Mailgun key') },
  { re: /\bhf_[A-Za-z0-9]{30,}/g, label: redacted('Hugging Face token') },
  { re: /\bnpm_[A-Za-z0-9]{30,}/g, label: redacted('npm token') },
]

// A secret pasted as `NAME=value` / `name: "value"` / `"name": "value"`, whatever the name, as
// long as the name is (or has as one of its parts) a secret word. Parts are split by _ . - or
// camelCase, so "author", "keyboard" and "monkey" are not names of secrets.
const ci = (s: string) => s.replace(/[a-z]/g, c => `[${c}${c.toUpperCase()}]`)
const SECRET_WORD = `(?:${['apikey', 'keys', 'key', 'tokens', 'token', 'secrets', 'secret', 'password', 'passwd', 'pass', 'pwd', 'authorization', 'auth', 'credentials', 'credential', 'private'].map(ci).join('|')})`
const SECRET_ASSIGNMENT = new RegExp(
  `(?<![A-Za-z0-9])((?:[A-Za-z0-9]+[_.-]|[a-z0-9]+(?=[A-Z]))*${SECRET_WORD}(?:[_.-][A-Za-z0-9]+|[A-Z][a-z0-9]+)*["']?\\s*[=:]\\s*)(?!["']?(?:\\[redacted\\b|\\uE000))(?:(["'])([^"'\\n]{8,})\\2|([^\\s"'<>,;]{8,}))`,
  'g',
)

const OPEN = '\uE000' // private-use characters: never part of a pattern
const CLOSE = '\uE001'

/** Mask anything shaped like a credential. `redacted` says whether anything was. */
export function scanSecrets(text: string, known: KnownSecret[] = []): { text: string; redacted: boolean } {
  let out = text
  const names: string[] = []
  if (known.length) {
    // One pass over all of them, so a mask is never itself masked. A placeholder holds the place
    // until the patterns below have run (`[secret: X]` would look like `secret: value` to them).
    const byValue = new Map(known.map(k => [k.value, names.push(k.key) - 1]))
    const re = new RegExp([...byValue.keys()].sort((a, b) => b.length - a.length).map(v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
    out = out.replace(/[\uE000\uE001]/g, '\uFFFD').replace(re, v => `${OPEN}${byValue.get(v)}${CLOSE}`)
  }
  for (const { re, label } of EXTRA_PATTERNS) out = out.replace(re, label)
  out = out.replace(SECRET_ASSIGNMENT, (_all, name: string, q?: string) => (q ? `${name}${q}[redacted]${q}` : `${name}[redacted]`))
  out = maskSecrets(out)
  out = hideCredentials(out, redacted('password in URL'))
  if (names.length) out = out.replace(/\uE000(\d+)\uE001/g, (_m, i: string) => `[secret: ${names[Number(i)]}]`)
  return { text: out, redacted: out !== text }
}

/** The text fields a line can have, in any of the three shapes. */
const TEXT_FIELDS = ['text', 'caption', 'subject', 'body'] as const

/** `rec` with every text field scanned; `redacted: true` when anything was masked. */
export function scanRecord<T extends object>(rec: T, known: KnownSecret[]): T {
  const out = { ...rec } as Record<string, unknown>
  let redacted = false
  for (const f of TEXT_FIELDS) {
    if (typeof out[f] !== 'string') continue
    const s = scanSecrets(out[f] as string, known)
    out[f] = s.text
    redacted ||= s.redacted
  }
  if (redacted) out.redacted = true
  return out as T
}

// ------------------------------------------------------------------ attachments

/** What a line says about a file it carried. `file` (relative to history/) only when it was copied. */
export interface StoredFile {
  name: string
  size: number
  sha256: string
  file?: string
  /** Why there is no copy. */
  skipped?: 'too big' | 'unreadable'
}

function sha256Of(path: string): string {
  const h = createHash('sha256')
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(1 << 20)
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n))
  } finally {
    closeSync(fd)
  }
  return h.digest('hex')
}

/** A short extension of safe characters, or none. */
function safeExt(name: string): string {
  const e = extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '')
  return e.length > 1 && e.length <= 10 ? e : ''
}

/**
 * Copy a file into history/attachments/<sha256>.<ext>, once per content: the same bytes sent
 * twice are one file. Over `maxBytes` nothing is copied and the reference says so.
 */
export function storeAttachment(botDir: string, path: string, o: { name?: string; maxBytes?: number } = {}): StoredFile {
  const name = basename(o.name ?? path)
  let size: number
  try {
    size = statSync(path).size
  } catch {
    return { name, size: 0, sha256: '', skipped: 'unreadable' }
  }
  const sha256 = sha256Of(path)
  if (size > (o.maxBytes ?? ATTACHMENT_MAX_BYTES)) return { name, size, sha256, skipped: 'too big' }
  // The same bytes under another name (or extension) are the file already there.
  const dir = join(historyRoot(botDir), 'attachments')
  let have: string | undefined
  try {
    have = readdirSync(dir).find(f => f === sha256 || f.startsWith(`${sha256}.`))
  } catch {
    /* none yet */
  }
  if (have) return { name, size, sha256, file: `attachments/${have}` }
  const rel = `attachments/${sha256}${safeExt(name)}`
  const dest = join(historyRoot(botDir), rel)
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `.${sha256}.${randomBytes(4).toString('hex')}.tmp`)
  try {
    copyFileSync(path, tmp)
    renameSync(tmp, dest)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
  return { name, size, sha256, file: rel }
}

/** The files a web message names, as lines like `[attached image: /abs/path]` (optionally `/abs/path | name | N bytes`, chat-markers.ts). */
export function markerFiles(text: string): string[] {
  return [...String(text).matchAll(/^\[attached (?:image|file|audio): (\/[^\n\]]+?)(?: \| [^\n\]]*)?\]$/gm)].map(m => m[1]!)
}

// ------------------------------------------------------------------ files

export interface AppendIo {
  write: (fd: number, data: Buffer, offset: number) => number
}
const realIo: AppendIo = { write: (fd, data, offset) => writeSync(fd, data, offset) }

/**
 * Append `chunk` to `path` in full or not at all: if any write fails (a full disk), the file
 * is cut back to the size it had, so a reader never meets half a line. Throws the error.
 */
export function appendWhole(path: string, chunk: string, io: AppendIo = realIo): void {
  mkdirSync(dirname(path), { recursive: true })
  const fd = openSync(path, 'a+')
  try {
    const before = fstatSync(fd).size
    // A line someone left unfinished must not swallow the first one written here.
    let lead = ''
    if (before > 0) {
      const last = Buffer.alloc(1)
      readSync(fd, last, 0, 1, before - 1)
      if (last[0] !== 0x0a) lead = '\n'
    }
    const data = Buffer.from(lead + chunk, 'utf8')
    try {
      let off = 0
      while (off < data.length) off += io.write(fd, data, off)
    } catch (e) {
      try {
        ftruncateSync(fd, before)
      } catch {
        /* the error below is the one to report */
      }
      throw e
    }
  } finally {
    closeSync(fd)
  }
}

/** Runs `fn` holding the lock autosync commits under. */
export type Lock = <T>(fn: () => Promise<T>) => Promise<T>

export interface HistoryOpts {
  botDir: string
  /** The secrets to mask by name; a function is asked before every line, so a changed .env is seen. */
  known?: KnownSecret[] | (() => KnownSecret[])
  /** Default: the bot repo's autosync lock (lib/core/repo-lock.ts). */
  lock?: Lock
  maxAttachmentBytes?: number
  io?: AppendIo
}

/**
 * The one writer. `record` scans the line, copies its files, and appends it to its
 * conversation's file under the repo lock. Records from one writer are written in the order
 * they were given, one at a time.
 */
export class History {
  readonly botDir: string
  private known: KnownSecret[] | (() => KnownSecret[])
  private lock: Lock
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private o: HistoryOpts) {
    this.botDir = o.botDir
    this.known = o.known ?? []
    this.lock = o.lock ?? (fn => withRepoLock(o.botDir, fn))
  }

  /** The line as it will be written: scanned. */
  scan<T extends object>(rec: T): T {
    return scanRecord(rec, typeof this.known === 'function' ? this.known() : this.known)
  }

  /**
   * Append `rec` (scanned) to history/<channel>/<conversation>.jsonl. With `files`, each is
   * copied into history/attachments and listed on the line as `attachments`. Resolves to the
   * line written; rejects if it could not be written.
   */
  record<T extends object>(channel: HistoryChannel, conversation: string, rec: T, files: { path: string; name?: string }[] = []): Promise<T> {
    const run = () => this.lock(async () => {
      const line = this.scan(rec) as Record<string, unknown>
      if (files.length) line.attachments = files.map(f => storeAttachment(this.botDir, f.path, { name: f.name, maxBytes: this.o.maxAttachmentBytes }))
      appendWhole(historyFile(this.botDir, channel, conversation), `${JSON.stringify(line)}\n`, this.o.io)
      return line as T
    })
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => {})
    return p
  }

  /** A web line made fit to keep: scanned, and the files its text names copied (call under the lock). */
  webLine<T extends { text?: unknown }>(rec: T): T {
    const line = this.scan(rec) as Record<string, unknown>
    const files = typeof rec.text === 'string' ? markerFiles(rec.text) : []
    if (files.length) line.attachments = files.map(f => storeAttachment(this.botDir, f, { maxBytes: this.o.maxAttachmentBytes }))
    return line as T
  }

  /** Runs `fn` under the same lock and queue, for a writer that appends by itself. */
  locked<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = () => this.lock(async () => fn())
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => {})
    return p
  }
}

/** One agent's history, written into its own folder, or null when HISTORY_TO_REPO is off in this environment. */
export function historyFor(env: Record<string, string | undefined>, who: { home: string; bot: string }): History | null {
  const botDir = historyBotDir(env)
  return botDir ? new History({ botDir, known: () => secretsFor(who.home, who.bot, env) }) : null
}

// ------------------------------------------------------------------ the web store

// The Chat view and the web channel are two processes. Which folder holds a bot's threads is
// decided by the web channel when it starts (from its HISTORY_TO_REPO), and it leaves a note
// here for the dashboard; so both always use the same one, and a change takes effect at the
// bot's next restart, for both at once.
const STORE_NOTE = 'store.json'

/** The history of an agent whose web channel keeps its threads there, or null (the usual threads/ folder). */
export function webHistoryOf(chatDir: string, who: { home: string; bot: string }): History | null {
  const botDir = readWebStore(chatDir)
  return botDir ? new History({ botDir, known: () => secretsFor(who.home, who.bot) }) : null
}

/** The bot folder whose history/web holds this bot's threads, or null (the usual threads/ folder). */
export function readWebStore(chatDir: string): string | null {
  try {
    const dir = JSON.parse(readFileSync(join(chatDir, STORE_NOTE), 'utf8'))?.botDir
    return typeof dir === 'string' && isAbsolute(dir) && !dir.split(sep).includes('..') ? dir : null
  } catch {
    return null
  }
}

export function writeWebStore(chatDir: string, botDir: string | null): void {
  const p = join(chatDir, STORE_NOTE)
  if (botDir === null) {
    rmSync(p, { force: true })
    return
  }
  mkdirSync(chatDir, { recursive: true })
  writeFileAtomicSync(p, JSON.stringify({ botDir }))
}

const lineKey = (raw: string): string => {
  try {
    const r = JSON.parse(raw)
    if (r && typeof r.id === 'string' && r.id) return `id:${r.id}`
  } catch {
    /* not JSON: kept as it is */
  }
  return `raw:${raw}`
}

/**
 * Bring the threads from the usual folder into history/web, once: a thread not there yet is
 * copied whole (scanned); one that is there gets only the lines it lacks, at its end. Running
 * it again changes nothing. Returns the threads that got lines on top of their own (a reader
 * that counts lines must treat those as read). The old folder is left as it was.
 *
 * A thread's finished months (<thread>.archive/*.jsonl and their .meta.json)
 * are copied as they are, by name, and never overwritten or merged: an archive does not change,
 * so one the destination has already is the same one. Only the live file is merged line by line. An
 * archive that holds a line the secret scan would change is written scanned instead, without its meta
 * file (the meta describes the bytes of the original).
 */
export async function importWebThreads(fromDir: string, history: History): Promise<{ copied: string[]; merged: string[] }> {
  const toDir = join(historyRoot(history.botDir), 'web')
  return history.locked(() => {
    const copied: string[] = []
    const merged: string[] = []
    let all: string[] = []
    try {
      all = readdirSync(fromDir)
    } catch {
      return { copied, merged }
    }
    const names = [...new Set(all.filter(f => f.endsWith('.jsonl') || f.endsWith('.archive')).map(f => `${f.replace(/\.(jsonl|archive)$/, '')}.jsonl`))]
    for (const f of names) {
      const dest = join(toDir, f)
      const thread = f.slice(0, -'.jsonl'.length)
      const isNew = !existsSync(dest) && !existsSync(archiveDirOf(dest))
      const have = existsSync(dest) ? readFileSync(dest, 'utf8').split('\n').filter(l => l.trim()) : null
      // The keys the destination holds: its live file, and (read when needed) its archives. A line it has is never copied again.
      const keys = new Set((have ?? []).map(lineKey))
      importArchives(archiveDirOf(join(fromDir, f)), archiveDirOf(dest), history, keys)
      if (!existsSync(join(fromDir, f))) {
        if (isNew) copied.push(thread)
        continue
      }
      const src = readFileSync(join(fromDir, f), 'utf8').split('\n').filter(l => l.trim())
      for (const k of archiveKeys(archiveDirOf(dest))) keys.add(k)
      const add = src.filter(l => !keys.has(lineKey(l))).map(l => {
        try {
          return JSON.stringify(history.webLine(JSON.parse(l)))
        } catch {
          return l
        }
      })
      if (have === null) {
        mkdirSync(toDir, { recursive: true })
        writeFileAtomicSync(dest, add.map(l => `${l}\n`).join(''))
        copied.push(thread)
      } else if (add.length) {
        appendWhole(dest, add.map(l => `${l}\n`).join(''))
        merged.push(thread)
      }
    }
    return { copied, merged }
  })
}

/** The line keys of every archive in a folder (none when it is not there). */
function archiveKeys(archiveDir: string): Set<string> {
  const keys = new Set<string>()
  let names: string[] = []
  try { names = readdirSync(archiveDir).filter(n => n.endsWith('.jsonl') && !n.startsWith('.')) } catch { return keys }
  for (const n of names) {
    try { for (const l of readFileSync(join(archiveDir, n), 'utf8').split('\n')) if (l.trim()) keys.add(lineKey(l)) } catch { /* unreadable: no keys */ }
  }
  return keys
}

/**
 * Copy the archives of one thread that the destination does not have yet (see importWebThreads).
 * `keys` holds the line keys the destination already has in its live file; a line in it is left out of the
 * copy (the destination got it another way), and an archive left with no line is not copied at all.
 * Each file is written through a temporary file and renamed, so a crash leaves no half archive.
 */
function importArchives(fromArchive: string, toArchive: string, history: History, keys: Set<string>): void {
  let names: string[]
  try {
    names = readdirSync(fromArchive).filter(n => n.endsWith('.jsonl') && !n.startsWith('.')).sort()
  } catch {
    return
  }
  // What the destination's own archives hold counts too (read once, and only when there is an archive to bring over).
  let toKeys: Set<string> | null = null
  for (const n of names) {
    const to = join(toArchive, n)
    if (existsSync(to)) continue
    const from = join(fromArchive, n)
    if (toKeys === null) {
      toKeys = archiveKeys(toArchive)
      for (const k of keys) toKeys.add(k)
    }
    const lines = readFileSync(from, 'utf8').split('\n')
    let changed = false
    const out: string[] = []
    let kept = 0
    for (const l of lines) {
      if (!l.trim()) { out.push(l); continue }
      if (toKeys.has(lineKey(l))) { changed = true; continue }
      kept++
      try {
        const scanned = JSON.stringify(history.webLine(JSON.parse(l)))
        if (scanned !== l) changed = true
        out.push(scanned)
      } catch {
        out.push(l)
      }
    }
    if (kept === 0 && changed) continue // every line is already there
    mkdirSync(toArchive, { recursive: true })
    const meta = from.replace(/\.jsonl$/, '.meta.json')
    const metaTo = to.replace(/\.jsonl$/, '.meta.json')
    if (changed) writeFileAtomicSync(to, out.filter((l, i) => l.trim() || i === out.length - 1).join('\n'))
    else {
      writeFileAtomicSync(to, readFileSync(from, 'utf8'))
      if (existsSync(meta) && !existsSync(metaTo)) writeFileAtomicSync(metaTo, readFileSync(meta, 'utf8'))
    }
  }
}
