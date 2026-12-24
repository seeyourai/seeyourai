// Git sync, two ways. autosync() runs on the cron tick next to a live session: commit and
// push, and fetch/rebase only when a push is rejected. The watchdog's runs at a restart,
// when there is no live session, so it always fetches and rebases first. Neither may cost a file on disk (rebaseOnFetched).

import { join } from 'node:path'
import { appendFile, writeFile, rm } from 'node:fs/promises'
import type { Logger } from '../lib/core/log.ts'
import { timestamp } from '../lib/core/log.ts'
import { syncDue } from '../lib/core/sync-interval.ts'
import { withRepoLock } from '../lib/core/repo-lock.ts'
import {
  CommitNotUndone,
  commitScoped,
  currentBranch,
  fetchQuiet,
  hadRemote,
  hasLocalChanges,
  gitCommonDir,
  addAllExcluding,
  headHas,
  lostByRebase,
  mergeBeside,
  midwaySince,
  stagedChanges,
  withStagedCopy,
  hasRemote,
  headSha,
  pushQuiet,
  rebaseAbort,
  rebaseId,
  canTakeBack,
  rebaseAutostash,
  shortHead,
  topLevel,
  unpushedCommits,
  unpushedHas,
} from '../lib/core/git.ts'
import { isDir } from '../lib/core/paths.ts'
import { execCapture } from '../lib/core/proc.ts'
import { stat } from 'node:fs/promises'
import { isHeldDeletion, readHeld, saveHeld, type Held } from './brain-guard.ts'
import { forOwner, namesOf, tellHeld, type HeldNotice } from './held-told.ts'
import { commitGate, heldOnDisk, type Found, type Saving, type SecretEdit } from './commit-gate.ts'
import { relative } from 'node:path'
import { realpath } from 'node:fs/promises'

/** How sync tells the owner something, and (HeldNotice) the agent and the Steward. The harness passes its own (commands/sync-context.ts syncNotice). */
export interface SyncNotice extends HeldNotice {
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

async function savingOf(ctx: SyncContext, extraPaths: string[]): Promise<Saving> {
  const root = await topLevel(ctx.botDir)
  if (!root) throw new Error('not a git repository')
  const prefix = relative(root, await realpath(ctx.botDir))
  return { botDir: ctx.botDir, stateDir: ctx.stateDir, root, pre: prefix ? `${prefix}/` : '', scope: ['.', ...extraPaths] }
}

/** What a sync would hold back right now, by the same gate. Read-only: nothing staged, committed or reported. */
export async function computeGuard(ctx: SyncContext, extraPaths: string[], now: () => number = Date.now): Promise<Found> {
  const saving = await savingOf(ctx, extraPaths)
  const early = await heldOnDisk(saving)
  return withStagedCopy(ctx.botDir, saving.scope, early.map(h => h.path), async env => {
    const { gate, found } = commitGate(saving, early, now(), env)
    await gate(await stagedChanges(ctx.botDir, saving.scope, env), await headSha(ctx.botDir))
    return found
  })
}

// Held files outside the agent's folder are seen by every agent's sync. Which of them somebody has been told
// about is kept in the repository's git folder, which all of them share and nothing commits.
const SHARED_WARNED = 'seeyourai-held-warned'

async function sharedWarned(ctx: SyncContext): Promise<{ paths: string[]; save: (paths: string[]) => Promise<void> }> {
  const dir = await gitCommonDir(ctx.botDir)
  if (!dir) return { paths: [], save: async () => {} }
  const file = join(dir, SHARED_WARNED)
  const paths = (await Bun.file(file).text().catch(() => '')).split('\0').filter(Boolean)
  return {
    paths,
    save: async next => {
      if (next.join('\0') === paths.join('\0')) return
      if (next.length) await writeFile(file, next.join('\0')).catch(() => {})
      else await rm(file, { force: true }).catch(() => {})
    },
  }
}

async function warnSecretEdits(ctx: SyncRun, log: Logger, edits: SecretEdit[]): Promise<void> {
  if (!edits.length) return
  for (const e of edits) await log(`WARNING: a change to the tracked file ${e.path} adds a secret (${e.kind}); it is committed with the file, not held back`)
  const shown = edits.slice(0, 3).map(e => `${e.path} (${e.kind})`).join(', ')
  const more = edits.length > 3 ? ` and ${edits.length - 3} more` : ''
  const n = ctx.notice
  const host = await n.hostName().catch(() => ctx.botName)
  await n.notify(`🚨 ${n.identity(ctx.botName, host)}: a secret is going into the brain's git repository: ${shown}${more}.\nThe file is already tracked, so the change is not held back. Replace the secret where it was issued, and remove it from the file.`).catch(() => false)
}

async function reportHeld(ctx: SyncRun, log: Logger, pre: string, held: Held[], now: number): Promise<void> {
  const fresh = await saveHeld(ctx.stateDir, held)
  for (const h of fresh) await log(`held back from the brain: ${h.path} (${h.reason}); left on disk. Move it to the agent's data folder (see docs/SYNC.md)`)
  const isShared = (h: Held) => !!pre && !h.path.startsWith(pre)
  const warned = await sharedWarned(ctx)
  const stillWarned = warned.paths.filter(p => held.some(h => h.path === p))
  const news = fresh.filter(h => !isShared(h) || !stillWarned.includes(h.path))
  // One warning per tick, however many files. A secret is the owner's to know; the rest is the agent's to move.
  const n = ctx.notice
  const tellOwner = async (message: string): Promise<boolean> =>
    n.notify(`⚠️ ${n.identity(ctx.botName, await n.hostName().catch(() => ctx.botName))}: ${message}`).catch(() => false)
  const secret = forOwner(news)
  const kept = secret.some(isHeldDeletion) ? '\nSome deleted files were kept on the remote because a similar new file is held back (likely a move).' : ''
  const toldOwner = secret.length > 0 && (await tellOwner(`not committing ${secret.length} file${secret.length === 1 ? '' : 's'} to the brain (${namesOf(secret)}).\nMove them to the agent's data folder, or list them in .brain-allow.${kept}`))
  // Its own avatar is held for its size and stays where it is.
  const movable = (h: Held) => !h.secret && h.own !== 'avatar' && !secret.includes(h)
  const rest = news.filter(movable)
  const toldRest = await tellHeld({ ...n, tellOwner, stateDir: ctx.stateDir, agent: ctx.botName, now }, rest, held.filter(h => movable(h) && !isShared(h)))
  stillWarned.push(...news.filter(h => isShared(h) && (secret.includes(h) ? toldOwner : toldRest)).map(h => h.path))
  if (news.length) await log(`warned once: ${news.length} new file${news.length === 1 ? '' : 's'} held back`)
  await warned.save(stillWarned)
}

const HOUR_MS = 3600_000

/**
 * Leave a marker that this sync is in trouble: SYNC_TROUBLE keeps it from counting as a good one, so the next tick tries
 * again. The owner is told once a streak, as soon as it has lasted `after` ms (from `since`, or the first time it was seen).
 */
async function noteTrouble(ctx: SyncRun, log: Logger, marker: string, now: number, t: { reason: string; message: string; after?: number; since?: number }): Promise<void> {
  const file = join(ctx.stateDir, marker)
  const old = await Bun.file(file).text().catch(() => null)
  const waiting = /^not told, since (\d+)$/m.exec(old ?? '')
  if (old !== null && !waiting) return // already alerted for this ongoing streak
  const since = t.since ?? (waiting ? Number(waiting[1]) : now)
  const tell = now - since >= (t.after ?? 0)
  await writeFile(file, `${timestamp()} ${t.reason}\n${tell ? '' : `not told, since ${since}\n`}`)
  if (!tell) return
  // The problem comes first: it is all that shows on a lock screen.
  const n = ctx.notice
  const host = await n.hostName().catch(() => ctx.botName)
  await n.notify(`⚠️ ${n.identity(ctx.botName, host)}: ${t.message}`).catch(() => false)
  await log(`notified operator: ${t.reason}`)
}

const SAVE_FAILED = 'SAVE_FAILED'

const noteSaveFailure = (ctx: SyncRun, log: Logger, now: number, reason: string, wait: { after?: number; since?: number } = {}): Promise<void> =>
  noteTrouble(ctx, log, SAVE_FAILED, now, { reason, message: `memory is NOT being saved\n${reason}`, ...wait })

const clearSaveFailure = (ctx: SyncContext): Promise<void> => rm(join(ctx.stateDir, SAVE_FAILED), { force: true })

/** There while a sync's own rebase runs, and names it (rebaseId). Left behind, it says the computer went off in the middle: the next sync takes that rebase back, unless somebody did something in it since (canTakeBack). */
async function ourRebase(ctx: SyncContext): Promise<string | null> {
  const dir = await gitCommonDir(ctx.botDir)
  return dir && join(dir, 'seeyourai-rebase')
}

/** Is a merge or rebase waiting to be finished? Then this sync does nothing at all: a rebase of ours, or its abort, would throw that work away. */
async function unfinished(ctx: SyncRun, log: Logger, now: number): Promise<boolean> {
  let since = await midwaySince(ctx.botDir)
  const ours = await ourRebase(ctx)
  if (ours && (await Bun.file(ours).exists())) {
    if (since !== null && (await canTakeBack(ctx.botDir, await Bun.file(ours).text()))) {
      await rebaseAbort(ctx.botDir)
      since = await midwaySince(ctx.botDir)
      await log(since === null ? 'took back a rebase of ours that was cut short' : 'a rebase of ours that was cut short could not be taken back')
    }
    if (since === null) await rm(ours, { force: true })
  }
  if (since === null) return false
  await log('a merge or rebase is not finished: nothing committed this tick')
  await noteSaveFailure(ctx, log, now, `a merge or rebase in its git repository is not finished. In ${ctx.botDir}, commit your changes first, then finish it with \`git rebase --continue\` or \`git merge --continue\`. (\`--abort\` in place of \`--continue\` drops what was done in it.)`, { after: HOUR_MS, since })
  return true
}

// Commits (and file contents) with a secret that got into the branch and could not be taken back. In the
// repository's git folder: every agent that shares it must not push them.
const DO_NOT_PUSH = 'seeyourai-do-not-push'

async function noteCommittedSecret(ctx: SyncRun, log: Logger, err: CommitNotUndone): Promise<void> {
  const files = err.paths.slice(0, 3).join(', ') || 'git could not show which file'
  await log(`WARNING: a commit that may hold a secret (${files}) could not be taken back; nothing is pushed while it is there`)
  const dir = await gitCommonDir(ctx.botDir)
  if (dir) await appendFile(join(dir, DO_NOT_PUSH), err.ids.map(id => `${id}\n`).join(''))
  await writeFile(join(ctx.stateDir, PUSH_FAILED), `${timestamp()} a local commit may hold a secret\n`) // the message below tells the owner
  const n = ctx.notice
  const host = await n.hostName().catch(() => ctx.botName)
  await n.notify(`🚨 ${n.identity(ctx.botName, host)}: a secret may be in a local commit of the brain (${files}), with a newer commit on top.\nNothing is pushed until that file is out of the commit (see docs/SYNC.md).`).catch(() => false)
}

/** Would a push send such a commit? The list is dropped once none of it is left to push. */
async function secretWaiting(ctx: SyncContext): Promise<boolean> {
  const dir = await gitCommonDir(ctx.botDir)
  if (!dir) return false
  const file = join(dir, DO_NOT_PUSH)
  if (!(await Bun.file(file).exists())) return false
  const ids = (await Bun.file(file).text()).split('\n').filter(Boolean)
  if ((await unpushedHas(ctx.botDir, ids)) !== false) return true
  await rm(file, { force: true })
  return false
}

/**
 * Commit this agent's folder and the shared tier, without what the guard holds back (never touched on disk), and
 * tell the owner about that once. The one road to a commit in a sync. True = a commit was made.
 */
async function saveLocal(ctx: SyncRun, log: Logger, extraPaths: string[], now: () => number, kind: 'autosync' | 'sync'): Promise<boolean> {
  const why = (err: unknown) => (err instanceof Error ? err.message : String(err))
  let committed = false
  let staged = false
  let saving: Saving
  let found: Found
  try {
    saving = await savingOf(ctx, extraPaths)
    // This look only spares git the big files and the held ones, so a failure here stops nothing: the gate decides.
    const early = await heldOnDisk(saving).catch(async err => { await log(`could not look for working files: ${why(err)}`); return [] })
    staged = await addAllExcluding(ctx.botDir, saving.scope, early.map(h => h.path))
    if (!staged) await log('git could not stage the changes in the brain')
    const g = commitGate(saving, early, now())
    found = g.found
    committed = await commitScoped(ctx.botDir, `${ctx.botName}: ${kind} ${timestamp()}`, saving.scope, g.gate)
  } catch (err) {
    if (err instanceof CommitNotUndone) await noteCommittedSecret(ctx, log, err)
    else {
      await log(`could not check what would be committed, so nothing is: ${why(err)}`)
      await noteSaveFailure(ctx, log, now(), `could not check what would be committed: ${why(err)}`)
    }
    return false
  }
  if (committed) await log('local changes committed')
  else if (found.toCommit) await log('commit skipped')
  // Another git at work for a moment is no news; an hour of it is.
  if (!staged || (found.toCommit && !committed)) await noteSaveFailure(ctx, log, now(), staged ? 'git does not make the commit' : 'git could not stage the changes', { after: HOUR_MS })
  else await clearSaveFailure(ctx)
  try {
    for (const p of found.released) await log(`released the pin on deleted ${p}: held 24 h; the deletion is committed now`)
    await reportHeld(ctx, log, saving.pre, found.held, now())
    if (committed) await warnSecretEdits(ctx, log, found.edits)
  } catch (err) { await log(`could not report what was held back: ${why(err)}`) }
  return committed
}

/** For `brain-check`: held files computed fresh with the same rules, falling back to the last saved list. */
export async function currentHeld(ctx: SyncContext): Promise<Held[]> {
  try {
    if (!(await botIsGit(ctx.botDir, ctx.gitSync))) return await readHeld(ctx.stateDir)
    return (await computeGuard(ctx, await sharedTierPaths(ctx.botDir))).held
  } catch { return readHeld(ctx.stateDir) }
}

const DAY_MS = 24 * HOUR_MS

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

const notePushFailure = (ctx: SyncRun, log: Logger, branch: string): Promise<void> =>
  noteTrouble(ctx, log, PUSH_FAILED, Date.now(), { reason: `push to origin/${branch} failed`, message: `git push to origin/${branch} FAILING\nmemory is committing locally but not reaching GitHub` })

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

/** May this sync push? 'none' = there is nowhere to, which is fine. */
async function mayPush(ctx: SyncRun, log: Logger): Promise<'yes' | 'no' | 'none'> {
  const remote = await remoteState(ctx, log)
  if (remote === 'none') return 'none'
  if (remote === 'lost') {
    await noteLostRemote(ctx, log)
    return 'no'
  }
  if (!(await secretWaiting(ctx))) return 'yes'
  await log('NOT pushing: a local commit may hold a secret (see docs/SYNC.md)')
  await noteTrouble(ctx, log, PUSH_FAILED, Date.now(), { reason: 'a local commit may hold a secret', message: 'memory is not reaching GitHub\nA local commit of the brain may hold a secret, so nothing is pushed until it is out (see docs/SYNC.md).' })
  return 'no'
}

/** Put our commits on top of what was just fetched. 'stopped' = an uncommitted file on disk is in the way of it. */
async function rebaseOnFetched(ctx: SyncRun, log: Logger, branch: string, now: number): Promise<'ok' | 'conflict' | 'stopped'> {
  const dir = ctx.botDir
  if (await headHas(dir, 'FETCH_HEAD')) return 'ok'
  const lost = await lostByRebase(dir, 'FETCH_HEAD')
  if (lost && !lost.length) {
    const ours = await ourRebase(ctx)
    if (ours) await writeFile(ours, await rebaseId(dir, 'FETCH_HEAD'))
    const done = await rebaseAutostash(dir, 'FETCH_HEAD')
    const midway = !done && (await midwaySince(dir)) !== null
    if (midway) await rebaseAbort(dir)
    if (ours && (!midway || (await midwaySince(dir)) === null)) await rm(ours, { force: true })
    if (done) return 'ok'
    if (midway) {
      await flagReconcileNeeded(ctx)
      return 'conflict'
    }
  }
  // An uncommitted (say, held) file stands where a tracked one was. A rebase first puts the old one back: git deletes the
  // new one for it, or refuses. A merge never needs the old one.
  const merged = await mergeBeside(dir, 'FETCH_HEAD', `${ctx.botName}: merge origin/${branch}`)
  if (merged === 'ok') {
    await log(`merged origin/${branch}: an uncommitted file is in the way of a rebase`)
    return 'ok'
  }
  if (merged === 'conflict') {
    await flagReconcileNeeded(ctx)
    return 'conflict'
  }
  const what = lost?.length ? `${lost.slice(0, 3).join(', ')}, not committed, in the place of a tracked file` : 'uncommitted changes in the way'
  await log(`no rebase onto origin/${branch}: ${what}`)
  // Often another agent's folder, about to be saved by its own sync.
  await noteTrouble(ctx, log, PUSH_FAILED, now, { reason: `no rebase onto origin/${branch}`, message: `memory is not reaching GitHub\nNo rebase onto origin/${branch}: ${what}`, after: HOUR_MS })
  return 'stopped'
}

/** How long the tick's save waits for one push or fetch: a network that hangs costs a try, not the tick. */
export const NET_TIMEOUT_MS = 30_000

// Push; if the remote advanced, rebase on top and retry (3 attempts). Returns: 0 ok,
// 1 still failing (transient), 2 true conflict. Each push and fetch gives up after NET_TIMEOUT_MS.
export async function pushWithRebase<C extends SyncRun>(ctx: C, log: Logger, now: () => number = Date.now): Promise<0 | 1 | 2> {
  const may = await mayPush(ctx, log)
  if (may !== 'yes') return may === 'none' ? 0 : 1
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
    const rebased = await rebaseOnFetched(ctx, log, branch, now())
    if (rebased === 'stopped') return 1
    if (rebased === 'conflict') {
      await log('REBASE CONFLICT — aborted; manual reconcile needed (see docs/SYNC.md)')
      return 2
    }
    if (await pushQuiet(dir, 'origin', branch, NET_TIMEOUT_MS)) {
      await log('push ok after rebase')
      await clearPushFailure(ctx)
      return 0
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
  const midway = (await midwaySince(ctx.botDir)) !== null
  const changed = midway || (await hasLocalChanges(ctx.botDir, extraPaths))
  // Commits the agent made itself, or that were made offline, may never have reached the remote.
  const unpushed = async () => {
    const ahead = await unpushedCommits(ctx.botDir)
    if (ahead === 0) await clearPushFailure(ctx)
    return !!ahead
  }
  if (!changed) {
    await clearSaveFailure(ctx)
    if (!(await unpushed())) return
  }

  await withRepoLock(
    ctx.botDir,
    async () => {
      if (await unfinished(ctx, log, now())) return
      if (!changed || !(await saveLocal(ctx, log, extraPaths, now, 'autosync'))) {
        // Held files keep the tree from ever being clean, so this is asked after a save that committed nothing too.
        if (changed && !(await unpushed())) return
        await log('local commits not on the remote — pushing')
      }
      await pushWithRebase(ctx, log, now)
    },
    log,
  )
}

const LAST_SYNC_OK = 'last-sync-ok'
const SYNC_TROUBLE = [PUSH_FAILED, SAVE_FAILED, 'RECONCILE_NEEDED', 'RECONCILE_INPROGRESS']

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
      if (await unfinished(ctx, log, now())) return
      await saveLocal(ctx, log, extraPaths, now, 'sync')
      if ((await mayPush(ctx, log)) !== 'yes') return

      // Fetch the branch by name and rebase onto FETCH_HEAD, never `origin/<branch>`: on a case-insensitive
      // disk a differently-cased remote branch (MAIN) shares that tracking ref and can point it elsewhere.
      const branch = await currentBranch(ctx.botDir)
      if (!(await fetchQuiet(ctx.botDir, 'origin', branch))) {
        await log(`could not fetch ${branch} from origin — continuing with current checkout`)
      } else {
        const rebased = await rebaseOnFetched(ctx, log, branch, now())
        if (rebased === 'stopped') return
        if (rebased === 'ok') await log(`rebased onto origin/${branch} (${await shortHead(ctx.botDir)})`)
        else await log('REBASE CONFLICT at restart — aborted; manual reconcile needed (see docs/SYNC.md)')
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
