// Where the Steward's folder goes, and the one-time move of an older Steward's folder there.
//
// A plain brain keeps every agent, the Steward too, at `<brain>/agents/<id>` (docs/BRAIN.md). A one-repo brain (a git
// repository with `shared/memory/MEMORY.md`, brainRepoAt) keeps its agents beside `shared/` as `<top>/<name>`, and
// they import the shared memory. A Steward there joins it the same way: `<top>/host-<computer>`, named after this
// computer (not after the agent, `host`, which every computer's Steward has), so several computers sharing one brain
// each keep their own. A generic hostname (macbook-pro, ubuntu…), or one taken here or on the brain's remote, gets
// this computer's ID tag (`host-macbook-pro-1a2b3c`). It imports the shared memory and has GIT_SYNC on, so the brain
// repo tracks it, with its own state (.watchdog, .mcp.json, settings.local.json) in its .gitignore. Mail stays off.
// Only a brain root that is the repo's top, or directly in it, counts (brainRepoOf), never one nested deeper.
//
// A Steward made before this, in such a brain, is at `<brain>/agents/<id>` and untracked. moveHostFolder moves it, while
// it is down, in steps that are each safe to run again (a stop at any point is finished by the next run):
//   1. note the target in `<seeyourai home>/host-folder-move`, so a stop right after the rename still knows where it went;
//   2. rename the folder (one step, same disk) and leave a link `agents/<id> -> <top>/host-<computer>`; if the link
//      cannot be made it is renamed back, and if even that fails the note is kept and nothing more is done (conflict);
//   3. move Claude Code's session folder to the new name (both there: both left);
//   4. record it in git: the link is kept out of git, anything already tracked at the old path moves (agents/folder-move.ts);
//   5. add the shared-memory import to its instructions, unless it is there (a linked instructions file is left),
//      and its own state to its .gitignore;
//   6. last, point BOT_DIR at the new folder and set GIT_SYNC=auto, in one write; the note is removed, and the
//      Steward's ID is recorded as moved, so one the owner moves back by hand stays where they put it.
// Steps 2–4 run only under the brain repo's lock: held too long, the move waits for the next run, never goes ahead.
// A running Steward is never moved, a half-done move included. Nothing is copied or deleted. A plain brain, a Steward at any other place, and a Steward already moved are not touched.

import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { lstat, readFile, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { hostname as osHostname } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { agentsDirOf, brainRepoOf, brainRoot, sharedMemoryImport } from '../brain/brain-root.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { escapeCwd, projectsRoot as defaultProjectsRoot } from '../lib/core/transcript.ts'
import { AGENT_FOLDER_RE, recordMoveInGit, type MoveResult, botBusy, BotBusyError, withBotLock, sessionOf } from '../agents/index.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { readBotNames } from '../agents/names.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/core/env-file.ts'
import { instructionsFileIn } from '../brain/instructions-file.ts'
import { isMaintainerEnv } from './role.ts'
import { execCapture } from '../lib/core/proc.ts'
import { tryWithRepoLock } from '../lib/core/repo-lock.ts'
import { COMPUTER_ID_FILE, computerIdOf } from '../lib/system/computer-id.ts'
import { hasSession as tmuxHasSession } from '../lib/system/tmux.ts'

export const HOST_FOLDER_PREFIX = 'host-'
/** In the seeyourai home: where a move in progress is going (step 1). */
export const HOST_MOVE_NOTE = 'host-folder-move'
/** In the seeyourai home: the ID of the Steward that was moved, so one the owner moved back is not moved again. */
export const HOST_MOVED_MARK = 'host-folder-moved'

/** This computer's name as a folder name: the hostname's first label, lower case, letters, digits and dashes. */
export function hostFolderSlug(hostname: string): string {
  const s = (hostname.split('.')[0] ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '')
  return s || 'computer'
}

/** Hostnames many computers have out of the box (a model name, a distribution's default): not enough to tell two apart. */
const GENERIC_HOSTNAME = /^(?:(?:macbook|imac|mac|mini|studio|pro|air)(?:-(?:macbook|imac|mac|mini|studio|pro|air))*|localhost|computer|desktop|laptop|pc|workstation|server|host|linux|ubuntu|debian|fedora|raspberrypi|archlinux|pop-os|penguin)(?:-\d+)?$/

/** Is this folder name (hostFolderSlug) one that many computers share? */
export const genericHostSlug = (slug: string): boolean => GENERIC_HOSTNAME.test(slug)

/** The short tag a computer ID gives a folder name: its first 6 hex digits, or '' for no ID. */
export const computerTag = (computerId: string | null | undefined): string => /^host_([0-9a-f]{6})/.exec(computerId ?? '')?.[1] ?? ''

/**
 * The Steward's folder in the one-repo brain at `top`: `host-<computer>`. When that name is a generic one (macbook-pro,
 * ubuntu…) or is `taken` (here or on the brain's remote), the computer ID's tag is added (`host-<computer>-<tag>`),
 * which is the same each time on this computer and differs between computers; then `-2`, `-3`… if even that is taken.
 */
export function hostFolderFor(top: string, hostname: string, taken: (path: string) => boolean, computerId?: string | null): string {
  const slug = hostFolderSlug(hostname)
  const bare = join(top, `${HOST_FOLDER_PREFIX}${slug}`)
  if (!genericHostSlug(slug) && !taken(bare)) return bare
  const tag = computerTag(computerId)
  const base = tag ? `${bare}-${tag}` : bare
  if (!taken(base)) return base
  for (let i = 2; i < 100; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`
  throw new Error(`no free folder for the Steward in ${top}: ${basename(base)}, ${basename(base)}-2… are all taken`)
}

/** The top of the one-repo brain this install uses, or null for a plain brain (the Steward then lives in agents/<id>). */
export function hostBrainTop(seeyouraiHome: string, env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  return brainRepoOf(brainRoot(seeyouraiHome, env))
}

/** Is something at this path (a folder, a file, a link, even a broken one)? */
export const pathTaken = (p: string): boolean => lstatSync(p, { throwIfNoEntry: false }) !== undefined

/**
 * The names at the top of the brain repo's remote branch (its upstream, else origin's default branch), as of the last
 * fetch: another computer's Steward folder that is pushed but not pulled here yet. Empty when there is no remote.
 */
export async function remoteTopNames(top: string): Promise<Set<string>> {
  for (const ref of ['@{upstream}', 'refs/remotes/origin/HEAD']) {
    const r = await execCapture(['git', '-C', top, 'ls-tree', '--name-only', ref], { timeoutMs: 10_000 })
    if (r.code === 0) return new Set(r.stdout.split('\n').map(l => l.trim()).filter(Boolean))
  }
  return new Set()
}

/** Taken here or on the brain's remote: what hostFolderFor must not pick. */
export async function hostFolderTaken(top: string): Promise<(path: string) => boolean> {
  const remote = await remoteTopNames(top)
  return p => pathTaken(p) || (dirname(p) === top && remote.has(basename(p)))
}

/** What a Steward's folder in a brain repo keeps out of git: this computer's own state, and its .mcp.json (an entry can hold a key). */
export const HOST_GITIGNORE_LINES = ['/.watchdog/', '/.mcp.json', '/.claude/settings.local.json'] as const
export const HOST_GITIGNORE = `${HOST_GITIGNORE_LINES.join('\n')}\n`

/** Adds the lines HOST_GITIGNORE_LINES to `<dir>/.gitignore` that it does not have. Returns whether it changed. */
export async function ensureHostIgnores(dir: string): Promise<boolean> {
  const path = join(dir, '.gitignore')
  const text = await readFile(path, 'utf8').catch(() => '')
  const have = new Set(text.split('\n').map(l => l.trim()))
  const add = HOST_GITIGNORE_LINES.filter(l => !have.has(l) && !have.has(l.replace(/\/$/, '')))
  if (!add.length) return false
  await writeFile(path, `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${add.join('\n')}\n`)
  return true
}

/** The lines a Steward in a one-repo brain imports, after the rest of its instructions (as bot-new's renderAgentsMd writes them). */
export function hostImportLines(dir: string, top: string): string[] {
  const shared = sharedMemoryImport(dir, top)
  return shared ? ['@memory/MEMORY.md', shared] : []
}

// --- the move --------------------------------------------------------------------------

const real = (p: string): Promise<string | null> => realpath(p).then(r => r, () => null)
const realSync = (p: string): string | null => { try { return realpathSync(p) } catch { return null } }
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const kind = async (p: string): Promise<'dir' | 'link' | 'other' | null> => {
  try {
    const s = await lstat(p)
    return s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'dir' : 'other'
  } catch { return null }
}

/** What there is to move: the Steward whose BOT_DIR is exactly `<brain>/agents/<id>` in a one-repo brain. */
interface Pending { name: string; envPath: string; env: Record<string, string>; id: string; brain: string; top: string }

function pendingHost(home: string, brain: string): Pending | null {
  const top = brainRepoOf(brain)
  if (!top) return null // a plain brain: agents/<id> is the Steward's place
  const bot = readBotNames(home).find(b => b.maintainer)
  if (!bot) return null
  const envPath = botEnvPath(botsDirOf(home), bot.name)
  let env: Record<string, string>
  try { env = parseEnvFile(readFileSync(envPath, 'utf8')) as Record<string, string> } catch { return null }
  if (!isMaintainerEnv(env) || !env.BOT_DIR) return null
  const dir = resolve(expandTilde(env.BOT_DIR))
  const id = basename(dir)
  if (!AGENT_FOLDER_RE.test(id)) return null
  const moved = (() => { try { return readFileSync(join(home, HOST_MOVED_MARK), 'utf8').trim() } catch { return '' } })()
  if (moved && moved === (env.BOT_ID ?? '').trim()) return null // moved once; back here by the owner's hand
  const agents = realSync(agentsDirOf(brain))
  if (!agents || realSync(dirname(dir)) !== agents) return null // a folder the owner chose, or already moved
  return { name: bot.name, envPath, env, id, brain, top }
}

/** The Steward that still waits to move (its name), for `seeyourai migrate` to say. */
export function pendingHostMove(home: string, brain: string = brainRoot(home)): string | null {
  return pendingHost(home, brain)?.name ?? null
}

/**
 * A stopped move, in plain words, or null when none is. Read only (no lock, no changes), so `seeyourai migrate` can
 * name what the watchdog's log alone said: what is at the old path, where the note points, what the owner can do.
 */
export function hostMoveConflict(home: string, brain: string = brainRoot(home)): string | null {
  const p = pendingHost(home, brain)
  if (!p) return null
  const oldP = join(agentsDirOf(p.brain), p.id)
  const at = `agents/${p.id}`
  let st
  try { st = lstatSync(oldP) } catch { return null }
  const noted = (() => { try { return readFileSync(join(home, HOST_MOVE_NOTE), 'utf8').trim() } catch { return '' } })()
  const point = noted && pathTaken(noted) ? `; ${HOST_MOVE_NOTE} in the seeyourai home says the Steward's folder is ${basename(noted)}` : ''
  if (st.isSymbolicLink()) {
    const target = realSync(oldP)
    const realTop = realSync(p.top) ?? p.top
    let ok = false
    try { ok = !!target && dirname(target) === realTop && basename(target).startsWith(HOST_FOLDER_PREFIX) && lstatSync(target).isDirectory() } catch { /* not ok */ }
    return ok ? null : `${p.name}: its move is stopped: ${at} is a link that does not lead to a host- folder in the brain${point}. Nothing was changed. Point the link at the Steward's real folder (or remove it), then run seeyourai migrate`
  }
  if (!st.isDirectory()) return `${p.name}: its move is stopped: ${at} is a file, not a folder${point}. Nothing was changed. Move it away, then run seeyourai migrate`
  if (noted && pathTaken(noted)) return `${p.name}: its move is stopped: ${at} is a folder, but an earlier move put the Steward's folder at ${basename(noted)} (${HOST_MOVE_NOTE} in the seeyourai home). Nothing was changed. See which of the two holds its memory, keep that one at ${at} (or as the host- folder), then remove the ${HOST_MOVE_NOTE} file and run seeyourai migrate`
  return null
}

/** How long a Steward's launch waits for the brain repo's lock before skipping its move (migrate waits the default 60 s). */
export const LAUNCH_LOCK_WAIT_SEC = 3

export interface HostMoveOpts {
  /** Where `hostname` is read; default the OS's. */
  hostName?: () => string
  /** Where Claude Code keeps its per-folder sessions (default ~/.claude/projects). */
  projectsRoot?: string
  /** How long to wait for the brain repo's lock before giving up until the next run (default 60 s). */
  lockWaitSec?: number
  /** Tests: runs between the rename and the link (something made at the old path then). */
  afterRename?: () => Promise<void>
  dry?: boolean
}

/** The move itself, for a Steward that is down. Never throws; a failed step leaves BOT_DIR as it was, so it is tried again. */
async function moveHost(home: string, p: Pending, o: HostMoveOpts): Promise<MoveResult> {
  const dry = !!o.dry
  const notes: string[] = []
  const out = (status: MoveResult['status']): MoveResult => ({ status, id: p.id, line: [`${p.name}:`, ...(notes.length ? [notes.join('; ')] : [status])].join(' ') })
  const oldP = join(agentsDirOf(p.brain), p.id)
  const noteFile = join(home, HOST_MOVE_NOTE)
  try {
    const realTop = (await real(p.top)) ?? p.top
    let status: MoveResult['status'] = 'repaired'
    // Read before the lock (git reads only): the names another computer's Steward has on the brain's remote.
    const taken = await hostFolderTaken(p.top)
    // Step 1–4 under the brain repo's lock, so a sync never sees the folder half way.
    const body = async (): Promise<{ stop: MoveResult['status'] } | { to: string }> => {
      const was = await kind(oldP)
      let to: string
      if (was === 'link') {
        // Renamed and linked before: the link says where.
        const at = await real(oldP)
        if (!at || dirname(at) !== realTop || !basename(at).startsWith(HOST_FOLDER_PREFIX) || (await kind(at)) !== 'dir') {
          notes.push(`agents/${p.id} is a link that does not lead to a host- folder in the brain; left alone`)
          return { stop: 'conflict' }
        }
        to = join(p.top, basename(at))
      } else if (was === null) {
        // Renamed, not linked yet: the note says where it went.
        const noted = (await readFile(noteFile, 'utf8').catch(() => '')).trim()
        if (!noted || dirname(noted) !== realTop || (await kind(noted)) !== 'dir') {
          notes.push(`no folder at agents/${p.id}, and no note of where it went; nothing moved`)
          return { stop: 'failed' }
        }
        to = join(p.top, basename(noted))
        if (dry) notes.push(`would link agents/${p.id} to ${basename(to)}`)
        else {
          await symlink(relative((await real(agentsDirOf(p.brain)))!, noted), oldP)
          notes.push(`linked agents/${p.id} to ${basename(to)}`)
        }
      } else if (was === 'dir') {
        // A note naming a folder that is there: a move whose undo failed (below). Which of the two is the Steward's
        // memory is for the owner to settle; moving this one too would leave the real one behind.
        const noted = (await readFile(noteFile, 'utf8').catch(() => '')).trim()
        if (noted && (await kind(noted)) !== null) {
          notes.push(`agents/${p.id} is a folder, but an earlier move put the Steward's folder at ${basename(noted)} (${HOST_MOVE_NOTE} in the seeyourai home says so); nothing moved: see which one holds its memory, then remove the note`)
          return { stop: 'conflict' }
        }
        // A dry run makes no computer ID: it reads the one there is.
        to = hostFolderFor(p.top, (o.hostName ?? osHostname)(), taken, dry ? (() => { try { return readFileSync(join(home, COMPUTER_ID_FILE), 'utf8').trim() } catch { return null } })() : computerIdOf(home))
        if (dry) {
          notes.push(`would move agents/${p.id} to ${basename(to)} and leave a link`)
          return { to }
        }
        await writeFile(noteFile, `${join(realTop, basename(to))}\n`, { mode: 0o600 })
        try {
          await rename(oldP, to) // one step, same disk; another disk fails here with nothing changed
        } catch (e) {
          await rm(noteFile, { force: true })
          throw e
        }
        let linked = false
        try {
          await o.afterRename?.()
          await symlink(relative((await real(agentsDirOf(p.brain)))!, (await real(to))!), oldP)
          linked = (await real(oldP)) === (await real(to))
          if (!linked) await unlink(oldP).catch(() => {})
        } catch { /* put back below */ }
        if (!linked) {
          // Put it back: a folder with no old name is the worse state. Only when that worked is the note removed;
          // when it did not (something is at agents/<id> now), the note keeps where the Steward's folder is.
          const undone = await rename(to, oldP).then(() => true, () => false)
          if (undone) {
            await rm(noteFile, { force: true })
            notes.push(`agents/${p.id} could not be linked; it stays where it was`)
            return { stop: 'failed' }
          }
          notes.push(`agents/${p.id} could not be linked, and could not be put back because something else is there now; the Steward's folder is ${basename(to)} (kept in ${HOST_MOVE_NOTE}); nothing more is done until the owner settles it`)
          return { stop: 'conflict' }
        }
        status = 'moved'
        notes.push(`moved agents/${p.id} to ${basename(to)}; agents/${p.id} is a link to it`)
      } else {
        notes.push(`agents/${p.id} is not a folder; left alone`)
        return { stop: 'conflict' }
      }
      // Its Claude Code sessions, named after the real path.
      const root = o.projectsRoot ?? defaultProjectsRoot()
      const toReal = (await real(to)) ?? join(realTop, basename(to))
      const toKey = join(root, escapeCwd(toReal))
      const ra = (await real(agentsDirOf(p.brain))) ?? agentsDirOf(p.brain)
      const from = [...new Set([join(ra, p.id), oldP].map(escapeCwd))].map(k => join(root, k)).find(f => f !== toKey && existsSync(f))
      if (from && existsSync(toKey)) notes.push(`its sessions are in two places (${basename(from)} and ${basename(toKey)}); both left as they are`)
      else if (from && dry) notes.push('would move its Claude Code sessions to the new name')
      else if (from) {
        try { await rename(from, toKey) } catch (e) { throw new Error(`its Claude Code sessions could not be moved (${msg(e)}); the rest was not done`) }
        notes.push('moved its Claude Code sessions to the new name')
      }
      const g = await recordMoveInGit(join(ra, p.id), join(realTop, basename(to)), dry, { old: `agents/${p.id}`, commit: `Move the Steward's folder ${p.id} to ${basename(to)}` })
      if (g) notes.push(g)
      return { to }
    }
    let r: Awaited<ReturnType<typeof body>>
    if (dry) r = await body()
    else {
      // Never without the lock: a sync must not see the folder half way. Held too long (a sync, or a stale lock): not now.
      const l = await tryWithRepoLock(p.top, body, { waitSec: o.lockWaitSec })
      if (!l.locked) {
        notes.push(`the brain repo is locked (${l.lock}); nothing moved, it is tried again at its next start`)
        return out('failed')
      }
      r = l.value
    }
    if ('stop' in r) return out(r.stop)
    const to = r.to
    // Step 5: the shared-memory import, as a new Steward in this brain gets it.
    const lines = hostImportLines(to, p.top)
    const file = dry ? null : instructionsFileIn(to)
    if (lines.length && file && !(await lstat(join(to, file))).isSymbolicLink()) {
      const path = join(to, file)
      const text = await readFile(path, 'utf8')
      const have = new Set(text.split('\n').map(l => l.trim()))
      const add = lines.filter(l => !have.has(l))
      if (add.length) {
        await writeFileAtomic(path, `${text}${text.endsWith('\n') ? '' : '\n'}\n${add.join('\n')}\n`, { mode: (await lstat(path)).mode & 0o7777 })
        notes.push(`${file} now imports the brain's shared memory`)
      }
    } else if (dry && lines.length) notes.push('would add the shared-memory import to its instructions')
    // Its own state stays out of the brain repo once GIT_SYNC is on.
    if (dry) notes.push('would keep its own state (.watchdog, .mcp.json, settings.local.json) out of git')
    else if (await ensureHostIgnores(to)) notes.push('its .gitignore keeps its own state out of git')
    // Step 6: BOT_DIR and GIT_SYNC together, last.
    if (dry) notes.push('would point BOT_DIR at the new folder and turn GIT_SYNC on')
    else {
      const text = await readFile(p.envPath, 'utf8')
      const next = setLiveEnvLine(setLiveEnvLine(text, 'BOT_DIR', to), 'GIT_SYNC', 'auto')
      await writeFileAtomic(p.envPath, next, { mode: (await lstat(p.envPath)).mode & 0o7777 })
      await rm(noteFile, { force: true })
      if (p.env.BOT_ID) await writeFile(join(home, HOST_MOVED_MARK), `${p.env.BOT_ID.trim()}\n`)
      notes.push(`BOT_DIR now points at ${basename(to)}, and GIT_SYNC is on`)
    }
    return out(status)
  } catch (e) {
    notes.push(`not finished (${msg(e)}); it is tried again at its next start`)
    return out('failed')
  }
}

export interface HostMoveDeps extends HostMoveOpts {
  brain?: string
  hasSession?: (session: string) => Promise<boolean>
  /** Is something being done to it right now (its start/stop/restart lock)? */
  busy?: (home: string, name: string) => Promise<string | null>
}

/**
 * For `seeyourai migrate`: moves this install's Steward to `<top>/host-<computer>` when the brain is one repo and the
 * Steward is still at `<brain>/agents/<id>`. null = nothing to do. A running Steward is left for its next start.
 */
export async function moveHostFolder(home: string, o: HostMoveDeps = {}): Promise<MoveResult | null> {
  const brain = o.brain ?? brainRoot(home)
  const p = pendingHost(home, brain)
  if (!p) return null
  const has = o.hasSession ?? tmuxHasSession
  const one = async (): Promise<MoveResult> => {
    // Every state, a half-done move too: a running Steward is never moved under it.
    const busy = o.busy ? await o.busy(home, p.name).catch(() => 'busy') : o.dry ? await botBusy(home, p.name).catch(() => 'busy') : null
    if ((await has(sessionOf(p.name, p.env)).catch(() => true)) || busy) return { status: 'running', id: p.id, line: `${p.name}: running; its folder moves the next time it starts` }
    return moveHost(home, p, o)
  }
  try {
    return o.dry || o.busy ? await one() : await withBotLock(home, p.name, 'restart', one, 0)
  } catch (e) {
    return e instanceof BotBusyError || /cannot take the lock/.test(msg(e))
      ? { status: 'running', id: p.id, line: `${p.name}: being started or stopped; its folder moves the next time it starts` }
      : { status: 'failed', id: p.id, line: `${p.name}: ${msg(e)}` }
  }
}

/**
 * Called by the watchdog before each launch, while its agent is down: moves the Steward's folder if it waits to move.
 * Never throws, never stops a launch. True when BOT_DIR changed (the caller then reads the declaration again).
 */
export async function moveHostAtLaunch(home: string, envPath: string | undefined, log: (s: string) => Promise<unknown>, o: HostMoveOpts & { brain?: string } = {}): Promise<boolean> {
  try {
    if (!envPath) return false
    const p = pendingHost(home, o.brain ?? brainRoot(home))
    if (!p || resolve(p.envPath) !== resolve(envPath)) return false // not the Steward, or nothing to move
    // A short wait: a stale lock must not delay every start by a minute; the move is tried at the next start.
    const r = await moveHost(home, p, { lockWaitSec: LAUNCH_LOCK_WAIT_SEC, ...o })
    await log(`host folder: ${r.line}`)
    return r.status === 'moved' || r.status === 'repaired'
  } catch (e) {
    await log(`host folder: could not check (${msg(e)})`).catch(() => {})
    return false
  }
}
