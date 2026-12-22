// The roster: which bots a harness home has, read the same way by every caller.
//
// A bot is declared by one file, `<home>/bots/<name>.env`. Every file there whose name
// ends in `.env` is a declaration, and nothing else is. A folder of bot brains
// (`--bots-dir`) can add bots that have no declaration. Callers differ in order, in what
// an unreadable folder or file means, and in what they read: those are options here, so
// each caller says which it wants. The parsing is pure; the reading takes the file system
// as a parameter, with the real one as the default.

import { readdirSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { INSTRUCTIONS_FILES } from '../brain/instructions-file.ts'
import { expandTilde, isDir } from '../lib/core/paths.ts'
import { boardSpaces } from '../board/index.ts'
import { deliveryOf } from '../schedules/names.ts'
import { botsDirOf, readDeclared } from '../lib/core/declared.ts'

// --- one declaration ----------------------------------------------------------

/** A bot's tmux session: its TMUX_SESSION, or else its name. */
export function sessionOf(name: string, env: Readonly<Record<string, string | undefined>>): string {
  return env.TMUX_SESSION || name
}

// --- every bot: declared, and in a folder of brains ---------------------------

export interface RosterOpts {
  /** A folder of bot brains: each subfolder with a schedules/ folder or an instructions file is a bot. */
  botsDir?: string
  seeyouraiHome?: string
  /** Also the bots declared in `<seeyouraiHome>/bots`. */
  includeDeclared?: boolean
  /** A declared agent to leave out, whatever its folder is called (host/gate.ts rosterFor). */
  leaveOut?: string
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
      if (name === opts.leaveOut) { refs.delete(dir); continue }
      const had = refs.get(dir)
      const followed = deliveryOf(env) === 'type' ? undefined : name
      if (had) had.followed ??= followed
      else refs.set(dir, { name, dir, session: sessionOf(name, env), followed })
    }
  }

  for (const r of refs.values()) boardSpaces.noteBot(r.dir, r.name)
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

/** Every bot declared on this computer, by name. */
export function declaredNames(botsDir: string): string[] {
  try {
    return readdirSync(botsDir).filter(f => f.endsWith('.env') && !f.startsWith('.')).map(f => f.slice(0, -4)).sort()
  } catch {
    return []
  }
}
