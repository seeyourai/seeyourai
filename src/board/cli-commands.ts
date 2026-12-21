// `seeyourai board`: a bot changes its own board, and every change is logged in its feed.
// The verbs and the rules are in board/cli.ts.

import { runBoard } from './cli.ts'
import { daemonOwner } from '../access/index.ts'
import type { RemoteWork } from './summary.ts'
import { SEEYOURAI_HOME } from '../cli/home.ts'
import { DEFAULT_PORT } from '../service/index.ts'
import type { Command } from '../cli/command.ts'

/** The other computers' work, asked of this computer's own dashboard; null when it cannot be asked. */
async function remoteWork(): Promise<RemoteWork | null> {
  // Optional: a dashboard too busy to answer at once is left out, not waited for.
  if ((await daemonOwner(DEFAULT_PORT, SEEYOURAI_HOME, 700, 0)) !== 'ours') return null
  try {
    const res = await fetch(`http://localhost:${DEFAULT_PORT}/api/board/work`, { redirect: 'manual', signal: AbortSignal.timeout(15_000) })
    const b = (await res.json()) as { remote?: RemoteWork['bots']; hosts?: RemoteWork['hosts'] }
    return res.status === 200 ? { bots: b.remote ?? [], hosts: b.hosts ?? [] } : null
  } catch {
    return null
  }
}

/** What `board` does (its words and help: ./commands.ts). */
export const board: Command['run'] = async args => {
  const r = await runBoard(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), now: () => new Date(), remote: remoteWork })
  process.stdout.write(`${r.text}\n`)
  if (r.code) process.exitCode = r.code
}
