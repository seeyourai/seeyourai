// Git sync, two ways. autosync() runs on the cron tick next to a live session: commit and
// push, and fetch/rebase only when a push is rejected. The watchdog's runs at a restart,
// when there is no live session, so it always fetches and rebases first.

import { join } from 'node:path'
import { writeFile, rm } from 'node:fs/promises'
import { botIsGit, type BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { timestamp } from '../lib/core/log.ts'
import { withRepoLock } from '../lib/system/repo-lock.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { operatorIdentity } from '../lib/channels/operator-message.ts'
import { notify } from './notify.ts'
import {
  addAll,
  commit,
  currentBranch,
  fetchQuiet,
  hadRemote,
  hasLocalChanges,
  hasRemote,
  pushQuiet,
  rebaseAbort,
  rebaseAutostash,
  shortHead,
  topLevel,
  verifyRef,
} from '../lib/system/git.ts'
import { isDir } from '../lib/core/paths.ts'

async function flagReconcileNeeded(ctx: BotContext): Promise<void> {
  await writeFile(join(ctx.stateDir, 'RECONCILE_NEEDED'), `${timestamp()}\n`)
}

// Pathspecs a sync covers BEYOND the bot's own folder: a multi-bot brain repo, marked by a
// repo-root `shared/`, has root folders no bot owns. `:(top)` anchors to the repo root. Each is
// checked, because `git add` fails on a pathspec that matches nothing.
async function sharedTierPaths(dir: string): Promise<string[]> {
  const root = await topLevel(dir)
  if (!root || !(await isDir(join(root, 'shared')))) return []
  const paths = [':(top)shared']
  if (await isDir(join(root, 'memory'))) paths.push(':(top)memory')
  return paths
}

// A push that fails AFTER a clean rebase is not transient (no upstream, auth, protected
// branch). It would retry silently forever, so write a PUSH_FAILED marker and notify once
// per failure streak.
const PUSH_FAILED = 'PUSH_FAILED'

async function notePushFailure(ctx: BotContext, log: Logger, branch: string): Promise<void> {
  const marker = join(ctx.stateDir, PUSH_FAILED)
  const alreadyFlagged = await Bun.file(marker).exists()
  await writeFile(marker, `${timestamp()} push to origin/${branch} failed\n`)
  if (alreadyFlagged) return // already alerted for this ongoing streak
  // The problem comes first: it is all that shows on a lock screen.
  const host = await shortHostName().catch(() => ctx.botName)
  await notify(
    ctx,
    `⚠️ ${operatorIdentity(ctx.botName, host)}: git push to origin/${branch} FAILING\nmemory is committing locally but not reaching GitHub`,
  )
  await log('notified operator: push is failing')
}

async function clearPushFailure(ctx: BotContext): Promise<void> {
  await rm(join(ctx.stateDir, PUSH_FAILED), { force: true })
}

// A folder with git that never had an origin has nowhere to push, which is not a
// failure. Said once, in the log. One that lost its origin is.
const NO_REMOTE = 'NO_REMOTE'
const HAD_REMOTE = 'HAD_REMOTE'

async function remoteState(ctx: BotContext, log: Logger): Promise<'has' | 'none' | 'lost' | 'unknown'> {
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

async function noteLostRemote(ctx: BotContext, log: Logger): Promise<void> {
  await log('its git repository no longer has an origin remote: memory is NOT reaching GitHub')
  await notePushFailure(ctx, log, await currentBranch(ctx.botDir))
}

// Push; if the remote advanced, rebase on top and retry (3 attempts). Returns: 0 ok,
// 1 still failing (transient), 2 true conflict.
export async function pushWithRebase(ctx: BotContext, log: Logger): Promise<0 | 1 | 2> {
  const remote = await remoteState(ctx, log)
  if (remote === 'none') return 0
  if (remote === 'lost') {
    await noteLostRemote(ctx, log)
    return 1
  }
  const dir = ctx.botDir
  const branch = await currentBranch(dir)

  if (await pushQuiet(dir, 'origin', branch)) {
    await log('push ok')
    await clearPushFailure(ctx)
    return 0
  }

  for (let tries = 1; tries <= 3; tries++) {
    await log(`push rejected (remote advanced) — rebase onto origin/${branch}, attempt ${tries}`)
    if (!(await fetchQuiet(dir, 'origin', branch))) {
      await log('fetch failed — retry next tick')
      return 1
    }
    if (await rebaseAutostash(dir, 'FETCH_HEAD')) {
      if (await pushQuiet(dir, 'origin', branch)) {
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

export async function autosync(ctx: BotContext, log: Logger): Promise<void> {
  if (!(await botIsGit(ctx.botDir, ctx.gitSync))) return

  if (await Bun.file(join(ctx.stateDir, 'RECONCILE_INPROGRESS')).exists()) {
    await log('reconcile in progress — skipping autosync this tick')
    return
  }

  const extraPaths = await sharedTierPaths(ctx.botDir)
  if (!(await hasLocalChanges(ctx.botDir, extraPaths))) return

  await withRepoLock(
    ctx.botDir,
    async () => {
      await log('local changes detected — committing')
      await addAll(ctx.botDir, extraPaths)
      const committed = await commit(ctx.botDir, `${ctx.botName}: autosync ${timestamp()}`)
      if (committed) {
        await pushWithRebase(ctx, log)
      } else {
        await log('commit skipped')
      }
    },
    log,
  )
}

export async function watchdogSyncRepo(ctx: BotContext, log: Logger): Promise<void> {
  if (!(await botIsGit(ctx.botDir, ctx.gitSync))) {
    await log('non-git bot — skipping git sync')
    return
  }

  const extraPaths = await sharedTierPaths(ctx.botDir)

  await withRepoLock(
    ctx.botDir,
    async () => {
      if (await hasLocalChanges(ctx.botDir, extraPaths)) {
        await log('local changes detected — committing')
        await addAll(ctx.botDir, extraPaths)
        const committed = await commit(ctx.botDir, `${ctx.botName}: sync ${timestamp()}`)
        if (!committed) await log('commit skipped')
      }

      const remote = await remoteState(ctx, log)
      if (remote === 'none') return
      if (remote === 'lost') return noteLostRemote(ctx, log)

      if (!(await fetchQuiet(ctx.botDir, 'origin'))) {
        await log('fetch failed — continuing with current checkout')
      }

      const branch = await currentBranch(ctx.botDir)
      if (!(await verifyRef(ctx.botDir, `origin/${branch}`))) {
        await log(`no origin/${branch} ref — skipping rebase`)
      } else if (await rebaseAutostash(ctx.botDir, `origin/${branch}`)) {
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
