// Git sync, two ways. autosync() runs on the cron tick next to a live session: commit and
// push, and fetch/rebase only when a push is rejected. The watchdog's runs at a restart,
// when there is no live session, so it always fetches and rebases first.

import { join } from 'node:path'
import { writeFile, rm } from 'node:fs/promises'
import type { Logger } from '../lib/core/log.ts'
import { timestamp } from '../lib/core/log.ts'
import { syncDue } from '../lib/core/sync-interval.ts'
import { withRepoLock } from '../lib/core/repo-lock.ts'
import {
  addAll,
  commitScoped,
  currentBranch,
  fetchQuiet,
  hadRemote,
  hasLocalChanges,
  hasTrackedChanges,
  untrackedFiles,
  addAllExcluding,
  deletedTracked,
  blobSizes,
  hashObject,
  hashObjects,
  hasRemote,
  pushQuiet,
  rebaseAbort,
  rebaseAutostash,
  shortHead,
  topLevel,
  unpushedCommits,
} from '../lib/core/git.ts'
import { isDir } from '../lib/core/paths.ts'
import { execCapture } from '../lib/core/proc.ts'
import { stat } from 'node:fs/promises'
import { legacyPathOf } from './brain-root.ts'
import { findHeld, findHeldDeletions, isHeldDeletion, readAllow, readHeld, saveHeld, type Held } from './brain-guard.ts'
import { relative } from 'node:path'
import { realpath } from 'node:fs/promises'

/** How sync tells the owner something. The harness passes its own (commands/sync-context.ts syncNotice). */
export interface SyncNotice {
  /** Sends one message to the owner; true when it went. */
  notify: (message: string) => Promise<boolean>
  /** This computer's short name. */
  hostName: () => Promise<string>
  /** How a message names the agent and the computer. */
  identity: (botName: string, host: string) => string
}

/** What reading the brain's state needs of an agent. The harness's BotContext fits as it is. */
export interface SyncContext {
  botDir: string
  botName: string
  stateDir: string
  gitSync: string
  /** GIT_SYNC_EVERY as written (`1m`, `1h`, `1d`, minutes); unset = hourly (lib/core/sync-interval.ts). */
  gitSyncEvery?: string
}

/** What saving the brain needs: also how to reach the owner. Required, so no caller can forget it and lose an alarm (commands/sync-context.ts syncContext adds it). */
export interface SyncRun extends SyncContext {
  notice: SyncNotice
}

/** Should this bot's brain be git-synced? */
export async function botIsGit(botDir: string, gitSync: string): Promise<boolean> {
  if (gitSync === 'off') return false
  const { isInsideWorkTree } = await import('../lib/core/git.ts')
  return isInsideWorkTree(botDir)
}

// New working files (media, archives, big files, state folders) are kept out of the commit and
// warned about once each. Never touches the disk.
interface Guard { held: Held[]; untracked: string[]; released?: string[] }

/**
 * What the guard would hold right now. Read-only: nothing staged, committed, written or reported.
 * When anything is held, deletions of tracked files the rules would also hold are held too (a
 * moved-and-edited image), so the remote keeps the old copy until the owner resolves it.
 */
export async function computeGuard(ctx: SyncContext, extraPaths: string[], now: () => number = Date.now): Promise<Guard> {
  const root = await topLevel(ctx.botDir)
  const untracked = await untrackedFiles(ctx.botDir, ['.', ...extraPaths])
  if (!root) return { held: [], untracked }
  const prefix = relative(root, await realpath(ctx.botDir))
  const pre = prefix ? `${prefix}/` : ''
  // A folder moved from bots/<id> to agents/<id> (agents/folder-move.ts): the same files at the old path
  // are gone from the tree, and a plain look from here does not see them. Seen, a moved file is a move and
  // not a new working file to hold back. Only the new place is committed here; the old one is left as it is.
  const legacy = legacyPathOf(prefix)
  const deleted = await deletedTracked(ctx.botDir, legacy ? [`:(top)${legacy}`] : [])
  const deletedBlobs = new Set(deleted.map(d => d.blob))
  const probe = { deletedBlobs: async () => deletedBlobs, hash: (p: string) => hashObject(ctx.botDir, p) }
  const held = await findHeld(ctx.botDir, root, pre, untracked, probe)
  // The brain-root files are judged by the same rules (name, size, .brain-allow); findHeld
  // skips them above because they sit outside this agent's folder.
  const rootSpecs = extraPaths.filter(p => ROOT_FILES.some(r => p === `:(top)${r}`))
  if (rootSpecs.length) {
    const rootFiles = untracked.filter(f => ROOT_FILES.some(r => f === r || f.startsWith(`${r}/`)))
    held.push(...await findHeld(ctx.botDir, root, '', rootFiles, probe))
  }
  let released: string[] = []
  if (held.length && deleted.length) {
    const heldSet = new Set(held.map(h => h.path))
    const others = untracked.filter(f => !heldSet.has(f) && (!pre || f.startsWith(pre)))
    const reappeared = new Set((await hashObjects(ctx.botDir, others.map(f => join(root, f)))).filter(Boolean))
    const sizes = await blobSizes(ctx.botDir, deleted.map(d => d.blob))
    const r = findHeldDeletions(await readAllow(ctx.botDir), pre, deleted.map(d => ({ ...d, size: sizes.get(d.blob) ?? 0 })), reappeared, [...held], await readHeld(ctx.stateDir), now())
    held.push(...r.held)
    released = r.released
  }
  return { held, untracked, released }
}

// Fails open: if anything in the guard breaks, the sync works as it did before it existed and
// nothing is reported held.
async function holdBackWorkingFiles(ctx: SyncRun, log: Logger, extraPaths: string[], now: () => number): Promise<Guard> {
  let untracked: string[] = []
  try {
    const g = await computeGuard(ctx, extraPaths, now)
    for (const p of g.released ?? []) await log(`released the pin on deleted ${p}: held 24 h; the deletion is committed now`)
    untracked = g.untracked
    const held = g.held
    const fresh = await saveHeld(ctx.stateDir, held)
    for (const h of fresh) await log(`held back from the brain: ${h.path} (${h.reason}); left on disk. Move it to the agent's data folder (see docs/SYNC.md)`)
    if (fresh.length) {
      // One warning per tick, however many files: the count and the first few paths.
      const shown = fresh.slice(0, 3).map(h => h.path).join(', ')
      const more = fresh.length > 3 ? ` and ${fresh.length - 3} more` : ''
      const moved = fresh.some(isHeldDeletion)
        ? '\nSome deleted files were kept on the remote because a similar new file is held back (likely a move).'
        : ''
      const n = ctx.notice
      const host = await n.hostName().catch(() => ctx.botName)
      await n.notify(`⚠️ ${n.identity(ctx.botName, host)}: not committing ${fresh.length} file${fresh.length === 1 ? '' : 's'} to the brain (${shown}${more}).\nMove them to the agent's data folder, or list them in .brain-allow.${moved}`).catch(() => false)
      await log(`warned the owner once: ${fresh.length} new file${fresh.length === 1 ? '' : 's'} held back`)
    }
    return { held, untracked }
  } catch (err) {
    await log(`brain guard failed, syncing without it: ${err instanceof Error ? err.message : String(err)}`).catch(() => {})
    return { held: [], untracked }
  }
}

/** For `brain-check`: held files computed fresh with the same rules, falling back to the last saved list. */
export async function currentHeld(ctx: SyncContext): Promise<Held[]> {
  try {
    if (!(await botIsGit(ctx.botDir, ctx.gitSync))) return await readHeld(ctx.stateDir)
    return (await computeGuard(ctx, await sharedTierPaths(ctx.botDir))).held
  } catch { return readHeld(ctx.stateDir) }
}

const DAY_MS = 24 * 3600_000

/**
 * For `brain-check`: brain-root files (the owner profile, the boards) that have had uncommitted edits for
 * over a day, so the report never says "nothing is held back" while they are not backed up. Looked at from
 * any agent. Held files are listed by currentHeld, not here. Fails to an empty list.
 */
export async function staleRootFiles(ctx: SyncContext, now: number = Date.now()): Promise<{ path: string; days: number }[]> {
  try {
    const root = await topLevel(ctx.botDir)
    if (!root || !(await botIsGit(ctx.botDir, ctx.gitSync))) return []
    const specs = []
    if (await Bun.file(join(root, 'about-you.md')).exists()) specs.push(':(top)about-you.md')
    if (await isDir(join(root, 'boards'))) specs.push(':(top)boards')
    if (!specs.length) return []
    const r = await execCapture(['git', '-C', ctx.botDir, 'ls-files', '--others', '--modified', '--exclude-standard', '--full-name', '-z', '--', ...specs])
    if (r.code !== 0) return []
    const held = new Set((await readHeld(ctx.stateDir)).map(h => h.path))
    const out: { path: string; days: number }[] = []
    for (const f of new Set(r.stdout.split('\0').filter(Boolean))) {
      if (held.has(f)) continue
      const m = await stat(join(root, f)).then(s => s.mtimeMs).catch(() => null)
      if (m !== null && now - m > DAY_MS) out.push({ path: f, days: Math.floor((now - m) / DAY_MS) })
    }
    return out.sort((a, b) => a.path.localeCompare(b.path))
  } catch { return [] }
}

/** The brain-check lines for those files. Empty when there are none. */
export function formatStaleRoot(files: { path: string; days: number }[]): string {
  if (!files.length) return ''
  const shown = files.slice(0, 5).map(f => `  ${f.path}  (changed ${f.days} day${f.days === 1 ? '' : 's'} ago)`)
  const more = files.length > 5 ? [`  and ${files.length - 5} more`] : []
  return [`${files.length} brain-root file${files.length === 1 ? ' has' : 's have'} edits that are not committed, so they are not backed up:`, ...shown, ...more,
    'Any running agent in this brain commits these at its sync; check that one is running and syncing (GIT_SYNC).'].join('\n') + '\n'
}

// Anything to commit once the held files are set aside?
async function hasCommittable(ctx: SyncContext, g: Guard, extraPaths: string[]): Promise<boolean> {
  const heldSet = new Set(g.held.map(h => h.path))
  const keep = g.held.filter(h => isHeldDeletion(h)).map(h => `:(exclude,top,literal)${h.path}`)
  if (await hasTrackedChanges(ctx.botDir, ['.', ...extraPaths, ...keep])) return true
  return g.untracked.some(f => !heldSet.has(f))
}

// Stage everything but the held files, which are never staged. True = go on and commit; false = git
// refused the exclusions, so nothing is committed this tick (a held file is never committed).
async function stageAll(ctx: SyncRun, log: Logger, g: Guard, extraPaths: string[]): Promise<boolean> {
  if (!g.held.length) {
    await addAll(ctx.botDir, extraPaths)
    return true
  }
  if (await addAllExcluding(ctx.botDir, ['.', ...extraPaths], g.held.map(h => h.path))) return true
  await log('could not stage the brain without its held files — nothing committed this tick')
  return false
}

// The pathspecs a commit covers: this agent's folder plus the shared tier, minus held deletions
// (a path-limited commit reads the working tree, so a held deletion must be excluded explicitly).
function commitPaths(g: Guard, extraPaths: string[]): string[] {
  const keep = g.held.filter(h => isHeldDeletion(h)).map(h => `:(exclude,top,literal)${h.path}`)
  return ['.', ...extraPaths, ...keep]
}

async function flagReconcileNeeded(ctx: SyncContext): Promise<void> {
  await writeFile(join(ctx.stateDir, 'RECONCILE_NEEDED'), `${timestamp()}\n`)
}

// Pathspecs a sync covers BEYOND the bot's own folder: a multi-bot brain repo, marked by a
// repo-root `shared/`, has root folders no bot owns. `:(top)` anchors to the repo root. Each is
// checked, because `git add` fails on a pathspec that matches nothing.
async function sharedTierPaths(dir: string): Promise<string[]> {
  const root = await topLevel(dir)
  if (!root) return []
  const paths: string[] = []
  if (await isDir(join(root, 'shared'))) {
    paths.push(':(top)shared')
    if (await isDir(join(root, 'memory'))) paths.push(':(top)memory')
  }
  paths.push(...(await rootFilePaths(dir, root)))
  return paths
}

// What seeyourai itself writes at the brain root, which no agent's folder holds: the owner profile and the
// boards. Exactly these two names, never the root as a whole and never any other file there. Like shared/,
// every agent's sync covers them and the repo lock keeps two from committing at once: with one owner, a
// stopped agent would leave them unsaved.
const ROOT_FILES = ['about-you.md', 'boards']

/** Those of the two that exist, as git paths. None when the agent's folder is the brain root itself (it covers them already). */
export async function rootFilePaths(dir: string, root: string): Promise<string[]> {
  const real = await realpath(dir).catch(() => dir)
  const top = await realpath(root).catch(() => root)
  if (relative(top, real) === '') return []
  const out: string[] = []
  if (await Bun.file(join(root, 'about-you.md')).exists()) out.push(':(top)about-you.md')
  if (await isDir(join(root, 'boards'))) out.push(':(top)boards')
  return out
}

// A push that fails AFTER a clean rebase is not transient (no upstream, auth, protected
// branch). It would retry silently forever, so write a PUSH_FAILED marker and notify once
// per failure streak.
const PUSH_FAILED = 'PUSH_FAILED'

async function notePushFailure(ctx: SyncRun, log: Logger, branch: string): Promise<void> {
  const marker = join(ctx.stateDir, PUSH_FAILED)
  const alreadyFlagged = await Bun.file(marker).exists()
  await writeFile(marker, `${timestamp()} push to origin/${branch} failed\n`)
  if (alreadyFlagged) return // already alerted for this ongoing streak
  // The problem comes first: it is all that shows on a lock screen.
  const n = ctx.notice
  const host = await n.hostName().catch(() => ctx.botName)
  await n.notify(`⚠️ ${n.identity(ctx.botName, host)}: git push to origin/${branch} FAILING\nmemory is committing locally but not reaching GitHub`)
  await log('notified operator: push is failing')
}

async function clearPushFailure(ctx: SyncContext): Promise<void> {
  await rm(join(ctx.stateDir, PUSH_FAILED), { force: true })
}

// A folder with git that never had an origin has nowhere to push, which is not a
// failure. Said once, in the log. One that lost its origin is.
const NO_REMOTE = 'NO_REMOTE'
const HAD_REMOTE = 'HAD_REMOTE'

async function remoteState(ctx: SyncRun, log: Logger): Promise<'has' | 'none' | 'lost' | 'unknown'> {
  const marker = join(ctx.stateDir, NO_REMOTE)
  const has = await hasRemote(ctx.botDir)
  if (has === null) return 'unknown'
  if (has) {
    await rm(marker, { force: true })
    await writeFile(join(ctx.stateDir, HAD_REMOTE), '').catch(() => {})
    return 'has'
  }
  if ((await Bun.file(join(ctx.stateDir, HAD_REMOTE)).exists()) || (await hadRemote(ctx.botDir))) return 'lost'
  await clearPushFailure(ctx)
  if (!(await Bun.file(marker).exists())) {
    await writeFile(marker, `${timestamp()} no origin remote\n`)
    await log('its git repository has no origin remote: changes are committed here and not pushed anywhere')
  }
  return 'none'
}

async function noteLostRemote(ctx: SyncRun, log: Logger): Promise<void> {
  await log('its git repository no longer has an origin remote: memory is NOT reaching GitHub')
  await notePushFailure(ctx, log, await currentBranch(ctx.botDir))
}

/** How long the tick's save waits for one push or fetch: a network that hangs costs a try, not the tick. */
export const NET_TIMEOUT_MS = 30_000

// Push; if the remote advanced, rebase on top and retry (3 attempts). Returns: 0 ok,
// 1 still failing (transient), 2 true conflict. Each push and fetch gives up after NET_TIMEOUT_MS.
export async function pushWithRebase<C extends SyncRun>(ctx: C, log: Logger): Promise<0 | 1 | 2> {
  const remote = await remoteState(ctx, log)
  if (remote === 'none') return 0
  if (remote === 'lost') {
    await noteLostRemote(ctx, log)
    return 1
  }
  const dir = ctx.botDir
  const branch = await currentBranch(dir)

  if (await pushQuiet(dir, 'origin', branch, NET_TIMEOUT_MS)) {
    await log('push ok')
    await clearPushFailure(ctx)
    return 0
  }

  for (let tries = 1; tries <= 3; tries++) {
    await log(`push rejected (remote advanced) — rebase onto origin/${branch}, attempt ${tries}`)
    if (!(await fetchQuiet(dir, 'origin', branch, NET_TIMEOUT_MS))) {
      await log('fetch failed — retry next tick')
      return 1
    }
    if (await rebaseAutostash(dir, 'FETCH_HEAD')) {
      if (await pushQuiet(dir, 'origin', branch, NET_TIMEOUT_MS)) {
        await log('push ok after rebase')
        await clearPushFailure(ctx)
        return 0
      }
    } else {
      await rebaseAbort(dir)
      await log('REBASE CONFLICT — aborted; manual reconcile needed (see docs/SYNC.md)')
      await flagReconcileNeeded(ctx)
      return 2
    }
  }

  await log('push still failing after 3 rebases — will retry next tick')
  await notePushFailure(ctx, log, branch)
  return 1
}

export async function autosync<C extends SyncRun>(ctx: C, log: Logger, now: () => number = Date.now): Promise<void> {
  if (!(await botIsGit(ctx.botDir, ctx.gitSync))) return

  if (await Bun.file(join(ctx.stateDir, 'RECONCILE_INPROGRESS')).exists()) {
    await log('reconcile in progress — skipping autosync this tick')
    return
  }

  const extraPaths = await sharedTierPaths(ctx.botDir)
  if (!(await hasLocalChanges(ctx.botDir, extraPaths))) {
    // A clean tree can still hold commits the agent made itself that never reached the remote.
    const ahead = await unpushedCommits(ctx.botDir)
    if (!ahead) return
    await withRepoLock(ctx.botDir, async () => {
      await log('local commits not on the remote — pushing')
      await pushWithRebase(ctx, log)
    }, log)
    return
  }

  await withRepoLock(
    ctx.botDir,
    async () => {
      const guard = await holdBackWorkingFiles(ctx, log, extraPaths, now)
      if (!(await hasCommittable(ctx, guard, extraPaths))) return
      await log('local changes detected — committing')
      if (!(await stageAll(ctx, log, guard, extraPaths))) return
      const committed = await commitScoped(ctx.botDir, `${ctx.botName}: autosync ${timestamp()}`, commitPaths(guard, extraPaths))
      if (committed) {
        await pushWithRebase(ctx, log)
      } else {
        await log('commit skipped')
      }
    },
    log,
  )
}

const LAST_SYNC_OK = 'last-sync-ok'
const SYNC_TROUBLE = ['PUSH_FAILED', 'RECONCILE_NEEDED', 'RECONCILE_INPROGRESS']

async function readLastOk(ctx: SyncContext): Promise<number | null> {
  const n = Number((await Bun.file(join(ctx.stateDir, LAST_SYNC_OK)).text().catch(() => '')).trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

/** The tick's save: `autosync` once the last good one is older than GIT_SYNC_EVERY (default an hour). A failed or held one is tried again next tick. */
export async function autosyncIfDue<C extends SyncRun>(ctx: C, log: Logger, now: () => number = Date.now): Promise<void> {
  const nowMs = now()
  if (!syncDue({ off: ctx.gitSync === 'off', every: ctx.gitSyncEvery, lastOkMs: await readLastOk(ctx), nowMs })) return
  await autosync(ctx, log, now)
  for (const f of SYNC_TROUBLE) if (await Bun.file(join(ctx.stateDir, f)).exists()) return
  await writeFile(join(ctx.stateDir, LAST_SYNC_OK), String(nowMs)).catch(() => {})
}

/** A save right now, whatever the interval (a restart, `seeyourai agent sync`): same as the restart's save, and it counts as the last good one. */
export async function syncNow<C extends SyncRun>(ctx: C, log: Logger, now: () => number = Date.now): Promise<void> {
  await watchdogSyncRepo(ctx, log, now)
  for (const f of SYNC_TROUBLE) if (await Bun.file(join(ctx.stateDir, f)).exists()) return
  await writeFile(join(ctx.stateDir, LAST_SYNC_OK), String(now())).catch(() => {})
}

export async function watchdogSyncRepo<C extends SyncRun>(ctx: C, log: Logger, now: () => number = Date.now): Promise<void> {
  if (!(await botIsGit(ctx.botDir, ctx.gitSync))) {
    await log('non-git agent — skipping git sync')
    return
  }

  const extraPaths = await sharedTierPaths(ctx.botDir)

  await withRepoLock(
    ctx.botDir,
    async () => {
      const guard = await holdBackWorkingFiles(ctx, log, extraPaths, now)
      if ((await hasCommittable(ctx, guard, extraPaths)) && (await stageAll(ctx, log, guard, extraPaths))) {
        await log('local changes detected — committing')
        const committed = await commitScoped(ctx.botDir, `${ctx.botName}: sync ${timestamp()}`, commitPaths(guard, extraPaths))
        if (!committed) await log('commit skipped')
      }

      const remote = await remoteState(ctx, log)
      if (remote === 'none') return
      if (remote === 'lost') return noteLostRemote(ctx, log)

      // Fetch the branch by name and rebase onto FETCH_HEAD, never `origin/<branch>`: on a case-insensitive
      // disk a differently-cased remote branch (MAIN) shares that tracking ref and can point it elsewhere.
      const branch = await currentBranch(ctx.botDir)
      if (!(await fetchQuiet(ctx.botDir, 'origin', branch))) {
        await log(`could not fetch ${branch} from origin — continuing with current checkout`)
      } else if (await rebaseAutostash(ctx.botDir, 'FETCH_HEAD')) {
        await log(`rebased onto origin/${branch} (${await shortHead(ctx.botDir)})`)
      } else {
        await rebaseAbort(ctx.botDir)
        await log('REBASE CONFLICT at restart — aborted; manual reconcile needed (see docs/SYNC.md)')
        await flagReconcileNeeded(ctx)
      }

      // Push the branch EXPLICITLY. A brain repo's branch often has no upstream, and a bare
      // `git push` then fails in a way the rebase above can never fix.
      if (await pushQuiet(ctx.botDir, 'origin', branch)) {
        await log('push ok')
        await clearPushFailure(ctx)
      } else {
        await log(`push to origin/${branch} FAILED at restart — memory is NOT reaching GitHub`)
        await notePushFailure(ctx, log, branch)
      }
    },
    log,
  )
}
