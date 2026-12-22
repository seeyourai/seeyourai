import { hostMoveConflict, moveHostFolder, pendingHostMove } from '../host/folder.ts'
import type { Migration } from '../lib/core/migrations.ts'

/**
 * In a brain that is one git repo (with shared/memory), the Steward joins it as its other agents do: its folder moves
 * from `<brain>/agents/<id>` to `<top>/host-<computer>` (host/folder.ts), a link stays at the old path, its
 * instructions import the shared memory and GIT_SYNC turns on. A plain brain, and a Steward anywhere else, are not
 * touched. A running Steward is left, and its watchdog moves it at its next start. Nothing is copied or deleted. Like
 * 003, a state only the owner can settle is a WARNING line, never a failure that would stop later migrations.
 */
export const hostFolder: Migration = {
  id: '006-host-folder',
  description: 'In a one-repo brain, move the Steward\'s folder from agents/<id> to host-<computer> (a link stays at the old path); nothing is deleted',
  dryRun: async ctx => {
    const r = await moveHostFolder(ctx.home, { dry: true })
    return [r ? r.line : 'no Steward waits to move']
  },
  run: async ctx => {
    const r = await moveHostFolder(ctx.home)
    if (!r) return ['no Steward waits to move']
    return [r.status === 'running' || r.status === 'conflict' || r.status === 'failed' ? `WARNING ${r.line}` : r.line]
  },
}

/** What still waits to move, for `seeyourai migrate` to say each time. */
export const hostWaitingToMove = (home: string): string[] => {
  const n = pendingHostMove(home)
  const stopped = n ? hostMoveConflict(home) : null
  if (stopped) return [stopped]
  return n ? [`the Steward (${n}) still to move to its host- folder in your brain: it moves at its next start`] : []
}
