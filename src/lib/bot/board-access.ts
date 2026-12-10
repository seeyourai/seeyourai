// Which agents may use a board. A board's config.yml may carry `agents: [helper, reviewer]` (an extra key Backlog.md
// leaves alone). Absent or empty: the board is open to every agent, as every board was before this. With names: only
// those agents may read or write it. The owner (the CLI run by hand, the dashboard's signed-in session) is never
// limited; only a call that comes from inside an agent's session (BOT_NAME) is checked. See commands/board-cli.ts.

import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { readConfig } from './board.ts'
import { getBoardsRoot } from './board-spaces.ts'

/** The agents (lower case) a board folder is restricted to; empty when it is open (or has no config). */
export function agentsOfDir(dir: string): string[] {
  for (const n of ['config.yml', 'config.yaml']) {
    try { return readConfig(readFileSync(join(dir, n), 'utf8')).agents } catch { /* not there */ }
  }
  return []
}

/** May `agent` use a board restricted to `agents`? An empty list is open to all. */
export const mayUse = (agents: readonly string[], agent: string): boolean => agents.length === 0 || agents.includes(agent.replace(/^@/, '').toLowerCase())

/** A board folder's name as people say it: the space, or "its own backlog/" for one not moved yet. */
export function boardLabel(dir: string): string {
  const root = getBoardsRoot()
  const rel = root ? relative(root, dir) : ''
  return rel && !rel.startsWith('..') && !rel.includes(sep) ? rel : 'its own backlog/'
}

/** Why `agent` may not use the board in `dir`, or null when it may. */
export function accessRefusal(dir: string, agent: string): string | null {
  const agents = agentsOfDir(dir)
  if (mayUse(agents, agent)) return null
  return `the board "${boardLabel(dir)}" is restricted to ${agents.join(', ')}, and ${agent} is not on its list. Ask the owner to add ${agent} (Boards, Manage, in the dashboard), or work on a board you may use: seeyourai boards mine`
}
