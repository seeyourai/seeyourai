// The roster: which bots a harness home has, read the same way by every caller.
//
// A bot is declared by one file, `<home>/bots/<name>.env`. Every file there whose name
// ends in `.env` is a declaration, and nothing else is. A folder of bot brains
// (`--bots-dir`) can add bots that have no declaration. Callers differ in order, in what
// an unreadable folder or file means, and in what they read: those are options here, so
// each caller says which it wants. The parsing is pure; the reading takes the file system
// as a parameter, with the real one as the default.

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseEnvFile, type EnvRecord } from './env-file.ts'
import { INSTRUCTIONS_FILES } from './instructions-file.ts'
import { expandTilde, isDir } from '../core/paths.ts'
import { noteBot } from './board-spaces.ts'
import { deliveryOf } from './schedule-runs.ts'

// --- one declaration ----------------------------------------------------------

/** Where a home keeps its bots' declarations. */
export function botsDirOf(home: string): string {
  return join(home, 'bots')
}

/** A bot's declaration file. */
export function botEnvPath(botsDir: string, name: string): string {
  return join(botsDir, `${name}.env`)
}

/** A bot's tmux session: its TMUX_SESSION, or else its name. */
export function sessionOf(name: string, env: Readonly<Record<string, string | undefined>>): string {
  return env.TMUX_SESSION || name
}

// --- the declarations in a folder ---------------------------------------------

export interface DeclaredFile {
  name: string
  envPath: string
}

export interface Declared extends DeclaredFile {
  env: EnvRecord
}

export interface ListOpts {
  /** true: in file-name order ('a-b.env' comes before 'a.env'); false: in the order the folder lists them. */
  sort: boolean
}

export interface RosterFs {
  readdir(dir: string): Promise<string[]>
  readFile(path: string): Promise<string>
}

const realFs: RosterFs = { readdir: dir => readdir(dir), readFile: path => readFile(path, 'utf8') }

/** The declarations among a folder's entries. */
export function declaredFilesIn(botsDir: string, entries: readonly string[], o: ListOpts): DeclaredFile[] {
  const files = entries.filter(f => f.endsWith('.env'))
  if (o.sort) files.sort()
  return files.map(f => ({ name: f.slice(0, -'.env'.length), envPath: join(botsDir, f) }))
}

/** The declarations in `botsDir`, or null when the folder cannot be read. */
export async function declaredFiles(botsDir: string, o: ListOpts & { fs?: Pick<RosterFs, 'readdir'> }): Promise<DeclaredFile[] | null> {
  const entries = await (o.fs ?? realFs).readdir(botsDir).catch(() => null)
  return entries === null ? null : declaredFilesIn(botsDir, entries, o)
}

/**
 * Each declaration with its settings, or null when the folder cannot be read.
 * `unreadable` is what a file that cannot be read becomes: left out ('skip'), no
 * settings ('empty'), or the whole read fails ('throw').
 */
export async function readDeclared(
  botsDir: string,
  o: ListOpts & { unreadable: 'skip' | 'empty' | 'throw'; fs?: RosterFs },
): Promise<Declared[] | null> {
  const fs = o.fs ?? realFs
  const files = await declaredFiles(botsDir, { sort: o.sort, fs })
  if (files === null) return null
  const out: Declared[] = []
  for (const f of files) {
    let text: string | null
    if (o.unreadable === 'throw') text = await fs.readFile(f.envPath)
    else text = await fs.readFile(f.envPath).catch(() => (o.unreadable === 'empty' ? '' : null))
    if (text !== null) out.push({ ...f, env: parseEnvFile(text) })
  }
  return out
}

// --- every bot: declared, and in a folder of brains ---------------------------

export interface RosterOpts {
  /** A folder of bot brains: each subfolder with a schedules/ folder or an instructions file is a bot. */
  botsDir?: string
  seeyouraiHome?: string
  /** Also the bots declared in `<seeyouraiHome>/bots`. */
  includeDeclared?: boolean
  hasSession: (session: string) => Promise<boolean>
}

export interface BotRef {
  name: string
  dir: string
  session: string
  /** Its name in the harness's own files, if its schedules are followed. */
  followed?: string
}

export interface RosterBot extends BotRef {
  running: boolean
}

// A subfolder is a bot brain if it has a schedules/ folder or an instructions file
// (AGENTS.md, or CLAUDE.md in a bot made before AGENTS.md).
async function looksLikeBot(dir: string): Promise<boolean> {
  if (await isDir(join(dir, 'schedules'))) return true
  for (const f of INSTRUCTIONS_FILES) if (await Bun.file(join(dir, f)).exists()) return true
  return false
}

/** Every bot, in name order. A brain that is also declared is one bot, named by its declaration. */
export async function botRefs(opts: Omit<RosterOpts, 'hasSession'>): Promise<BotRef[]> {
  const refs = new Map<string, BotRef>() // keyed by dir, so declared+scanned don't double up

  if (opts.botsDir) {
    const base = expandTilde(opts.botsDir)
    const entries = await readdir(base).catch(() => [] as string[])
    for (const entry of entries.sort()) {
      const dir = join(base, entry)
      if ((await isDir(dir)) && (await looksLikeBot(dir))) refs.set(dir, { name: entry, dir, session: entry })
    }
  }

  if (opts.includeDeclared && opts.seeyouraiHome) {
    const home = opts.seeyouraiHome
    for (const { name, env } of (await readDeclared(botsDirOf(home), { sort: true, unreadable: 'throw' })) ?? []) {
      const dir = expandTilde(env.BOT_DIR || join(home, 'checkouts', name))
      const had = refs.get(dir)
      const followed = deliveryOf(env) === 'type' ? undefined : name
      if (had) had.followed ??= followed
      else refs.set(dir, { name, dir, session: sessionOf(name, env), followed })
    }
  }

  for (const r of refs.values()) noteBot(r.dir, r.name)
  return [...refs.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** One bot by name, from the same list. */
export async function resolveBotRef(name: string, opts: Omit<RosterOpts, 'hasSession'>): Promise<BotRef | null> {
  return (await botRefs(opts)).find(r => r.name === name) ?? null
}

/** Every bot and whether its session is running, in name order. */
export async function botRoster(opts: RosterOpts): Promise<RosterBot[]> {
  // Asked together: one look at the sessions answers them all (lib/system/tmux.ts hasSession).
  const refs = await botRefs(opts)
  const running = await Promise.all(refs.map(ref => opts.hasSession(ref.session)))
  return refs.map((ref, i) => ({ ...ref, running: running[i]! }))
}

export interface DeclaredBrief { name: string; provider: 'claude' | 'ollama'; running: boolean }

/** This home's bots, as declared: which provider, and whether each is running. */
export async function declaredBots(seeyouraiHome: string, hasSession: (s: string) => Promise<boolean>): Promise<DeclaredBrief[]> {
  const bots = (await readDeclared(botsDirOf(seeyouraiHome), { sort: true, unreadable: 'empty' })) ?? []
  return Promise.all(bots.map(async ({ name, env }) => (
    { name, provider: env.BOT_PROVIDER === 'ollama' ? 'ollama' as const : 'claude' as const, running: await hasSession(sessionOf(name, env)).catch(() => false) }
  )))
}
