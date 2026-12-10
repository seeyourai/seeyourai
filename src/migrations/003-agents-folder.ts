import { moveAgentFolders, pendingAgentMoves } from '../lib/bot/agent-folder.ts'
import type { Migration } from '../lib/core/migrations.ts'

/**
 * An agent's folder moves from `<brain>/bots/<id>` to `<brain>/agents/<id>` (lib/bot/agent-folder.ts): a link
 * stays at the old path, BOT_DIR points at the new one, and its Claude Code sessions move with it. Only folders
 * at exactly that place move; a folder the owner chose is not touched. Nothing is copied or deleted.
 * An agent that is running is left, and the watchdog moves it at its next start. This never fails on a state only
 * the owner can settle (both folders there, a link that goes elsewhere): that would stop every later migration.
 * Those are reported as WARNING lines, and `seeyourai migrate` and the Brain folder card keep listing the agents
 * that still wait.
 */
export const agentsFolder: Migration = {
  id: '003-agents-folder',
  description: 'Move each agent\'s brain folder from bots/<id> to agents/<id> (a link stays at the old path); nothing is deleted',
  dryRun: async ctx => {
    const r = await moveAgentFolders(ctx.home, { dry: true })
    return r.length ? r.map(x => x.line) : ['no agents declared']
  },
  run: async ctx => {
    const r = await moveAgentFolders(ctx.home)
    const lines = r.map(x => (x.status === 'running' || x.status === 'conflict' || x.status === 'failed' ? `WARNING ${x.line}` : x.line))
    return lines.length ? lines : ['no agents declared']
  },
}

/** What still waits to move, for `seeyourai migrate` to say each time. */
export const waitingToMove = (home: string): string[] => {
  const w = pendingAgentMoves(home)
  return w.length ? [`${w.length} agent${w.length === 1 ? '' : 's'} still to move to agents/ (${w.join(', ')}): ${w.length === 1 ? 'it moves' : 'they move'} at the next start`] : []
}
