// The bots a harness home declares: one file, `<home>/bots/<name>.env`, per bot. Every file there whose
// name ends in `.env` is a declaration, and nothing else is. The parsing is pure; the reading takes the
// file system as a parameter, with the real one as the default. agents/roster.ts builds the roster on this.

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseEnvFile, type EnvRecord } from './env-file.ts'
import { expandTilde } from './paths.ts'

/** Where a home keeps its bots' declarations. */
export function botsDirOf(home: string): string {
  return join(home, 'bots')
}

/** A bot's declaration file. */
export function botEnvPath(botsDir: string, name: string): string {
  return join(botsDir, `${name}.env`)
}

/** Where a declared bot without BOT_DIR is cloned. */
export const cloneDir = (home: string, name: string) => join(home, 'checkouts', name)

/** The folder of a declared bot: BOT_DIR, else its clone. Never the harness checkout. */
export function declaredBotDir(home: string, name: string, declared: EnvRecord): string {
  return expandTilde(declared.BOT_DIR || cloneDir(home, name))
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
